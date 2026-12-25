import { fork } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withScans, type PdfText, type ScanProblem, type ScanProgress } from "@gleamsuite/core";
import { db } from "./db";

/*
 * Reads scanned PDFs: draws each page as a picture, has the AI model write out what is on it, and keeps the text in
 * `scan_pages`. One page at a time for the whole workspace, as the model has answers to give too. What was read stays,
 * so a restart or a closed browser tab costs one page at most.
 */

/** Reading cannot go on, for a reason that is the same for the next page. */
export class ScanStop extends Error {
  constructor(readonly problem: ScanProblem) {
    super(problem);
  }
}

/** Writes out the page in a picture; null when nothing useful came back. Throws a `ScanStop` when it is no use to go on. */
export type PageReader = (jpeg: Buffer) => Promise<string | null>;

const drawFile = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "./pdfDraw.ts" : "./pdfDraw.js", import.meta.url));
const DRAW_MS = 40_000;

/** What a drawing program may open: itself and installed libraries, and none of the files people store. */
export const drawArgs = (() => {
  const made = new Map<string, string[]>();
  return (file = drawFile) => {
    const known = made.get(file);
    if (known) return known;
    const from = createRequire(import.meta.url);
    const library = from.resolve("pdfjs-dist/package.json");
    // Looking for a library tries each folder of libraries from there up, and the package.json files on the way.
    const libraries = [from, createRequire(library)].flatMap((r) => r.resolve.paths("@napi-rs/canvas") ?? []);
    const above: string[] = [];
    for (let dir = path.dirname(file); above.length < 12; dir = path.dirname(dir)) {
      above.push(path.join(dir, "package.json"));
      if (path.dirname(dir) === dir) break;
    }
    const open = [...new Set([file, ...libraries.map((dir) => path.join(dir, "*")), ...above])];
    const args = ["--permission", "--allow-addons", ...open.map((f) => `--allow-fs-read=${f}`), "--max-old-space-size=768", "--no-warnings"];
    made.set(file, args);
    return args;
  };
})();

