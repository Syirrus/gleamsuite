import { createCanvas, loadImage } from "@napi-rs/canvas";
import { expect, it } from "vitest";
import { pictureSize, shrinkPicture, wallpaperJpeg } from "../src/pictures";

const picture = (w: number, h: number) => {
  const c = createCanvas(w, h);
  const g = c.getContext("2d");
  g.fillStyle = "#e02020";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#2020e0";
  g.fillRect(0, 0, w / 2, h / 2);
  return c;
};
/** The same picture as a camera held on its side would store it: EXIF says how to turn it. */
const turned = (jpeg: Buffer, how: number) => {
  const exif = Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from("Exif\0\0"), 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, how, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
};
const colourAt = async (url: string, x: number, y: number) => {
  const image = await loadImage(Buffer.from(url.split(",")[1]!, "base64"));
  const c = createCanvas(image.width, image.height).getContext("2d");
  c.drawImage(image, 0, 0);
  const [r, , b] = c.getImageData(Math.floor(x * (image.width - 1)), Math.floor(y * (image.height - 1)), 1, 1).data;
  return { size: [image.width, image.height], blue: b! > r! };
};

it("reads a picture's size without opening it", () => {
  const c = picture(300, 200);
  for (const b of [c.toBuffer("image/png"), c.toBuffer("image/jpeg"), c.toBuffer("image/webp")]) expect(pictureSize(b)).toEqual({ width: 300, height: 200 });
  expect(pictureSize(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'></svg>"))).toBeNull();
  // A mark that has no length, put in front to make a small size be read where a large one follows.
  const small = Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 100, 0, 100, 3]);
  expect(pictureSize(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0x01, 0, 4, 0, 0]), small, Buffer.alloc(40)]))).toBeNull();
});

it("makes pictures smaller, and upright however the camera was held", async () => {
  const jpeg = picture(1200, 800).toBuffer("image/jpeg");
  expect(await colourAt(await shrinkPicture(jpeg, 600, 1_900_000), 0.1, 0.1)).toEqual({ size: [600, 400], blue: true });
  // Turned a quarter: the blue corner, stored at the top left, belongs at the top right.
  const onSide = await shrinkPicture(turned(jpeg, 6), 600, 1_900_000);
  expect(await colourAt(onSide, 0.9, 0.1)).toEqual({ size: [400, 600], blue: true });
  expect((await colourAt(onSide, 0.1, 0.1)).blue).toBe(false);
});

it("refuses what it should not open", async () => {
  await expect(shrinkPicture(Buffer.from("not a picture at all, only words that go on"), 600, 1e6)).rejects.toThrow(/cannot be opened/);
  const bomb = picture(10, 10).toBuffer("image/png");
  bomb.writeUInt32BE(60_000, 16);
  bomb.writeUInt32BE(60_000, 20);
  await expect(shrinkPicture(bomb, 600, 1e6)).rejects.toThrow(/too large/);
});

it("finds a wallpaper's colour", async () => {
  const { jpeg, accent } = await wallpaperJpeg(picture(400, 300).toBuffer("image/png"), 2560);
  expect(pictureSize(jpeg)).toEqual({ width: 400, height: 300 });
  expect(accent).toMatch(/^#e/);
});
