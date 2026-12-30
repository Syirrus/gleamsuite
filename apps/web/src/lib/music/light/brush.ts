import { musicLight } from "@gleamsuite/core";

/* What every picture is drawn with. */

export type Rgb = musicLight.Rgb;
export type Paint = musicLight.Paint;
export const TAU = Math.PI * 2;
export const BANDS = 48;
export const WHITE: Rgb = [255, 255, 255];
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const rgb = (c: Rgb, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
export const blend = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

/** The sound of this moment, a little calmer than it is measured. */
export class Sound {
  light: musicLight.Light | null = null;
  readonly band = new Float32Array(BANDS);
  readonly slow = new Float32Array(BANDS);
  readonly peak = new Float32Array(BANDS);
  bass = 0;
  high = 0;
  all = 0;
  raw(t: number, b: number): number {
    return this.light ? musicLight.loud(this.light, t, b) : 0;
  }
  listen(t: number, dt: number) {
    this.bass = this.high = this.all = 0;
    for (let b = 0; b < BANDS; b++) {
      const v = this.raw(t, b);
      this.band[b]! += (v - this.band[b]!) * (1 - Math.exp(-dt * (v > this.band[b]! ? 38 : 9)));
      this.slow[b]! += (v - this.slow[b]!) * (1 - Math.exp(-dt * 4));
      this.peak[b] = Math.max(this.band[b]!, this.peak[b]! - dt * 0.32);
      if (b < 11) this.bass += this.band[b]! / 11;
      if (b > 31) this.high += this.band[b]! / 16;
      this.all += this.band[b]! / BANDS;
    }
  }
}
/** Between two bands. */
export const at = (a: Float32Array, b: number) => {
  const i = b | 0;
  return mix(a[i]!, a[Math.min(BANDS - 1, i + 1)]!, b - i);
};

/* Soft light is drawn once in a colour and then laid down as a picture: a phone does that hundreds of times a frame. */

const sheet = (w: number, h: number) => {
  const el = document.createElement("canvas");
  [el.width, el.height] = [w, h];
  return [el, el.getContext("2d")!] as const;
};
const MOST = 60;
const kept = (make: (c: Rgb) => HTMLCanvasElement) => {
  const all = new Map<number, HTMLCanvasElement>();
  return (c: Rgb) => {
    // While one colour turns into another, a step that nobody sees is enough.
    const [r, g, b] = [(c[0] >> 2) << 2, (c[1] >> 2) << 2, (c[2] >> 2) << 2];
    const key = (r << 16) | (g << 8) | b;
    let one = all.get(key);
    if (!one) {
      if (all.size >= MOST) all.clear();
      all.set(key, (one = make([r, g, b])));
    }
    return one;
  };
};
export const glow = kept((c) => {
  const [el, x] = sheet(128, 128);
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, rgb(c));
  g.addColorStop(0.35, rgb(c, 0.42));
  g.addColorStop(1, rgb(c, 0));
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 128);
  return el;
});
export const ray = kept((c) => {
  const [el, x] = sheet(8, 256);
  const g = x.createLinearGradient(0, 0, 0, 256);
  const w = blend(c, WHITE, 0.45);
  for (const [p, k, a] of [[0, c, 0], [0.45, c, 0.16], [0.8, c, 0.55], [0.93, w, 0.95], [0.965, w, 0.5], [1, c, 0]] as const) g.addColorStop(p, rgb(k, a));
  x.fillStyle = g;
  x.fillRect(0, 0, 8, 256);
  return el;
});

/** One picture: where it is drawn, how large it is, and between which heights the controls leave it free. */
export interface Scene {
  x: CanvasRenderingContext2D;
  w: number;
  h: number;
  top: number;
  bottom: number;
  t: number;
  dt: number;
  sound: Sound;
  paint: Paint;
  /** The tunnel is drawn below, so the ground stays clear. */
  over: boolean;
  cover: HTMLImageElement | null;
}
export function ground({ x, w, h, over, paint }: Scene) {
  if (over) return x.clearRect(0, 0, w, h);
  x.fillStyle = rgb(paint.g);
  x.fillRect(0, 0, w, h);
}
