import { readFile } from "node:fs/promises";
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { Spectrum } from "./light.ts";

/*
 * Which notes a song has, from its sound alone. A small network by Spotify (Basic Pitch, see model/) says for each
 * moment how likely each of 88 keys sounds and begins. Notes are read from that in the way its makers do it. The beat
 * is found from how strongly things begin, so that the notes can be written down in bars.
 */

export const NOTE_RATE = 22_050;
const HOP = 256;
const FPS = NOTE_RATE / HOP;
/** What the network hears at once, in samples and in frames. Windows overlap, and the edges are thrown away. */
const WINDOW = 43_844;
const FRAMES = 172;
const EDGE = 15;
const STEP = WINDOW - 2 * EDGE * HOP;
const KEPT = FRAMES - 2 * EDGE;
const KEYS = 88;
const LOWEST = 21;
export const MOST_SECONDS = 20 * 60;

/** Grows as the song goes on. */
class Long {
  private all = new Float32Array(1 << 18);
  size = 0;
  push(part: Float32Array): void {
    if (this.size + part.length > this.all.length) {
      const more = new Float32Array(Math.max(this.all.length * 2, this.size + part.length));
      more.set(this.all.subarray(0, this.size));
      this.all = more;
    }
    this.all.set(part, this.size);
    this.size += part.length;
  }
  end(): Float32Array {
    return this.all.subarray(0, this.size);
  }
}

export interface Note {
  /** Seconds. */
  at: number;
  long: number;
  key: number;
  /** How sure it is, 0 to 1. */
  sure: number;
}

const timeOf = (frame: number) => Math.floor(frame / KEPT) * (STEP / NOTE_RATE) + (frame % KEPT) / FPS;

const BEGINS = 0.5;
const SOUNDS = 0.3;
const SHORTEST = 6;
/** So many frames may be too soft before a note is over. */
const PATIENT = 11;
/** `sounds` and `begins`: for each frame, how likely each key does. */
export function readNotes(sounds: Float32Array, begins: Float32Array): Note[] {
  const n = Math.floor(sounds.length / KEYS);
  // A key that gets much louder at once was struck, also when the network did not say so.
  let most = 0;
  let steep = 0;
  const rise = new Float32Array(n * KEYS);
  for (let i = 0; i < n * KEYS; i++) {
    if (begins[i]! > most) most = begins[i]!;
    if (i < 2 * KEYS) continue;
    const up = Math.min(sounds[i]! - sounds[i - KEYS]!, sounds[i]! - sounds[i - 2 * KEYS]!);
    if (up > 0) rise[i] = up;
    if (up > steep) steep = up;
  }
  const struck = (i: number) => Math.max(begins[i]!, steep ? (rise[i]! * most) / steep : 0);
  const left = Float32Array.from(sounds.subarray(0, n * KEYS));
  const out: Note[] = [];
  const add = (from: number, to: number, key: number) => {
    if (to - from <= SHORTEST) return false;
    let sum = 0;
    for (let f = from; f < to; f++) sum += sounds[f * KEYS + key]!;
    out.push({ at: timeOf(from), long: timeOf(to) - timeOf(from), key: key + LOWEST, sure: sum / (to - from) });
    return true;
  };
  /** Its neighbours only sound along. */
  const clear = (f: number, key: number) => {
    for (let k = Math.max(0, key - 1); k <= Math.min(KEYS - 1, key + 1); k++) left[f * KEYS + k] = 0;
  };
  for (let f = n - 2; f > 0; f--) {
    for (let key = KEYS - 1; key >= 0; key--) {
      const i = f * KEYS + key;
      const now = struck(i);
      if (now < BEGINS || now <= struck(i - KEYS) || now <= struck(i + KEYS)) continue;
      let to = f + 1;
      let soft = 0;
      for (; to < n - 1 && soft < PATIENT; to++) soft = left[to * KEYS + key]! < SOUNDS ? soft + 1 : 0;
      to -= soft;
      if (add(f, to, key)) for (let g = f; g < to; g++) clear(g, key);
    }
  }
  // What still sounds without a clear beginning, the loudest first.
  const rest: number[] = [];
  for (let i = 0; i < left.length; i++) if (left[i]! > SOUNDS) rest.push(i);
  rest.sort((a, b) => left[b]! - left[a]!);
  for (const i of rest) {
    if (left[i]! <= SOUNDS) continue;
    const key = i % KEYS;
    const mid = (i - key) / KEYS;
    left[i] = 0;
    const along = (step: 1 | -1) => {
      let f = mid + step;
      let soft = 0;
      for (; f > 0 && f < n - 1 && soft < PATIENT; f += step) {
        soft = left[f * KEYS + key]! < SOUNDS ? soft + 1 : 0;
        clear(f, key);
      }
      return f - step * (1 + soft);
    };
    const to = along(1);
    add(along(-1), to, key);
  }
  return out.sort((a, b) => a.at - b.at || a.key - b.key);
}

