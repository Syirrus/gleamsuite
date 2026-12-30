import { rename, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { Light, MOST_SECONDS, RATE } from "./light.ts";
import { wordsIn } from "./lyrics.ts";
import { soundOf } from "./sound.ts";

/* The process that listens to one song and writes down what is needed of it. See ears.ts. */

export interface Job {
  /** `light`: how loud each part of it is. `words`: the lyrics that are in the file. `notes`: what is played. */
  what: "light" | "words" | "notes";
  file: string;
  out: string;
  seconds: number;
}

async function light(o: Job, tell: (done: number) => void): Promise<Buffer> {
  const all = new Light();
  let heard = 0;
  for await (const part of soundOf(o.file, RATE)) {
    all.add(part);
    heard += part.length / RATE;
    if (o.seconds) tell(heard / Math.min(o.seconds, MOST_SECONDS));
    if (heard >= MOST_SECONDS) break;
  }
  return all.end();
}

async function notes(o: Job, tell: (done: number) => void): Promise<Buffer> {
  // Only loaded for this: it is large.
  const { MOST_SECONDS, NOTE_RATE, Scribe } = await import("./notes.ts");
  const all = await Scribe.open();
  const long = Math.min(o.seconds, MOST_SECONDS);
  let heard = 0;
  for await (const part of soundOf(o.file, NOTE_RATE)) {
    await all.add(part);
    heard += part.length / NOTE_RATE;
    if (long) tell(heard / long);
    if (heard > MOST_SECONDS) break;
  }
  return all.end();
}

const WORK: Record<Job["what"], (o: Job, tell: (done: number) => void) => Promise<Buffer>> = { light, notes, words: async (o) => Buffer.from(JSON.stringify(await wordsIn(o.file))) };

process.once("message", (o: Job) => {
  let last = 0;
  const tell = (done: number) => {
    if (done - last < 0.01) return;
    last = done;
    process.send?.({ done: Math.min(0.99, done) });
  };
  const fresh = `${o.out}.new`;
  WORK[o.what](o, tell)
    .then((all) => promisify(gzip)(all, { level: 6 }))
    .then((small) => writeFile(fresh, small))
    .then(() => rename(fresh, o.out))
    .then(() => process.send?.({ ok: true }), async (err: unknown) => {
      await rm(fresh, { force: true }).catch(() => {});
      process.send?.({ failed: String((err as Error).message ?? err).slice(0, 500) });
    })
    .finally(() => process.disconnect());
});
process.on("disconnect", () => process.exit(0));
