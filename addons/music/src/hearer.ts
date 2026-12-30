import { rename, rm, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { Light, RATE } from "./light.ts";
import { wordsIn } from "./lyrics.ts";
import { soundOf } from "./sound.ts";

/* The process that listens to one song and writes down what is needed of it. See ears.ts. */

export interface Job {
  /** `light`: how loud each part of it is. `words`: the lyrics that are in the file. */
  what: "light" | "words";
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
    if (o.seconds) tell(heard / o.seconds);
  }
  return all.end();
}

const work = (o: Job, tell: (done: number) => void): Promise<Buffer> => (o.what === "words" ? wordsIn(o.file).then((all) => Buffer.from(JSON.stringify(all))) : light(o, tell));

process.once("message", (o: Job) => {
  let last = 0;
  const tell = (done: number) => {
    if (done - last < 0.01) return;
    last = done;
    process.send?.({ done: Math.min(0.99, done) });
  };
  const fresh = `${o.out}.new`;
  work(o, tell)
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
