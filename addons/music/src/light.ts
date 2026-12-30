/*
 * How loud each part of the sound is, from the lowest to the highest, thirty times a second. The moving pictures in the
 * player are drawn from it. It is worked out once for a song, so the player on the phone needs nothing but the song:
 * music that has to go on in a pocket is not led through anything else. The form is read by `music-light.ts` in core.
 */

export const RATE = 32_000;
export const FPS = 30;
export const BANDS = 48;
/** Measured finer than it is kept: which part of it a song uses is known at its end. */
const FINE = 96;
const [LOW, HIGH] = [32, 14_000];
/** Low tones need a long look to be told apart, high ones a short one, so that a beat stays a beat. */
const LONG = 4_096;
const SHORT = 1_024;
const SPLIT = 600;
/** Half decibels above the quietest that counts. */
const FLOOR = -110;
export const MOST_SECONDS = 4 * 3_600;

/** The strength of each frequency, for a power of two of samples. */
export class Spectrum {
  readonly size: number;
  readonly out: Float32Array;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly turn: Uint32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly win: Float32Array;
  constructor(size: number) {
    this.size = size;
    this.out = new Float32Array(size / 2);
    [this.re, this.im] = [new Float32Array(size), new Float32Array(size)];
    const bits = Math.log2(size);
    this.turn = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      return r;
    });
    this.cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
    this.win = Float32Array.from({ length: size }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size)) * (4 / size));
  }
  /** Of the samples from `at` on. A full tone comes out as 1. */
  of(x: Float32Array, at: number): Float32Array {
    const { size, re, im, turn, cos, sin, win, out } = this;
    for (let i = 0; i < size; i++) {
      const j = turn[i]!;
      re[i] = (x[at + j] ?? 0) * win[j]!;
      im[i] = 0;
    }
    for (let half = 1, step = size / 2; half < size; half *= 2, step /= 2) {
      for (let i = 0; i < size; i += half * 2) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const [a, b] = [i + k, i + k + half];
          const r = re[b]! * cos[w]! - im[b]! * sin[w]!;
          const m = re[b]! * sin[w]! + im[b]! * cos[w]!;
          re[b] = re[a]! - r;
          im[b] = im[a]! - m;
          re[a] = re[a]! + r;
          im[a] = im[a]! + m;
        }
      }
    }
    for (let i = 0; i < size / 2; i++) out[i] = Math.hypot(re[i]!, im[i]!);
    return out;
  }
}

const edge = (b: number) => LOW * (HIGH / LOW) ** (b / FINE);
/** The strongest between two frequencies, also when both lie between two of the measured ones. */
function strongest(of: Float32Array, size: number, from: number, to: number): number {
  const [a, b] = [(from * size) / RATE, (to * size) / RATE];
  const between = (x: number) => {
    const i = Math.floor(x);
    return (of[i] ?? 0) + ((of[i + 1] ?? 0) - (of[i] ?? 0)) * (x - i);
  };
  let most = Math.max(between(a), between(b));
  for (let i = Math.ceil(a); i <= b; i++) most = Math.max(most, of[i] ?? 0);
  return most;
}

export class Light {
  private readonly long = new Spectrum(LONG);
  private readonly short = new Spectrum(SHORT);
  /** The sound that is still needed, and where it begins in the song. Before the song there is silence. */
  private kept = new Float32Array(LONG / 2);
  private from = -LONG / 2;
  private frames: Uint8Array[] = [];
  private n = 0;

  add(part: Float32Array): void {
    const all = new Float32Array(this.kept.length + part.length);
    all.set(this.kept);
    all.set(part, this.kept.length);
    this.kept = all;
    this.measure(this.from + all.length);
    const past = Math.max(0, Math.round((this.n / FPS) * RATE) - LONG / 2 - this.from);
    this.kept = this.kept.slice(past);
    this.from += past;
  }
  private measure(end: number): void {
    for (;;) {
      const middle = Math.round((this.n / FPS) * RATE);
      if (middle + LONG / 2 > end) return;
      if (this.n >= MOST_SECONDS * FPS) return;
      const low = this.long.of(this.kept, middle - LONG / 2 - this.from);
      const high = this.short.of(this.kept, middle - SHORT / 2 - this.from);
      const out = new Uint8Array(FINE);
      for (let b = 0; b < FINE; b++) {
        const [a, z] = [edge(b), edge(b + 1)];
        const v = a < SPLIT ? strongest(low, LONG, a, z) : strongest(high, SHORT, a, z);
        // Music has less and less strength the higher it is, and the ear makes up for it.
        const loud = 20 * Math.log10(v + 1e-7) + (b / FINE) * 18;
        out[b] = Math.max(0, Math.min(255, Math.round((loud - FLOOR) * 2)));
      }
      this.frames.push(out);
      this.n++;
    }
  }
  /** All of it, once the song has ended. */
  end(): Buffer {
    const last = this.from + this.kept.length;
    const silence = new Float32Array(LONG);
    this.kept = Float32Array.from([...this.kept, ...silence]);
    this.measure(last + LONG / 2);
    const { frames } = this;
    /** How loud a part gets, apart from its few loudest moments. */
    const topOf = (b: number, part: number): number => {
      const count = new Uint32Array(256);
      for (const f of frames) count[f[b]!]!++;
      let left = Math.floor(frames.length * (1 - part));
      for (let v = 255; v > 0; v--) if ((left -= count[v]!) < 0) return v;
      return 0;
    };
    const tops = Array.from({ length: FINE }, (_, b) => topOf(b, 0.98));
    const loudest = Math.max(...tops);
    /* only the part of the scale that this song uses, so that a lone cello fills the picture too */
    const used = tops.map((t) => t > loudest - 56 && t > 60);
    let [a, z] = [Math.max(0, used.indexOf(true)), used.lastIndexOf(true) + 1 || FINE];
    for (let grow = 0; z - a < BANDS; grow++) if (grow % 2 && z < FINE) z++; else if (a > 0) a--; else z++;
    const out = Buffer.alloc(16 + frames.length * BANDS);
    out.write("GSL1", 0, "latin1");
    out[4] = FPS;
    out[5] = BANDS;
    out.writeUInt32LE(frames.length, 8);
    const wide = (z - a) / BANDS;
    const parts = Array.from({ length: BANDS }, (_, k) => Array.from({ length: Math.max(1, Math.ceil(a + (k + 1) * wide) - Math.floor(a + k * wide)) }, (_, i) => Math.min(FINE - 1, Math.floor(a + k * wide) + i)));
    /* the quieter parts are brought up a little, so that they are seen beside the bass */
    const lift = parts.map((p) => (loudest - Math.max(...p.map((b) => tops[b]!))) * 0.55);
    const reach = 100;
    const full = loudest + 4;
    if (loudest > 60)
      frames.forEach((f, i) => {
        for (let k = 0; k < BANDS; k++) {
          let v = 0;
          for (const b of parts[k]!) v = Math.max(v, f[b]!);
          const x = Math.max(0, Math.min(1, (v + lift[k]! - (full - reach)) / reach));
          out[16 + i * BANDS + k] = Math.round(255 * x ** 1.35);
        }
      });
    return out;
  }
}
