import { fork } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withScans, type PdfText, type ScanProblem, type ScanProgress, type Spotted } from "@gleamsuite/core";
import { db } from "./db";

/*
 * Reads scanned PDFs: draws each page as a picture, has the AI model write out what is on it, and keeps the text in
 * `scan_pages`. One page at a time for the whole workspace, as the model has answers to give too. What was read stays,
 * so a restart or a closed browser tab costs one page at most.
 *
 * For people with the anonymizer on, photos are read the same way, as a file of one page, and what a model names as
 * private on a page is kept beside its text.
 */

/** Reading cannot go on, for a reason that is the same for the next page. */
export class ScanStop extends Error {
  constructor(readonly problem: ScanProblem) {
    super(problem);
  }
}

/** Writes out the page in a picture; null when nothing useful came back. Throws a `ScanStop` when it is no use to go on. */
export type PageReader = (jpeg: Buffer) => Promise<string | null>;
/** Names what may be private in the text of a page. */
export type NameFinder = (text: string) => Promise<Spotted[]>;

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
  draw: (bytes: Uint8Array, page: number) => Promise<Buffer | "blank" | null>;
  /** Somebody wants to know what is private in it as well. */
  names?: NameFinder;
  /** Who asked for it; it stops when all of them take it back. */
  wanted: Set<string>;
  /** Nobody wants it any more, not even the page that is being read. */
  dropped?: boolean;
}

/** Files being read, the next one first. They take turns page by page, so a letter does not wait for a whole book. */
const works = new Map<string, Work>();
/** The most files one person can have in line, so that they do not keep everybody else waiting. */
const MAX_IN_LINE = 24;
/** Why it stopped, for each person who waited: what stops one, such as their choice of model, need not stop another. */
const problems = new Map<string, Map<string, ScanProblem>>();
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
  // It may have been read before anybody wanted to know what is private in it.
  let text = (await db.query<{ text: string }>("select text from scan_pages where blob_key = $1 and page = $2", [work.key, page]))[0]?.text;
  let began: number | null = null;
  if (text === undefined) {
    if (held?.key !== work.key) held = { key: work.key, bytes: await work.load() };
    const picture = await work.draw(held.bytes, page);
    // Empty pages take no time and would make the rest look quicker than it is.
    if (picture && picture !== "blank") began = Date.now();
    // A page that cannot be drawn or made out is kept as such, so it is not tried again each time.
    text = picture === "blank" ? "" : picture ? ((await work.read(picture)) ?? "[unreadable]") : "[unreadable]";
    // The file may have been deleted meanwhile.
    if (gone.has(work.key) || work.dropped) return;
    await db.query("insert into scan_pages (blob_key, page, text) values ($1, $2, $3) on conflict (blob_key, page) do nothing", [work.key, page, text]);
  }
  if (work.names) {
    const found = /\p{L}{2}|\d{2}/u.test(text.replace("[unreadable]", "")) ? await work.names(text) : [];
    if (!gone.has(work.key)) await db.query("update scan_pages set found = $3::jsonb where blob_key = $1 and page = $2", [work.key, page, JSON.stringify(found)]);
  }
  if (began) {
    took.push((Date.now() - began) / 1000);
    if (took.length > 12) took.shift();
  }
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
        // Whoever stopped it, and perhaps began anew, is not told of trouble with the page before that.
        if (works.get(work.key) === work) {
          const problem = err instanceof ScanStop ? err.problem : "away";
          problems.set(work.key, new Map([...(problems.get(work.key) ?? []), ...[...work.wanted].map((who) => [who, problem] as const)]));
          if (problems.size > 200) problems.delete(problems.keys().next().value!);
          works.delete(work.key);
        }
      }
      current = null;
      // To the back of the line, unless it was taken back or is finished.
      if (works.get(work.key) === work) {
        works.delete(work.key);
        if (work.pages.length) works.set(work.key, work);
      }
    }
  } finally {
    going = false;
    current = null;
    held = null;
    gone.clear();
  }
}

