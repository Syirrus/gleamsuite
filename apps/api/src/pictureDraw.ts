import { createCanvas, loadImage } from "@napi-rs/canvas";

/*
 * Makes a picture smaller, for the AI model or as a wallpaper. Like drawing pages (pdfDraw.ts), opening a picture takes
 * a part that is not JavaScript, so this runs as a program of its own: without the server's settings and passwords,
 * unable to open files, and for one picture only. It uses nothing from the rest of the server.
 */

export interface PictureTask {
  bytes: Uint8Array;
  /** The longest side it may have. */
  side: number;
  /** The most characters it may take as text, or null for one good quality. */
  most: number | null;
  /** Also read its colour, from a square copy with sides of this many pixels. */
  accent: number | null;
}
export type PictureAnswer = { jpeg: Uint8Array; small?: Uint8ClampedArray } | { failed: "unreadable" | "detailed" };

async function draw(task: PictureTask): Promise<PictureAnswer> {
  const image = await loadImage(Buffer.from(task.bytes)).catch(() => null);
  if (!image?.width || !image.height) return { failed: "unreadable" };
  // Already upright: the library turns a photo by what the camera noted.
  const { width: w, height: h } = image;
  const scale = Math.min(1, task.side / Math.max(w, h));
  const canvas = createCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const ctx = canvas.getContext("2d");
  // Transparent areas become white rather than black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  let small: Uint8ClampedArray | undefined;
  if (task.accent) {
    const copy = createCanvas(task.accent, task.accent).getContext("2d");
    copy.drawImage(canvas, 0, 0, task.accent, task.accent);
    small = copy.getImageData(0, 0, task.accent, task.accent).data;
  }
  for (const quality of task.most === null ? [86] : [85, 70, 50, 35]) {
    const jpeg = canvas.toBuffer("image/jpeg", quality);
    if (task.most === null || jpeg.length * (4 / 3) + 30 < task.most) return { jpeg, ...(small ? { small } : {}) };
  }
  return { failed: "detailed" };
}

process.once("message", (task: PictureTask) => {
  draw(task)
    .catch((): PictureAnswer => ({ failed: "unreadable" }))
    .then((answer) => process.send!(answer, () => process.exit(0)));
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
