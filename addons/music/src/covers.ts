import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { print } from "./words.ts";

/*
 * Covers: each is drawn anew in three sizes, so that a list of hundreds loads little, and so that nothing but a plain
 * picture ever leaves this container.
 */

export const SIZES = { s: 240, m: 640, l: 1200 } as const;
export type Size = keyof typeof SIZES;
export const MOST_BYTES = 40 * 1024 ** 2;
const MOST_PIXELS = 50_000_000;

/** The size a picture says it has, read before anything unpacks it; null for what is none of the three kinds. */
export function sizeOf(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind !== "VP8L") return null;
    const bits = b.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1]!;
    if (mark === 0xff) at++;
    else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
    else at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}
export const fits = (b: Buffer): { width: number; height: number } | null => {
  const s = b.length <= MOST_BYTES ? sizeOf(b) : null;
  return s && s.width > 0 && s.height > 0 && s.width * s.height <= MOST_PIXELS ? s : null;
};

/** The colour that a cover is remembered by: the liveliest that covers enough of it, or else its average. */
export function tintOf(px: ArrayLike<number>): string {
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ n: 0, r: 0, g: 0, b: 0 }));
  const all = { n: 0, r: 0, g: 0, b: 0 };
  const add = (to: typeof all, weight: number, i: number) => {
    to.n += weight;
    to.r += px[i]! * weight;
    to.g += px[i + 1]! * weight;
    to.b += px[i + 2]! * weight;
  };
  for (let i = 0; i < px.length; i += 4) {
    const [r, g, b] = [px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255];
    add(all, 1, i);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    const lively = max ? d / max : 0;
    if (lively < 0.25 || max < 0.2) continue;
    const hue = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    add(bins[Math.floor((hue / 6) * BINS) % BINS]!, lively * max, i);
  }
  const near = bins.map((b, i) => b.n + 0.5 * (bins[(i + 1) % BINS]!.n + bins[(i + BINS - 1) % BINS]!.n));
  const best = bins[near.indexOf(Math.max(...near))]!;
  const pick = best.n >= (px.length / 4) * 0.02 ? best : all;
  const hex = (v: number) => Math.round(v / (pick.n || 1)).toString(16).padStart(2, "0");
  return `#${hex(pick.r)}${hex(pick.g)}${hex(pick.b)}`;
}

let drawn = 0;
export class Covers {
  private readonly place: { folder: string };
  /** One after the other: unpacked, a large one takes hundreds of megabytes. */
  private turn: Promise<unknown> = Promise.resolve();
  constructor(place: { folder: string }) {
    this.place = place;
  }
  file(cover: string, size: Size): string {
    return path.join(this.place.folder, cover.slice(0, 2), `${cover}-${size}.jpg`);
  }
  /** Draws the three sizes. The same picture on another album is the same cover. */
  make(picture: Buffer): Promise<{ cover: string; tint: string }> {
    const made = this.turn.then(() => this.draw(picture));
    this.turn = made.catch(() => {});
    return made;
  }
  private async draw(picture: Buffer): Promise<{ cover: string; tint: string }> {
    const cover = print(picture);
    const img = await loadImage(picture);
    const side = Math.min(img.width, img.height);
    const [x, y] = [(img.width - side) / 2, (img.height - side) / 2];
    // Nearly square is squeezed and nothing cut off; a wide one loses its sides.
    const whole = Math.max(img.width, img.height) / side < 1.12;
    const draw = (size: number) => {
      const canvas = createCanvas(size, size);
      const pen = canvas.getContext("2d");
      pen.imageSmoothingQuality = "high";
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, size, size);
      if (whole) pen.drawImage(img, 0, 0, size, size);
      else pen.drawImage(img, x, y, side, side, 0, 0, size, size);
      return canvas;
    };
    await mkdir(path.dirname(this.file(cover, "s")), { recursive: true });
    for (const [name, most] of Object.entries(SIZES) as [Size, number][]) {
      const bytes = await draw(Math.max(1, Math.min(most, side))).encode("jpeg", name === "s" ? 80 : 86);
      const to = this.file(cover, name);
      // Two albums may have the same picture, and be drawn at the same moment.
      const fresh = `${to}.${process.pid}-${++drawn}.new`;
      await writeFile(fresh, bytes);
      await rename(fresh, to);
    }
    return { cover, tint: tintOf(draw(48).getContext("2d").getImageData(0, 0, 48, 48).data) };
  }
  /** Takes away what no album has any more. */
  async tidy(used: Set<string>): Promise<void> {
    for (const folder of await readdir(this.place.folder).catch(() => [] as string[])) {
      if (!/^[0-9a-f]{2}$/.test(folder)) continue;
      for (const name of await readdir(path.join(this.place.folder, folder))) {
        if (/^[0-9a-f]{16}-[sml]\.jpg/.test(name) && !used.has(name.slice(0, 16))) await rm(path.join(this.place.folder, folder, name), { force: true });
      }
    }
  }
}
