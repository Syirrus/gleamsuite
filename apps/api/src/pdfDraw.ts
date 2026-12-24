import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

/*
 * Draws one page of a PDF as a picture, for reading scans. Drawing takes a part that is not JavaScript, which a file
 * that is made to do harm could bring down, so this runs as a program of its own: without the server's settings and
 * passwords, unable to open files other than its own library, and for one page only.
 * This file runs by itself, without the rest of the server, so it uses nothing from it.
 */

/** Pixels in a page, whatever its shape: 150 dots per inch for A4, where small print is still sharp. */
const PIXELS = 1240 * 1754;
const LONGEST = 4000;
/** The largest picture that is unpacked: an A3 page at 600 dots per inch. */
const MAX_IMAGE = 72_000_000;

const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const folder = (name: string) => path.join(root, name) + path.sep;

/** The library's own tables, fonts and decoders, from this disk. */
class Files {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const from = { cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts", wasmUrl: "wasm" }[kind];
    if (!from || !/^[\w-]+\.\w+$/.test(filename)) throw new Error("Not available");
    return new Uint8Array(readFileSync(path.join(root, from, filename)));
  }
}

/** Whether there is nothing on it but paper: hardly any spots that are much lighter or darker than most of it. */
function isBlank(data: Uint8ClampedArray): boolean {
  const light = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) light[(data[i]! * 3 + data[i + 1]! * 6 + data[i + 2]!) / 10 | 0]!++;
  const paper = light.indexOf(Math.max(...light));
  let marks = 0;
  for (let v = 0; v < 256; v++) if (Math.abs(v - paper) > 50) marks += light[v]!;
  return marks < (data.length / 4) * 0.00005;
}

async function draw(bytes: Uint8Array, n: number): Promise<{ blank: true } | { jpeg: Uint8Array }> {
  const pdfjs = (await import(pathToFileURL(path.join(root, "legacy/build/pdf.min.mjs")).href)) as typeof import("pdfjs-dist");
  const task = pdfjs.getDocument({
    // What came from the server is a Buffer, which the library does not take.
    data: new Uint8Array(bytes),
    cMapUrl: folder("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: folder("standard_fonts"),
    wasmUrl: folder("wasm"),
    BinaryDataFactory: Files,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    maxImageSize: MAX_IMAGE,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const pdf = await task.promise;
  const page = await pdf.getPage(n);
  const { width, height } = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(Math.sqrt(PIXELS / (width * height)), LONGEST / Math.max(width, height)) });
  type Drawing = { canvas: { toBuffer(type: "image/jpeg", quality: number): Buffer }; context: { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } } };
  const [w, h] = [Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height))];
  const { canvas, context } = (pdf.canvasFactory as { create(w: number, h: number): Drawing }).create(w, h);
  await page.render({ canvas: canvas as never, canvasContext: context as never, viewport, background: "#ffffff" }).promise;
  if (isBlank(context.getImageData(0, 0, w, h).data)) return { blank: true };
  return { jpeg: canvas.toBuffer("image/jpeg", 80) };
}

process.once("message", (task: { bytes: Uint8Array; page: number }) => {
  draw(task.bytes, task.page)
    .catch((err: Error) => ({ failed: err.name }))
    .then((answer) => process.send!(answer, () => process.exit(0)));
});
process.on("disconnect", () => process.exit(0));
process.send!({ ready: true });
