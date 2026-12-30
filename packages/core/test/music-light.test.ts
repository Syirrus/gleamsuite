import { describe, expect, it } from "vitest";
import { musicLight as light } from "../src/index";

const cover = (...parts: [number, number, number, number][]) => parts.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat());
const hue = ([r, g, b]: light.Rgb) => {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min || 1;
  return (60 * (max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4) + 360) % 360;
};
const off = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
const bright = ([r, g, b]: light.Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;

describe("the light of a song", () => {
  const file = (frames: number[][]) => {
    const out = new Uint8Array(16 + frames.length * 4);
    out.set([0x47, 0x53, 0x4c, 0x31, 10, 4]);
    new DataView(out.buffer).setUint32(8, frames.length, true);
    frames.forEach((f, i) => out.set(f, 16 + i * 4));
    return out.buffer;
  };
  it("is read between moments and between bands, and is dark outside of the song", () => {
    const l = light.readLight(file([[0, 0, 0, 0], [255, 0, 0, 255]]))!;
    expect(l).toMatchObject({ fps: 10, bands: 4, frames: 2 });
    expect(light.loud(l, 0.05, 0)).toBeCloseTo(0.5);
    expect(light.loud(l, 0.1, 0.5)).toBeCloseTo(0.5);
    expect(light.loud(l, 0.1, 9)).toBe(1);
    for (const t of [-1, 0.2, 99]) expect(light.loud(l, t, 0)).toBe(0);
  });
  it("takes nothing that breaks off", () => {
    expect(light.readLight(file([[1, 2, 3, 4]]).slice(0, 18))).toBeNull();
    expect(light.readLight(new ArrayBuffer(3))).toBeNull();
  });
});

describe("the colours of a cover", () => {
  it("are those that are in it", () => {
    const p = light.paintOf(cover([500, 15, 51, 56], [300, 232, 85, 63], [200, 255, 179, 92]));
    const all = [p.a, p.b, p.c].map(hue);
    expect(all.some((h) => off(h, 8) < 25), String(all)).toBe(true);
    expect(all.some((h) => off(h, 187) < 30), String(all)).toBe(true);
  });
  it("always glow on a dark ground and differ from each other, whatever the cover", () => {
    const covers = [null, cover([100, 128, 128, 128]), cover([100, 255, 255, 255]), cover([100, 0, 0, 0]), cover([100, 255, 0, 0]), cover([90, 20, 20, 90], [10, 250, 240, 60]), cover([50, 0, 255, 0], [50, 0, 0, 255])];
    for (const c of covers) {
      const p = light.paintOf(c);
      expect(bright(p.g)).toBeLessThan(40);
      expect(bright(p.a)).toBeGreaterThan(150);
      for (const x of [p.b, p.c, ...p.tun]) expect(bright(x)).toBeGreaterThan(70);
      expect(off(hue(p.b), hue(p.c))).toBeGreaterThan(25);
      for (const x of [p.a, p.b, p.c, p.g]) for (const v of x) expect(v >= 0 && v <= 255 && Number.isInteger(v)).toBe(true);
    }
  });
});
