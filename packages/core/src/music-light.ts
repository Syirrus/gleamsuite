/*
 * How loud each part of a song is, thirty times a second: what the moving pictures in the player are drawn from. The
 * Music addon works it out (see addons/music/src/light.ts), and this reads it.
 */

export interface Light {
  fps: number;
  bands: number;
  frames: number;
  /** 0 to 255, one frame after the other, from the lowest band to the highest. */
  all: Uint8Array;
}

export function readLight(file: ArrayBuffer): Light | null {
  if (file.byteLength < 16) return null;
  const head = new DataView(file);
  if (head.getUint32(0) !== 0x47534c31) return null;
  const [fps, bands, frames] = [head.getUint8(4), head.getUint8(5), head.getUint32(8, true)];
  if (!fps || !bands || file.byteLength < 16 + frames * bands) return null;
  return { fps, bands, frames, all: new Uint8Array(file, 16, frames * bands) };
}

/** From 0 to 1, also between two of the measured moments and between two bands. */
export function loud(l: Light, seconds: number, band: number): number {
  const at = seconds * l.fps;
  const f = Math.floor(at);
  if (f < 0 || f >= l.frames) return 0;
  const b = Math.max(0, Math.min(l.bands - 1, band));
  const [k, m] = [Math.floor(b), Math.min(l.bands - 1, Math.floor(b) + 1)];
  const of = (n: number) => {
    const i = Math.min(l.frames - 1, n) * l.bands;
    return l.all[i + k]! + (l.all[i + m]! - l.all[i + k]!) * (b - k);
  };
  return (of(f) + (of(f + 1) - of(f)) * (at - f)) / 255;
}

/* ---- the colours of the pictures, taken from the cover ---- */

export type Rgb = readonly [number, number, number];
export interface Paint {
  /** The light one, the main one and one that stands out against both. */
  a: Rgb;
  b: Rgb;
  c: Rgb;
  /** The dark ground behind them. */
  g: Rgb;
  /** Near, middle and far in the tunnel. */
  tun: readonly [Rgb, Rgb, Rgb];
}

const line = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const back = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
/** Lightness, strength and hue (0 to 1), as the eye tells them apart. */
function seen(r: number, g: number, b: number): [number, number, number] {
  const [x, y, z] = [line(r / 255), line(g / 255), line(b / 255)];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) / (2 * Math.PI) + 1) % 1];
}
/** The other way round. A colour that no screen can show is made paler until one can. */
export function shown(L: number, C: number, h: number): Rgb {
  for (let k = C; ; k -= 0.01) {
    const [A, B] = [Math.max(0, k) * Math.cos(2 * Math.PI * h), Math.max(0, k) * Math.sin(2 * Math.PI * h)];
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const out = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
    if (k > 0 && out.some((v) => v < -0.002 || v > 1.002)) continue;
    const [r, g, b] = out.map((v) => Math.round(255 * back(Math.max(0, Math.min(1, v))))) as [number, number, number];
    return [r, g, b];
  }
}

const HUES = 24;
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 1 - Math.abs(a - b));
/** For a cover without colour, and for a song without a cover. */
const PLAIN = [0.1, 0.02, 0.6] as const;

/** `px`: a small picture of the cover, four numbers a point. The hues are the cover's; how light and how strong they are is always right for glowing on a dark ground. */
export function paintOf(px: ArrayLike<number> | null): Paint {
  const bins = Array.from({ length: HUES }, () => ({ n: 0, x: 0, y: 0, l: 0 }));
  /** The dark parts by themselves: the ground takes after them. */
  const dark = { n: 0, x: 0, y: 0 };
  let points = 0;
  for (let i = 0; px && i + 3 < px.length; i += 4) {
    points++;
    const [L, C, h] = seen(px[i]!, px[i + 1]!, px[i + 2]!);
    if (L > 0.08 && L < 0.48 && C > 0.02) {
      dark.n++;
      dark.x += Math.cos(2 * Math.PI * h);
      dark.y += Math.sin(2 * Math.PI * h);
    }
    if (C < 0.035 || L < 0.12) continue;
    const b = bins[Math.floor(h * HUES) % HUES]!;
    const w = C * (0.4 + L);
    b.n += w;
    b.x += w * Math.cos(2 * Math.PI * h);
    b.y += w * Math.sin(2 * Math.PI * h);
    b.l += w * L;
  }
  const found = bins
    .map((b, i) => ({ hue: (Math.atan2(b.y, b.x) / (2 * Math.PI) + 1) % 1, n: b.n, near: b.n + 0.6 * (bins[(i + 1) % HUES]!.n + bins[(i + HUES - 1) % HUES]!.n), light: b.l / (b.n || 1) }))
    .filter((b) => b.n > 0.0012 * points)
    .sort((a, b) => b.near - a.near);
  const picked: { hue: number; light: number }[] = [];
  for (const f of found) if (picked.length < 3 && picked.every((p) => apart(p.hue, f.hue) > 0.09)) picked.push(f);
  const grey = !picked.length;
  if (grey) picked.push(...PLAIN.map((hue, i) => ({ hue, light: 1 - i / 4 })));
  // What the cover does not have stands a little beside what it has, or across from it.
  if (picked.length < 2) picked.push({ hue: (picked[0]!.hue + 0.12) % 1, light: 0 });
  if (picked.length < 3) {
    const [p, q] = [picked[0]!.hue, picked[1]!.hue];
    const far = [0.45, 0.6, 0.35, 0.72, 0.25].map((d) => (p + d) % 1).sort((x, y) => Math.min(apart(y, p), apart(y, q)) - Math.min(apart(x, p), apart(x, q)))[0]!;
    picked.push({ hue: far, light: 0 });
  }
  const [one, two, three] = picked as [{ hue: number; light: number }, { hue: number; light: number }, { hue: number; light: number }];
  const [light, main] = two.light > one.light ? [two.hue, one.hue] : [one.hue, two.hue];
  const k = grey ? 0.7 : 1;
  const deep = dark.n > points * 0.12 ? (Math.atan2(dark.y, dark.x) / (2 * Math.PI) + 1) % 1 : main;
  return {
    a: shown(0.84, 0.14 * k, light),
    b: shown(0.62, 0.19 * k, main),
    c: shown(0.68, 0.15 * k, three.hue),
    g: shown(0.19, 0.035 * k, deep),
    tun: [shown(0.73, 0.2 * k, light), shown(0.56, 0.23 * k, main), shown(0.66, 0.13 * k, three.hue)],
  };
}