/* ---- the beat ---- */

/** How strongly things begin, from the change of the sound in 24 parts of the scale. */
export class Pulse {
  private readonly spec = new Spectrum(1024);
  private readonly was = new Float32Array(24);
  private readonly buf = new Float32Array(1024);
  private fill = 0;
  private readonly out = new Long();
  private readonly edges = Array.from({ length: 25 }, (_, i) => Math.round((40 * (9_000 / 40) ** (i / 24) * 1024) / NOTE_RATE));
  add(part: Float32Array): void {
    let at = 0;
    while (at < part.length) {
      const n = Math.min(1024 - this.fill, part.length - at);
      this.buf.set(part.subarray(at, at + n), this.fill);
      this.fill += n;
      at += n;
      if (this.fill < 1024) return;
      const p = this.spec.of(this.buf, 0);
      let up = 0;
      for (let b = 0; b < 24; b++) {
        const lo = this.edges[b]!;
        const hi = Math.max(lo + 1, this.edges[b + 1]!);
        let e = 0;
        for (let i = lo; i < hi; i++) e += p[i]!;
        const db = Math.log10(1e-7 + e / (hi - lo));
        up += Math.max(0, db - this.was[b]!);
        this.was[b] = db;
      }
      this.out.push(Float32Array.of(this.out.size ? up : 0));
      this.buf.copyWithin(0, HOP);
      this.fill = 1024 - HOP;
    }
  }
  end(): Float32Array {
    return this.out.end();
  }
}

/** How much of what is played comes again after so many frames. In a steady stream of notes only this shows the beat. */
function again(notes: Note[], most: number): Float32Array {
  const out = new Float32Array(most + 3);
  const byKey = new Map<number, Note[]>();
  for (const n of notes) byKey.set(n.key, [...(byKey.get(n.key) ?? []), n]);
  let all = 1e-6;
  for (const l of byKey.values()) {
    for (let i = 0; i < l.length; i++) {
      all += l[i]!.sure ** 2;
      for (let k = i + 1; k < l.length; k++) {
        const d = (l[k]!.at - l[i]!.at) * FPS;
        if (d > most) break;
        for (let f = Math.max(0, Math.round(d) - 2); f <= Math.round(d) + 2; f++) out[f]! += l[i]!.sure * l[k]!.sure * (1 - Math.abs(f - d) / 3.2);
      }
    }
  }
  return out.map((v) => v / all);
}

/**
 * When the beats are, in seconds. First how fast the song is, then the row of moments that are about that far apart
 * and at which most begins (after Ellis, "Beat Tracking by Dynamic Programming").
 */
