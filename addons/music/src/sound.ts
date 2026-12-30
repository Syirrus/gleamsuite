import { spawn } from "node:child_process";

/*
 * What a song sounds like, as numbers. ffmpeg opens the file. It may read this one file and only the kinds of music
 * that are played here: a file that is in truth a list of other files is not followed.
 */

const FORMATS = "mp3,aac,flac,ogg,wav,aiff,mov";

export class Deaf extends Error {}

/** Its sound in one channel, bit by bit as it is decoded. */
export async function* soundOf(file: string, rate: number, program = "ffmpeg"): AsyncGenerator<Float32Array> {
  const child = spawn(program, ["-v", "error", "-nostdin", "-threads", "1", "-protocol_whitelist", "file,pipe", "-format_whitelist", FORMATS, "-i", `file:${file}`, "-map", "0:a:0", "-ac", "1", "-ar", String(rate), "-f", "s16le", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "" } });
  let said = "";
  child.stderr.on("data", (d: Buffer) => (said = (said + d.toString("utf8")).slice(-2_000)));
  const end = new Promise<number | null>((resolve, reject) => {
    child.once("error", (err) => reject(new Deaf(`ffmpeg could not be started: ${err.message}`)));
    child.once("close", resolve);
  });
  end.catch(() => {});
  let some = false;
  try {
    let odd: Buffer | null = null;
    for await (const part of child.stdout as AsyncIterable<Buffer>) {
      const all: Buffer = odd ? Buffer.concat([odd, part]) : part;
      const n = all.length >> 1;
      odd = all.length & 1 ? Buffer.from(all.subarray(-1)) : null;
      if (!n) continue;
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = all.readInt16LE(i * 2) / 32_768;
      some = true;
      yield out;
    }
    const code = await end;
    // A file that breaks off at its end still has all that came before.
    if (!some) throw new Deaf(said.trim() || `ffmpeg ended with ${code}`);
  } finally {
    child.kill("SIGKILL");
  }
}