/**
 * Has these pages read, for this user. Asking again for a file that is being read changes nothing, only what is
 * private in it may be wanted now as well. False when this person has too many files in line already.
 */
export function startScan(key: string, pages: number[], userId: string, load: Work["load"], read: PageReader, more: { draw?: Work["draw"]; names?: NameFinder } = {}): boolean {
  if (!pages.length) return true;
  const work = works.get(key);
  if (!work?.wanted.has(userId) && [...works.values()].filter((w) => w.wanted.has(userId)).length >= MAX_IN_LINE) return false;
  problems.get(key)?.delete(userId);
  if (work) {
    work.wanted.add(userId);
    if (more.names && !work.names) {
      // Somebody with the anonymizer on was promised that no page leaves the network: from here on their reader does it.
      work.read = read;
      work.names = more.names;
      work.pages = [...new Set([...work.pages, ...pages])].sort((a, b) => a - b);
    }
  } else works.set(key, { key, pages: [...pages], load, read, draw: more.draw ?? drawPage, names: more.names, wanted: new Set([userId]) });
  void run();
  return true;
}

/**
 * This user no longer needs it. What was read is kept, and it goes on when someone else is waiting for it. With `now`
 * the page that is just being read is not kept either, so that the text stays as they see it.
 */
export function stopScan(key: string, userId: string, now = false): void {
  const work = works.get(key);
  if (!work?.wanted.delete(userId) || work.wanted.size) return;
  work.dropped = now;
  works.delete(key);
}

/** Why the reading of a file stopped by itself for this person, until they ask for it again. */
export const scanProblem = (key: string, userId: string): ScanProblem | undefined => problems.get(key)?.get(userId);

/** The pages of a stored file that were read. */
export async function scanTexts(key: string): Promise<Map<number, string>> {
  return (await scanPages(key)).read;
}
/** The same, with what was named as private on them: `named` has the pages where somebody asked for that. */
export async function scanPages(key: string): Promise<{ read: Map<number, string>; named: Map<number, Spotted[]> }> {
  const rows = await db.query<{ page: number; text: string; found: Spotted[] | null }>("select page, text, found from scan_pages where blob_key = $1 order by page", [key]);
  return { read: new Map(rows.map((r) => [Number(r.page), r.text])), named: new Map(rows.flatMap((r) => (r.found ? [[Number(r.page), r.found]] : []))) };
}

/** How far a file is, of whose pages these are pictures, as this person is told it. */
export function scanProgress(key: string, pages: number[], read: ReadonlyMap<number, unknown>, userId: string): ScanProgress {
  const done = pages.filter((p) => read.has(p)).length;
  if (done >= pages.length) return { total: pages.length, done, state: "done" };
  const work = works.get(key);
  const problem = scanProblem(key, userId);
  if (!work) return { total: pages.length, done, state: "idle", ...(problem ? { problem } : {}) };
  // Files take turns, so each of the others adds at most as many pages as this one still has.
  const mine = pages.length - done;
  const ahead = [...works.values()].reduce((n, w) => n + (w === work ? mine : Math.min(mine, w.pages.length)), 0);
  return { total: pages.length, done, state: current === key ? "reading" : "waiting", left: Math.round(ahead * perPage()) };
}

/** A PDF with the pages that were read from pictures in their places. */
export async function withStoredScans(key: string, pdf: PdfText): Promise<{ pdf: PdfText; read: Map<number, string>; named: Map<number, Spotted[]> }> {
  const { read, named } = await scanPages(key);
  return { pdf: read.size ? withScans(pdf, read) : pdf, read, named };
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
  await db.query("insert into scan_pages (blob_key, page, text, found) select $2, page, text, found from scan_pages where blob_key = $1 on conflict do nothing", [from, to]);
}