export function findBeats(pulse: Float32Array, notes: Note[] = []): number[] {
  const n = pulse.length;
  if (n < FPS * 4) return [];
  // What stands out from what is around it.
  const x = new Float32Array(n);
  const wide = Math.round(FPS * 0.8);
  let sum = 0;
  for (let i = 0; i < Math.min(n, wide); i++) sum += pulse[i]!;
  for (let i = 0; i < n; i++) {
    if (i + wide < n) sum += pulse[i + wide]!;
    if (i - wide >= 0) sum -= pulse[i - wide]!;
    x[i] = Math.max(0, pulse[i]! - sum / (Math.min(n - 1, i + wide) - Math.max(0, i - wide) + 1));
  }
  const dev = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / n) || 1;
  const soft = new Float32Array(n);
  for (let i = 2; i < n - 2; i++) soft[i] = (x[i]! * 2 + (x[i - 1]! + x[i + 1]!) * 1.4 + (x[i - 2]! + x[i + 2]!) * 0.5) / (5.8 * dev);
  const like = (lag: number) => {
    const [i, k] = [Math.floor(lag), lag % 1];
    let s = 0;
    for (let f = 0; f + i + 1 < n; f++) s += soft[f]! * (soft[f + i]! * (1 - k) + soft[f + i + 1]! * k);
    return s / (n - i);
  };
  const back = again(notes, Math.ceil(FPS * 1.15 * 12));
  const comes = (lag: number) => Math.max(back[Math.floor(lag)]!, back[Math.ceil(lag)]!);
  // After half a bar, a bar and two of them; or, for a waltz, after one, two and four.
  const returns = (lag: number) => Math.max(0.7 * comes(lag * 2) + 0.7 * comes(lag * 4) + 0.5 * comes(lag * 8), 0.7 * comes(lag * 3) + 0.7 * comes(lag * 6) + 0.5 * comes(lag * 12));
  let [best, gap] = [-1, 0];
  for (let lag = FPS * 0.3; lag < FPS * 1.15; lag += 0.25) {
    // Twice and four times as far must fit as well. People tap at about 105 a minute if they can choose.
    const worth = (like(lag) + 0.6 * like(lag * 2) + 0.4 * like(lag * 4)) * Math.exp(-0.5 * (Math.log2((lag / FPS) * (105 / 60)) ) ** 2) * (1 + returns(lag));
    if (worth > best) [best, gap] = [worth, lag];
  }
  const score = new Float32Array(n);
  const from = new Int32Array(n).fill(-1);
  const [near, far] = [Math.round(gap / 2), Math.round(gap * 2)];
  const cost = Float32Array.from({ length: far + 1 }, (_, d) => (d < near ? 0 : -130 * Math.log(d / gap) ** 2));
  for (let i = 0; i < n; i++) {
    let top = 0;
    for (let d = near; d <= far && d <= i; d++) {
      const s = score[i - d]! + cost[d]!;
      if (s > top) [top, from[i]] = [s, i - d];
    }
    score[i] = soft[i]! + top;
  }
  let end = n - 1;
  for (let i = Math.max(0, n - far); i < n; i++) if (score[i]! > score[end]!) end = i;
  const all: number[] = [];
  for (let i = end; i >= 0; i = from[i]!) all.push(i);
  all.reverse();
  // Half a window later: that is the middle of what was looked at.
  return all.map((f) => (f * HOP + 512) / NOTE_RATE);
}

