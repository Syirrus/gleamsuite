import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import * as musicLight from "../../../packages/core/src/music-light.ts";
import { Ears } from "../src/ears.ts";
import { FPS, Light, RATE, Spectrum } from "../src/light.ts";
import { lrcOf, wordsBeside, wordsIn } from "../src/lyrics.ts";
import { NOTE_RATE, Scribe } from "../src/notes.ts";
import { soundOf } from "../src/sound.ts";
import { id3, silence } from "./songs.ts";

const base = mkdtempSync(path.join(tmpdir(), "gs-ears-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const tone = (hz: number, seconds: number, loud = 0.5) => Float32Array.from({ length: seconds * RATE }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / RATE));
const read = (b: Buffer) => musicLight.readLight(new Uint8Array(b).buffer)!;
const lightOf = (all: Float32Array, step = 5_000) => {
  const l = new Light();
  for (let i = 0; i < all.length; i += step) l.add(all.slice(i, i + step));
  return read(l.end());
};
/** As a file that any player opens. */
const wav = (all: Float32Array, rate = RATE): Buffer => {
  const b = Buffer.alloc(44 + all.length * 2);
  b.write("RIFF", 0);
  b.write("WAVEfmt ", 8);
  b.write("data", 36);
  for (const [at, n] of [[4, 36 + all.length * 2], [16, 16], [24, rate], [28, rate * 2], [40, all.length * 2]] as const) b.writeUInt32LE(n, at);
  for (const [at, n] of [[20, 1], [22, 1], [32, 2], [34, 16]] as const) b.writeUInt16LE(n, at);
  all.forEach((v, i) => b.writeInt16LE(Math.round(v * 32_000), 44 + i * 2));
  return b;
};

describe("how loud a song is", () => {
  it("measures a tone where it is, and how strong it is", () => {
    const s = new Spectrum(1_024);
    const out = s.of(tone(1_000, 0.1), 0);
    expect(out.indexOf(Math.max(...out))).toBe(32);
    expect(out[32]).toBeCloseTo(0.5, 2);
  });
  it("shows low tones on the left and high ones on the right, at their time", () => {
    const [low, high] = [tone(110, 2), tone(3_520, 2)];
    const l = lightOf(Float32Array.from([...low, ...high]));
    expect(l).toMatchObject({ fps: FPS, bands: 48, frames: 121 });
    const most = (t: number) => {
      const all = Array.from({ length: 48 }, (_, b) => musicLight.loud(l, t, b));
      return all.indexOf(Math.max(...all));
    };
    expect(most(1)).toBeLessThan(16);
    expect(most(3)).toBeGreaterThan(32);
    expect(musicLight.loud(l, 1, most(1))).toBeGreaterThan(0.8);
    expect(musicLight.loud(l, 3, most(1))).toBeLessThan(0.1);
  });
  it("comes out the same however the sound arrives, and fills the picture for a quiet song too", () => {
    const all = tone(440, 1, 0.02);
    const [a, b] = [lightOf(all, 777), lightOf(all, 50_000)];
    expect(Buffer.from(a.all).equals(Buffer.from(b.all))).toBe(true);
    expect(Math.max(...a.all)).toBeGreaterThan(200);
  });
  it("is dark in silence, and for nothing at all", () => {
    expect(Math.max(...lightOf(new Float32Array(RATE)).all)).toBe(0);
    expect(read(new Light().end()).frames).toBeLessThan(3);
    expect(musicLight.readLight(new ArrayBuffer(40))).toBeNull();
  });
});

describe("the notes of a song", () => {
  const PER = NOTE_RATE;
  /** Struck strings, more or less: some overtones that die away. */
  const play = (notes: [number, number, number][], seconds: number) => {
    const x = new Float32Array(seconds * PER);
    for (const [at, long, key] of notes) {
      const f = 440 * 2 ** ((key - 69) / 12);
      for (let i = 0; i < long * PER; i++) {
        const t = i / PER;
        let v = 0;
        for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * f * h * t) / h ** 1.6;
        x[Math.round(at * PER) + i]! += 0.18 * v * Math.exp((-2.5 * t) / long) * Math.min(1, t * 200) * Math.min(1, (long - t) * 60);
      }
    }
    return x;
  };
  it("are found with their times, their beat and their bars", async () => {
    // A bass at the beginning of each bar, and a tune in quarters, 100 a minute.
    const beat = 0.6;
    const tune = [72, 76, 79, 76, 74, 77, 81, 77, 71, 74, 79, 74, 72, 76, 79, 76];
    const notes: [number, number, number][] = [...tune, ...tune].map((k, i) => [0.3 + i * beat, 0.5, k]);
    for (const [bar, key] of [48, 41, 43, 48, 48, 41, 43, 48].entries()) notes.push([0.3 + bar * 4 * beat, 1.6, key]);
    const scribe = await Scribe.open();
    const x = play(notes, 21);
    for (let i = 0; i < x.length; i += 5_001) await scribe.add(x.subarray(i, i + 5_001));
    const got = JSON.parse((await scribe.end()).toString("utf8")) as { beats: number[]; per: number; first: number; notes: [number, number, number, number][] };
    const sure = got.notes.filter((n) => n[3] >= 50);
    const found = notes.filter(([at, , key]) => sure.some((n) => n[2] === key && Math.abs(n[0] / 1000 - at) < 0.07));
    expect(found.length).toBeGreaterThanOrEqual(notes.length * 0.95);
    const gaps = got.beats.slice(1).map((b, i) => b - got.beats[i]!);
    expect(gaps.reduce((a, b) => a + b, 0) / gaps.length).toBeCloseTo(600, -1);
    expect(got.per).toBe(4);
    expect((got.beats[got.first]! / 1000 - 0.3) % (4 * beat)).toBeLessThan(0.08);
  }, 60_000);
  it("are none in silence", async () => {
    const scribe = await Scribe.open();
    await scribe.add(new Float32Array(NOTE_RATE * 5));
    expect(JSON.parse((await scribe.end()).toString("utf8"))).toMatchObject({ notes: [] });
  }, 60_000);
});

describe("the words that came with a song", () => {
  const file = path.join(base, "Sung.mp3");
  writeFileSync(file, Buffer.concat([id3({ TIT2: "Sung" }), silence(40)]));
  it("lie beside it, in whatever letters", async () => {
    expect(await wordsBeside(file)).toBeNull();
    writeFileSync(path.join(base, "Sung.lrc"), Buffer.from("[00:01.00]Caf\u00e9", "latin1"));
    expect(await wordsBeside(file)).toBe("[00:01.00]Café");
    writeFileSync(path.join(base, "Sung.lrc"), "[00:01.00]Björk");
    expect(await wordsBeside(file)).toBe("[00:01.00]Björk");
    rmSync(path.join(base, "Sung.lrc"));
    writeFileSync(path.join(base, "secret"), "x");
    symlinkSync(path.join(base, "secret"), path.join(base, "Sung.lrc"));
    expect(await wordsBeside(file)).toBeNull();
  });
  it("are in its tags, with times or without", async () => {
    expect(await wordsIn(file)).toEqual([]);
    const line = { timeStampFormat: 2 as const, syncText: [{ text: "One", timestamp: 1_000 }, { text: "Two", timestamp: 61_500 }] };
    expect(lrcOf(line)).toBe("[00:01.000]One\n[01:01.500]Two");
    expect(lrcOf({ timeStampFormat: 2, syncText: [{ text: "Leave ", timestamp: 1_000 }, { text: "it\n", timestamp: 1_400 }, { text: "on", timestamp: 2_000 }] })).toBe("[00:01.000]<00:01.000>Leave <00:01.400>it \n[00:02.000]<00:02.000>on");
    expect(lrcOf({ text: "Just words", syncText: [] })).toBe("Just words");
  });
});

const has = spawnSync("ffmpeg", ["-version"]).status === 0;
describe.skipIf(!has)("listening to files", () => {
  const file = path.join(base, "song.wav");
  writeFileSync(file, wav(tone(440, 3)));
  const song = { id: "0123456789abcdef", size: statSync(file).size, mtime: 5, seconds: 3 };

  it("listens once, keeps what it found, and says when a file cannot be opened", async () => {
    const ears = new Ears(path.join(base, "heard"));
    const both = await Promise.all([ears.hear("light", song, file, 20_000), ears.hear("light", song, file, 20_000)]);
    expect(both[0]).toEqual(both[1]);
    const { file: out } = both[0] as { file: string };
    expect(read(gunzipSync(readFileSync(out))).frames).toBe(91);
    const was = statSync(out).ino;
    expect(await ears.hear("light", song, file, 0)).toEqual({ file: out });
    expect(statSync(out).ino).toBe(was);

    const bad = path.join(base, "bad.mp3");
    writeFileSync(bad, "no song");
    expect(await ears.hear("light", { ...song, id: "f".repeat(16) }, bad, 20_000)).toHaveProperty("failed");
    // It does not wait for it when nobody wants to.
    expect(await ears.hear("light", { ...song, mtime: 6 }, file, 0)).toEqual({ done: 0 });
    ears.close();
  }, 40_000);
  it("throws away what was not looked at for the longest time", async () => {
    const folder = path.join(base, "small");
    const ears = new Ears(folder);
    for (const [n, name] of ["old", "mid", "new"].entries()) {
      writeFileSync(path.join(folder, name), "x".repeat(100));
      utimesSync(path.join(folder, name), 1_000 + n, 1_000 + n);
    }
    writeFileSync(path.join(folder, "left.new"), "x");
    await ears.tidy(250);
    expect(readdirSync(folder).sort()).toEqual(["mid", "new"]);
  });
  it("does not follow a file that names other files", async () => {
    const list = path.join(base, "list.mp3");
    writeFileSync(list, `#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\n${file}\n#EXT-X-ENDLIST\n`);
    const sdp = path.join(base, "concat.mp3");
    writeFileSync(sdp, `ffconcat version 1.0\nfile '${file}'\n`);
    for (const f of [list, sdp]) await expect(async () => { for await (const part of soundOf(f, RATE)) expect(part).toBeNull(); }).rejects.toThrow();
  });
  it("says so when ffmpeg is missing", async () => {
    await expect(async () => { for await (const part of soundOf(file, RATE, "no-such-program")) expect(part).toBeNull(); }).rejects.toThrow(/could not be started/);
    expect(existsSync(file)).toBe(true);
  });
  it.each<[string, string[]]>([["song.mp3", ["-b:a", "128k"]], ["song.m4a", ["-c:a", "aac"]], ["song.flac", []], ["song.ogg", ["-c:a", "libvorbis"]], ["song.opus", ["-c:a", "libopus"]], ["song.aac", ["-c:a", "aac"]], ["song.aiff", []]])("opens %s", async (name, more) => {
    const out = path.join(base, name);
    expect(spawnSync("ffmpeg", ["-v", "error", "-y", "-i", file, ...more, out]).status).toBe(0);
    let n = 0;
    for await (const part of soundOf(out, RATE)) n += part.length;
    expect(n / RATE).toBeCloseTo(3, 0);
  });
});