/** One page of a PDF as a JPEG, "blank" when there is nothing on it, or null when it cannot be drawn. */
export function drawPage(bytes: Uint8Array, page: number, timeoutMs = DRAW_MS): Promise<Buffer | "blank" | null> {
  return new Promise((resolve) => {
    let settled = false;
    const child = fork(drawFile, [], { env: {}, execArgv: drawArgs(), serialization: "advanced", stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const end = (answer: Buffer | "blank" | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(answer);
    };
    const timer = setTimeout(() => end(null), timeoutMs);
    child.on("message", (m: { ready?: true; blank?: true; jpeg?: Uint8Array; failed?: string }) => {
      if (m.ready) child.send({ bytes, page }, () => {});
      else end(m.blank ? "blank" : m.jpeg ? Buffer.from(m.jpeg) : null);
    });
    child.on("error", () => end(null));
    child.on("exit", () => end(null));
  });
}

interface Work {
  key: string;
  /** Pages still to read. */
  pages: number[];
  load: () => Promise<Uint8Array>;
  read: PageReader;
  /** Who asked for it; it stops when all of them take it back. */
  wanted: Set<string>;
}

/** Files being read, the next one first. They take turns page by page, so a letter does not wait for a whole book. */
const works = new Map<string, Work>();
const problems = new Map<string, ScanProblem>();
/** The file whose page is being read now, and its bytes, which the next page needs again. */
let current: string | null = null;
let held: { key: string; bytes: Uint8Array } | null = null;
let going = false;

/** How long the last pages took, for the time that is left. */
const took: number[] = [];
const FIRST_GUESS = 30;
const perPage = () => (took.length ? took.reduce((a, b) => a + b, 0) / took.length : FIRST_GUESS);

/** Set by the AI routes: whether the model is giving someone an answer, which goes first. */
let answering: () => boolean = () => false;
export function scansYieldTo(busy: () => boolean): void {
  answering = busy;
}
const YIELD_MS = 120_000;

async function quiet(): Promise<void> {
  const until = Date.now() + YIELD_MS;
  while (answering() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
}

async function readOne(work: Work, page: number): Promise<void> {
  if (held?.key !== work.key) held = { key: work.key, bytes: await work.load() };
  const picture = await drawPage(held.bytes, page);
  // A page that cannot be drawn or made out is kept as such, so it is not tried again each time.
  const began = Date.now();
  const text = picture === "blank" ? "" : picture ? ((await work.read(picture)) ?? "[unreadable]") : "[unreadable]";
  // Empty pages take no time and would make the rest look quicker than it is.
  if (picture && picture !== "blank") {
    took.push((Date.now() - began) / 1000);
    if (took.length > 12) took.shift();
  }
  // The file may have been deleted meanwhile.
  if (gone.has(work.key)) return;
  await db.query("insert into scan_pages (blob_key, page, text) values ($1, $2, $3) on conflict (blob_key, page) do nothing", [work.key, page, text]);
}

const gone = new Set<string>();

async function run(): Promise<void> {
  if (going) return;
  going = true;
  try {
    for (;;) {
      const work = works.values().next().value;
      if (!work) break;
      await quiet();
      if (!works.has(work.key)) continue;
      const page = work.pages[0]!;
      current = work.key;
      try {
        await readOne(work, page);
        work.pages = work.pages.filter((p) => p !== page);
      } catch (err) {
        problems.set(work.key, err instanceof ScanStop ? err.problem : "away");
        if (problems.size > 200) problems.delete(problems.keys().next().value!);
        works.delete(work.key);
      }
      current = null;
      // To the back of the line, unless it was taken back or is finished.
      if (works.delete(work.key) && work.pages.length) works.set(work.key, work);
    }
  } finally {
    going = false;
    current = null;
    held = null;
    gone.clear();
  }
}

/** Has these pages read, for this user. Asking again for a file that is being read changes nothing. */
export function startScan(key: string, pages: number[], userId: string, load: Work["load"], read: PageReader): void {
  if (!pages.length) return;
  problems.delete(key);
  const work = works.get(key);
  if (work) work.wanted.add(userId);
  else works.set(key, { key, pages: [...pages], load, read, wanted: new Set([userId]) });
  void run();
}

/** This user no longer needs it. What was read is kept, and it goes on when someone else is waiting for it. */
export function stopScan(key: string, userId: string): void {
  const work = works.get(key);
  if (!work?.wanted.delete(userId)) return;
  if (!work.wanted.size) works.delete(key);
}

/** The pages of a stored file that were read. */
export async function scanTexts(key: string): Promise<Map<number, string>> {
  const rows = await db.query<{ page: number; text: string }>("select page, text from scan_pages where blob_key = $1", [key]);
  return new Map(rows.map((r) => [Number(r.page), r.text]));
}

/** How far a file is, of whose pages these are pictures. */
export function scanProgress(key: string, pages: number[], read: ReadonlyMap<number, string>): ScanProgress {
  const done = pages.filter((p) => read.has(p)).length;
  if (done >= pages.length) return { total: pages.length, done, state: "done" };
  const work = works.get(key);
  const problem = problems.get(key);
  if (!work) return { total: pages.length, done, state: "idle", ...(problem ? { problem } : {}) };
  // Files take turns, so each of the others adds at most as many pages as this one still has.
  const mine = pages.length - done;
  const ahead = [...works.values()].reduce((n, w) => n + (w === work ? mine : Math.min(mine, w.pages.length)), 0);
  return { total: pages.length, done, state: current === key ? "reading" : "waiting", left: Math.round(ahead * perPage()) };
}

/** A PDF with the pages that were read from pictures in their places. */
export async function withStoredScans(key: string, pdf: PdfText): Promise<{ pdf: PdfText; read: Map<number, string> }> {
  const read = await scanTexts(key);
  return { pdf: read.size ? withScans(pdf, read) : pdf, read };
}

/** Forgets files that are deleted for good. */
export async function dropScans(keys: string[]): Promise<void> {
  if (!keys.length) return;
  for (const key of keys) {
    works.delete(key);
    problems.delete(key);
    if (going) gone.add(key);
  }
  await db.query("delete from scan_pages where blob_key = any($1::text[])", [keys]);
}

/** A copy of a file does not have to be read again. */
export async function copyScans(from: string, to: string): Promise<void> {
  await db.query("insert into scan_pages (blob_key, page, text) select $2, page, text from scan_pages where blob_key = $1 on conflict do nothing", [from, to]);
}