/** How many beats a bar has, and which one is the first. Bass notes and new chords come at the beginning of bars. */
export function findBars(beats: number[], notes: Note[]): { per: 3 | 4; first: number } {
  const bass = new Float32Array(beats.length);
  const chroma = beats.map(() => new Float32Array(12));
  let b = 0;
  for (const n of notes) {
    while (b < beats.length - 1 && beats[b + 1]! - (beats[b + 1]! - beats[b]!) / 4 <= n.at) b++;
    const near = Math.abs(n.at - beats[b]!) < 0.09;
    if (near) bass[b]! += n.sure * (n.key < 52 ? 1.6 : 0.3) * Math.min(2, 0.5 + n.long);
    chroma[b]![n.key % 12]! += n.sure * Math.min(1, n.long);
  }
  const turn = bass.map((_, i) => {
    if (i < 1 || i + 1 >= chroma.length) return 0;
    const [p, q] = [chroma[i - 1]!, chroma[i]!];
    let [dot, a, c] = [0, 1e-6, 1e-6];
    for (let k = 0; k < 12; k++) {
      dot += p[k]! * q[k]!;
      a += p[k]! ** 2;
      c += q[k]! ** 2;
    }
    return 1 - dot / Math.sqrt(a * c);
  });
  const mean = bass.reduce((s, v) => s + v, 0) / Math.max(1, bass.length) || 1;
  const worth = (i: number) => Math.min(3, bass[i]! / mean) + 1.6 * turn[i]!;
  const all = beats.map((_, i) => worth(i));
  const middle = all.reduce((s, v) => s + v, 0) / Math.max(1, all.length);
  const top = (per: number) => {
    const sums = Array.from({ length: per }, (_, p) => all.filter((_, i) => i % per === p)).map((l) => l.reduce((s, v) => s + v, 0) / Math.max(1, l.length) - middle);
    const first = sums.indexOf(Math.max(...sums));
    return { first, by: sums[first]! };
  };
  const [four, three] = [top(4), top(3)];
  // Most songs go in fours. Threes need to be clear.
  return beats.length > 24 && three.by > four.by * 1.35 && three.by > 0.25 ? { per: 3, first: three.first } : { per: 4, first: four.first };
}

/* ---- the network ---- */

const MODEL = new URL("../model/nmp.onnx", import.meta.url);
/** The sound comes in bit by bit; `end` gives what is kept of it. */
export class Scribe {
  private readonly net: InferenceSession;
  private readonly buf = new Float32Array(WINDOW);
  // It begins in the middle of nothing, so that the first edge can be thrown away too.
  private fill = EDGE * HOP;
  private heard = 0;
  private readonly sounds = new Long();
  private readonly begins = new Long();
  private readonly pulse = new Pulse();
  private constructor(net: InferenceSession) {
    this.net = net;
  }
  static async open(): Promise<Scribe> {
    env.wasm.numThreads = 1;
    env.logLevel = "error";
    return new Scribe(await InferenceSession.create(await readFile(MODEL), { executionProviders: ["wasm"] }));
  }
  private async listen(): Promise<void> {
    const got = await this.net.run({ "serving_default_input_2:0": new Tensor("float32", this.buf.slice(), [1, WINDOW, 1]) });
    const keep = (name: string, to: Long) => to.push((got[name]!.data as Float32Array).subarray(EDGE * KEYS, (EDGE + KEPT) * KEYS));
    keep("StatefulPartitionedCall:1", this.sounds);
    keep("StatefulPartitionedCall:2", this.begins);
    for (const t of Object.values(got)) t.dispose();
    this.buf.copyWithin(0, STEP);
    this.fill = WINDOW - STEP;
  }
  async add(part: Float32Array): Promise<void> {
    const rest = part.subarray(0, Math.max(0, MOST_SECONDS * NOTE_RATE - this.heard));
    this.heard += rest.length;
    this.pulse.add(rest);
    for (let at = 0; at < rest.length; ) {
      const n = Math.min(WINDOW - this.fill, rest.length - at);
      this.buf.set(rest.subarray(at, at + n), this.fill);
      this.fill += n;
      at += n;
      if (this.fill === WINDOW) await this.listen();
    }
  }
  async end(): Promise<Buffer> {
    this.buf.fill(0, this.fill);
    await this.listen();
    const long = this.heard / NOTE_RATE;
    const notes = readNotes(this.sounds.end(), this.begins.end()).filter((n) => n.at < long);
    const beats = findBeats(this.pulse.end(), notes);
    const ms = (s: number) => Math.round(s * 1000);
    return Buffer.from(JSON.stringify({ beats: beats.map(ms), ...findBars(beats, notes), notes: notes.map((n) => [ms(n.at), ms(n.long), n.key, Math.round(n.sure * 100)]) }));
  }
}
