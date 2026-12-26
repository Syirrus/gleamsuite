import { Worker } from "node:worker_threads";
import { MAX_PDF_MB, PDF_TROUBLE, pdfHasText, pdfParagraphs, pdfPiece, type PdfPiece, type PdfText, type PdfTrouble } from "@gleamsuite/core";

/** The largest PDF that is read, and how much of it: a report of many hundreds of pages. */
export const MAX_PDF_BYTES = MAX_PDF_MB * 1024 * 1024;
const MAX_PAGES = 1200;
const MAX_CHARS = 3_000_000;
const MAX_PIECES = 600_000;
/** The parser's own memory; a file that needs more is made to need it. */
const MEMORY_MB = 512;
/** How much the whole server may grow meanwhile. What a file unpacks to does not count as the parser's own memory. */
const GROWTH = 900 * 1024 * 1024;
/** How many PDFs are read at the same time; the rest wait, so a search with four of them does not fill the processor. */
const AT_ONCE = 2;
/** From this size on they are read one at a time: each takes several times its size in memory. */
const LARGE = 40 * 1024 * 1024;

/** Why a PDF gives no text. The message is a short reason for the model or the user. */
export class PdfError extends Error {
  /** For a scan, `pdf` is the little text there is, page by page. */
  constructor(readonly trouble: PdfTrouble, readonly pdf?: PdfText) {
    super(PDF_TROUBLE[trouble]);
  }
}

let running = 0;
const waiting: (() => void)[] = [];
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try {
    return await work();
  } finally {
    // The place goes straight to the next in line.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

let last: Promise<unknown> = Promise.resolve();
function alone<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  last = mine.catch(() => {});
  return mine;
}

type Message = { total: number } | { texts: string[]; places: Float64Array } | { done: true } | { failed: string };

const workerFile = new URL(import.meta.url.endsWith(".ts") ? "./pdfWorker.ts" : "./pdfWorker.js", import.meta.url);

/** `ours`: nobody else needs the bytes, so they are handed over instead of copied. */
function extract(bytes: Uint8Array, timeoutMs: number, ours: boolean): Promise<{ pages: PdfPiece[][]; total: number }> {
  return new Promise((resolve, reject) => {
    const pages: PdfPiece[][] = [];
    let total = 0;
    let chars = 0;
    let pieces = 0;
    let settled = false;
    // The file goes along, and none of the server's settings and passwords.
    const own = ours && bytes.buffer instanceof ArrayBuffer && bytes.byteLength === bytes.buffer.byteLength ? new Uint8Array(bytes.buffer) : new Uint8Array(bytes);
    const worker = new Worker(workerFile, {
      workerData: { bytes: own, maxPages: MAX_PAGES },
      transferList: [own.buffer],
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    });
    const end = (trouble?: PdfTrouble) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      void worker.terminate();
      if (trouble) reject(new PdfError(trouble));
      else resolve({ pages, total });
    };
    // What was read in time is used; a long report's first hundred pages say more than nothing.
    const timer = setTimeout(() => end(pages.length ? undefined : "slow"), timeoutMs);
    const before = process.memoryUsage.rss();
    const watch = setInterval(() => {
      if (process.memoryUsage.rss() - before > GROWTH) end(pages.length ? undefined : "large");
    }, 200);
    worker.on("message", (m: Message) => {
      if (settled) return;
      if ("total" in m) total = m.total;
      else if ("texts" in m) {
        pages.push(m.texts.map((t, i) => pdfPiece(t, m.places.subarray(i * 8, i * 8 + 6), m.places[i * 8 + 6]!, m.places[i * 8 + 7]!)));
        chars += m.texts.reduce((n, t) => n + t.length, 0);
        pieces += m.texts.length;
        if (chars > MAX_CHARS || pieces > MAX_PIECES) end();
      } else if ("done" in m) end();
      else end(m.failed === "PasswordException" ? "locked" : "broken");
    });
    worker.on("error", () => end(pages.length ? undefined : "broken"));
    worker.on("exit", () => end(pages.length ? undefined : "broken"));
  });
}

/**
 * The text of a PDF, or a `PdfError` that says why there is none. One that is still to be loaded is loaded in its
 * turn, and what was loaded for this is used up by it.
 */
export async function readPdf(source: Uint8Array | (() => Promise<Uint8Array>), timeoutMs = 20_000): Promise<PdfText> {
  const { pages, total } = await inTurn(async () => {
    const bytes = typeof source === "function" ? await source() : source;
    if (bytes.length > MAX_PDF_BYTES) throw new PdfError("large");
    // Some files have a few bytes of something else before they begin.
    if (!Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024)).includes("%PDF-")) throw new PdfError("broken");
    const read = () => extract(bytes, timeoutMs, typeof source === "function");
    return bytes.length > LARGE ? alone(read) : read();
  });
  const text: PdfText = { pages: pdfParagraphs(pages), total };
  if (!pdfHasText(text)) throw new PdfError("scan", text);
  return text;
}

/** Texts of files in Drive, kept for a while: one request reads the same file many times. The key changes with the file. */
const kept = new Map<string, Promise<PdfText | PdfError>>();
const KEPT = 12;

/** The text of a stored PDF, or why there is none. */
export function storedPdf(key: string, load: () => Promise<Uint8Array>): Promise<PdfText | PdfError> {
  const known = kept.get(key);
  if (known) {
    // Used again, so it stays longest.
    kept.delete(key);
    kept.set(key, known);
    return known;
  }
  const reading = readPdf(load).catch((err: unknown) => {
    // A busy moment passes; the other reasons stay true for this file.
    if (!(err instanceof PdfError) || err.trouble === "slow") kept.delete(key);
    if (err instanceof PdfError) return err;
    throw err;
  });
  kept.set(key, reading);
  while (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return reading;
}
