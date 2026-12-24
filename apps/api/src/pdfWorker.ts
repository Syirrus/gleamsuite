import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

/*
 * Takes the pieces of text out of one PDF, in a thread of its own: a PDF from the web may be made to hang or to fill
 * the memory, and then only this thread is stopped. It sends every page as it is read, so a very long file still
 * gives its first part. Only the text is taken out: nothing is drawn, no fonts are loaded and no scripts are run.
 * This file runs by itself, without the rest of the server, so it uses nothing from it.
 */

interface Task {
  bytes: Uint8Array;
  maxPages: number;
}

const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const port = parentPort!;
const { bytes, maxPages } = workerData as Task;

// The library says at the start that it cannot draw here, which it never has to.
const say = console.warn;
console.warn = () => {};
const pdfjs = (await import(pathToFileURL(path.join(root, "legacy/build/pdf.min.mjs")).href)) as typeof import("pdfjs-dist");
console.warn = say;

/** Tables that say which characters the codes of Chinese, Japanese and Korean files stand for, from this disk. */
class CMaps {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    if (kind !== "cMapUrl" || !/^[\w-]+\.bcmap$/.test(filename)) throw new Error("Not available");
    return new Uint8Array(readFileSync(path.join(root, "cmaps", filename)));
  }
}

try {
  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: path.join(root, "cmaps") + path.sep,
    cMapPacked: true,
    BinaryDataFactory: CMaps,
    useWorkerFetch: false,
    useWasm: false,
    disableFontFace: true,
    useSystemFonts: false,
    enableXfa: false,
    verbosity: 0,
  } as Parameters<typeof pdfjs.getDocument>[0]);
  const pdf = await task.promise;
  port.postMessage({ total: pdf.numPages });
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
    const texts: string[] = [];
    const places: number[] = [];
    // A page that is damaged is left empty; the others still count.
    try {
      const page = await pdf.getPage(n);
      for (const item of (await page.getTextContent()).items) {
        if (!("str" in item)) continue;
        texts.push(item.str);
        places.push(...item.transform.slice(0, 6).map(Number), item.width, item.height);
      }
      page.cleanup();
    } catch {
      texts.length = places.length = 0;
    }
    port.postMessage({ texts, places: Float64Array.from(places) });
  }
  port.postMessage({ done: true });
} catch (err) {
  port.postMessage({ failed: (err as Error).name });
}
