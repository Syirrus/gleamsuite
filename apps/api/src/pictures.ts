import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ACCENT_SIDE, accentOf } from "@gleamsuite/core";
import type { PictureAnswer, PictureTask } from "./pictureDraw";
import { drawArgs } from "./scans";

/* Pictures made smaller on the server, for runs that no browser takes part in. */

const drawFile = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./pictureDraw.ts" : "./pictureDraw.js", import.meta.url));
const DRAW_MS = 30_000;
/** The largest picture that is unpacked: a 108 megapixel photo would take 430 MB. */
const MAX_PIXELS = 72_000_000;
export const MAX_PICTURE_BYTES = 60 * 1024 ** 2;

/** The size a picture says it has, read without unpacking it; null for kinds that are not opened here. */
export function pictureSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (/^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    return null;
  }
  if (b.readUInt16BE(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 < b.length; ) {
    if (b[at] !== 0xff) return null;
    const mark = b[at + 1]!;
    if (mark === 0xff) {
      at++;
      continue;
    }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) };
    // Marks without a length do not stand before the size; reading on as if they had one could be led to a wrong size.
    if (mark < 0xc0 || (mark >= 0xd0 && mark <= 0xda)) return null;
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}

// Unpacked pictures are large, so one is made at a time.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = last.then(fn, fn);
  last = next.catch(() => {});
  return next;
}

function draw(task: PictureTask): Promise<PictureAnswer> {
  return new Promise((resolve) => {
    let settled = false;
    const child = fork(drawFile, [], { env: {}, execArgv: drawArgs(drawFile), serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const end = (answer: PictureAnswer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(answer);
    };
    const timer = setTimeout(() => end({ failed: "unreadable" }), DRAW_MS);
    child.on("message", (m: { ready: true } | PictureAnswer) => {
      if ("ready" in m) child.send(task, () => {});
      else end(m);
    });
    child.on("error", () => end({ failed: "unreadable" }));
    child.on("exit", () => end({ failed: "unreadable" }));
  });
}

async function make(bytes: Buffer, o: { side: number; most: number | null; accent?: boolean }): Promise<{ jpeg: Buffer; small?: Uint8ClampedArray }> {
  if (bytes.length > MAX_PICTURE_BYTES) throw new Error("the picture is too large to look at.");
  const size = pictureSize(bytes);
  if (!size?.width || !size.height) throw new Error("this kind of picture cannot be opened here.");
  if (size.width * size.height > MAX_PIXELS) throw new Error("the picture is too large to look at.");
  const answer = await inTurn(() => draw({ bytes, side: o.side, most: o.most, accent: o.accent ? ACCENT_SIDE : null }));
  if ("failed" in answer) throw new Error(answer.failed === "detailed" ? "the picture is too detailed to send." : "the picture could not be opened.");
  return { jpeg: Buffer.from(answer.jpeg), ...(answer.small ? { small: answer.small } : {}) };
}

/** A picture ready to send to the model, as a data address of at most `most` characters. */
export const shrinkPicture = async (bytes: Buffer, side: number, most: number): Promise<string> => `data:image/jpeg;base64,${(await make(bytes, { side, most })).jpeg.toString("base64")}`;

/** The same as it is, for a model that writes down what is in it. */
export const photoJpeg = async (bytes: Buffer, side: number, most: number): Promise<Buffer> => (await make(bytes, { side, most })).jpeg;

/** A picture as a wallpaper, drawn afresh, which also leaves behind where and with what it was taken; and its colour. */
export async function wallpaperJpeg(bytes: Buffer, side: number): Promise<{ jpeg: Buffer; accent: string | null }> {
  const { jpeg, small } = await make(bytes, { side, most: null, accent: true });
  return { jpeg, accent: small ? accentOf(small) : null };
}
