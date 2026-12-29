import { createCanvas } from "@napi-rs/canvas";

/* Songs are made here, each a moment of silence with tags as they are found in real files. */

export const id3 = (tags: Record<string, string>, picture?: Buffer): Buffer => {
  const frame = (name: string, body: Buffer) => {
    const head = Buffer.alloc(10);
    head.write(name, 0, "latin1");
    head.writeUInt32BE(body.length, 4);
    return Buffer.concat([head, body]);
  };
  const frames = Object.entries(tags).map(([k, v]) => frame(k, Buffer.concat([Buffer.from([1, 0xff, 0xfe]), Buffer.from(v, "utf16le")])));
  if (picture) frames.push(frame("APIC", Buffer.concat([Buffer.from("\0image/png\0\x03\0", "latin1"), picture])));
  const body = Buffer.concat(frames);
  const n = body.length;
  return Buffer.concat([Buffer.from("ID3\x03\0\0", "latin1"), Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]), body]);
};
/** MPEG 1 layer 3, 128 kbit/s, 44.1 kHz: a frame of 417 bytes lasts 26 ms. */
export const silence = (frames: number) => Buffer.concat(Array.from({ length: frames }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413)])));
/** The same at a rate that changes, 128 and 192 kbit/s, without a word on how long it is. */
export const changing = (frames: number) => Buffer.concat(Array.from({ length: frames }, (_, n) => Buffer.concat([Buffer.from([0xff, 0xfb, n % 3 ? 0xb0 : 0x90, 0x00]), Buffer.alloc(n % 3 ? 622 : 413)])));
export const square = (color: string, size = 300, height = size) => {
  const c = createCanvas(size, height);
  const pen = c.getContext("2d");
  pen.fillStyle = color;
  pen.fillRect(0, 0, size, height);
  return c.toBuffer("image/png");
};
