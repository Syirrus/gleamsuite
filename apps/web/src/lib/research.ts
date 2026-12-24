import type { Verdict } from "@/components/editor/FactCheck";
import { fileHref, newFileNames, researchTitle, splitRequest, type FactSource, type FileResearch, type Research, type ResearchInfo, type ResearchSource, type SavedPick, type SavedTurn } from "@gleamsuite/core";
import { ApiError, api } from "./api";

/*
 * Research as the browser handles it. A Keeper belongs to one open tab: it saves each question and answer as they
 * come, in order, and tries again when the connection was away. It is no part of the page, so closing a tab in the
 * middle of a save loses nothing.
 */

/** Sent on the window when research was added, renamed, deleted or restored, so open lists reload. */
export const RESEARCH_CHANGED = "gs:research-changed";
const changed = (renamed?: { id: string; title: string }) => window.dispatchEvent(new CustomEvent(RESEARCH_CHANGED, { detail: renamed }));

const TABS_KEY = "gleamsuite.search.tabs";
const RETRY_MS = 5_000;

/** A turn with the key it is saved under. */
export type KeyedTurn = SavedTurn & { key?: string };

/** Works without https too, where the browser's own maker of ids is switched off. */
export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

export const fetchResearch = (id: string) => api<Research>(`/research/${id}`);
export const listResearch = (trash = false) => api<{ on: boolean; research: ResearchInfo[] }>(`/research${trash ? "?trash=1" : ""}`);
export async function renameResearch(id: string, title: string): Promise<void> {
  await api(`/research/${id}`, { method: "PATCH", body: { title } });
  // Open tabs with it take the name over.
  changed({ id, title });
}
export async function trashResearch(id: string, trashed: boolean): Promise<void> {
  await api(`/research/${id}`, { method: "PATCH", body: { trashed } });
  changed();
}
/** A quick question becomes research: listed, and kept for good. */
export async function keepAsResearch(id: string): Promise<void> {
  await api(`/research/${id}`, { method: "PATCH", body: { quick: false } });
  changed();
}
export async function deleteResearch(id: string): Promise<void> {
  await api(`/research/${id}`, { method: "DELETE" });
  changed();
}
export async function deleteSource(id: string, source: string): Promise<void> {
  await api(`/research/${id}/sources/${source}`, { method: "DELETE" });
  changed();
}

/** The research that goes with a file. None when it cannot be known, such as for a visitor without an account. */
export const fileResearch = (fileId: string): Promise<FileResearch[]> => api<{ research: FileResearch[] }>(`/files/${fileId}/research`).then((r) => r.research, () => []);
/** Ties a file to the research it is made from; `written` once something of it is in the file. */
export async function linkResearch(ids: string[], fileId: string, written = false): Promise<void> {
  await Promise.all(ids.map((id) => api(`/research/${id}/made`, { body: { fileId, written } }).catch(() => {})));
  if (ids.length && written) changed();
}
/** Goes on from one question in a subject of its own, as a copy; `move` takes it out of the old one. */
export async function branchResearch(id: string, body: { key: string; sources?: "own" | "all"; move?: boolean }): Promise<{ id: string; title: string }> {
  const made = await api<{ id: string; title: string }>(`/research/${id}/branch`, { body });
  changed();
  return made;
}
/** Keeps a checked answer in My Drive, tied to its research. Gives back where it opens. */
export async function saveChecked(id: string, name: string, markdown: string): Promise<string> {
  const { docStateFromMarkdown } = await import("@/components/docs/newDocState");
  const { file } = await api<{ file: { id: string; kind: "doc" } }>("/files", { body: { name, kind: "doc", state: docStateFromMarkdown(markdown) } });
  await linkResearch([id], file.id, true);
  window.dispatchEvent(new Event("gs:quota"));
  window.dispatchEvent(new Event("gs:drive-changed"));
  return fileHref(file);
}

/** A verdict was given somewhere: a conversation with that research open takes it over. */
export const RESEARCH_CHECKED = "gs:research-checked";
export interface Checked {
  id: string;
  text: string;
  verdict: Verdict | null;
}
export async function saveVerdict(id: string, text: string, verdict: Verdict | null): Promise<void> {
  window.dispatchEvent(new CustomEvent<Checked>(RESEARCH_CHECKED, { detail: { id, text, verdict } }));
  await api(`/research/${id}/checks`, { method: "PUT", body: { text: text.slice(0, 4_000), ...(typeof verdict === "object" && verdict ? { verdict: "corrected", ...verdict } : { verdict }) } });
}
export const markSentence = (id: string, text: string, verdict: Verdict | null): void => void saveVerdict(id, text, verdict).catch(() => {});

export interface FindPassages {
  /** The conversation's own research, and research that was brought in. */
  own?: string;
  with?: string[];
  ask: string;
  chars: number;
  before?: string[];
  answer?: string;
  whole?: boolean;
  looking?: boolean;
  source?: string;
  skip?: string[];
}
/** What was kept that fits a question. Null when it cannot be reached: the request goes on without it. */
export async function findPassages(body: FindPassages, signal?: AbortSignal): Promise<SavedPick | null> {
  const cut = (s: string) => s.slice(0, 60_000);
  return api<SavedPick>("/research/passages", { body: { ...body, ask: cut(body.ask), before: body.before?.map(cut), ...(body.answer ? { answer: cut(body.answer) } : {}) }, signal }).catch((err: unknown) => {
    if (signal?.aborted) throw err;
    return null;
  });
}

/** Where the PDF or picture kept with research opens. */
export const copyHref = (id: string, source: Pick<ResearchSource, "id">) => `/api/research/${id}/sources/${source.id}/file`;

/** Everything an answer can be checked against: the full texts kept, and the short descriptions of what was not opened. */
export async function researchSources(research: Pick<Research, "info" | "sources" | "turns" | "made">): Promise<FactSource[]> {
  const id = research.info.id;
  // A report written from these answers proves nothing about them, though the assistant may have read it again since.
  const made = new Set(research.made.map((m) => m.id));
  const kept = research.sources.filter((s) => s.kind !== "picture" && !s.deleted && s.chars > 0);
  const texts = new Map<string, string>();
  // The texts of a long subject add up, so they come a few at a time.
  for (let i = 0; i < kept.length; i += 12) {
    const got = await api<{ texts: { id: string; text: string }[] }>(`/research/${id}/texts?ids=${kept.slice(i, i + 12).map((s) => s.id).join(",")}`);
    for (const t of got.texts) texts.set(t.id, t.text);
  }
  const out: FactSource[] = kept.flatMap((s) => {
    const text = texts.get(s.id);
    return text ? [{ title: s.title, text, ...(s.url ? { url: s.url } : {}), ...(s.fileId ? { fileId: s.fileId, ...(made.has(s.fileId) ? { own: true } : {}) } : {}), ...(s.date ? { date: s.date } : {}), ...(s.file ? { copy: copyHref(id, s) } : {}) }] : [];
  });
  for (const r of research.turns.flatMap((t) => t.turn.seen ?? [])) {
    if (r.snippet && !out.some((s) => s.url === r.url)) out.push({ title: r.title, url: r.url, text: r.snippet, partial: true, ...(r.date ? { date: r.date } : {}) });
  }
  // What the person asked is theirs, and what the searches found besides, such as videos and places, may be linked to.
  const links = JSON.stringify(research.turns.map(({ turn: { said: _said, ...rest } }) => rest)).match(/https?:\/\/[^\s"\\<>]+/g) ?? [];
  // So are the names of the files it proposed, which an answer likes to quote.
  const own = [...research.turns.flatMap((t) => [splitRequest(t.turn.ask).request, ...newFileNames(t.turn.proposed)]), ...new Set(links)].join("\n\n");
  return out.length && own ? [...out, { title: "What was asked", text: own, own: true }] : out;
}

export class Keeper {
  id: string | null;
  title: string | null;
  /** Why the latest answer is not saved, in words for the person. */
  problem: string | null = null;
  /** Nothing more is saved here: switched off for the workspace, or deleted elsewhere. */
  private off = false;
  private making: Promise<string | null> | null = null;
  /** What each saved turn last looked like, for the parts that may still change. */
  private readonly sent = new Map<string, string>();
  /** Files of the person's own read since the last answer, and those that belong to a turn. */
  private reading = new Set<string>();
  private readonly files = new Map<string, string[]>();
  private latest: KeyedTurn[] = [];
  private work: Promise<void> | null = null;
  private again: ReturnType<typeof setTimeout> | null = null;

  /** `fileId` is for the assistant of a file: what it looks up is kept with that file, whichever conversation asked. */
  constructor(start: Research | null, private readonly onChange: () => void, readonly fileId: string | null = null, private quick = false) {
    this.id = start?.info.id ?? null;
    this.title = start?.info.title ?? null;
    for (const t of start?.turns ?? []) this.sent.set(t.key, this.mark(t.turn));
  }

  private mark = (t: SavedTurn) => JSON.stringify([t.outcome, t.offered ?? []]);

  /** Its research, made at the first question. Null when nothing is kept: the search goes on all the same. */
  ensure(ask: string): Promise<string | null> {
    if (this.id) return Promise.resolve(this.id);
    if (this.off) return Promise.resolve(null);
    if (!this.fileId) this.title ??= researchTitle(ask);
    this.onChange();
    this.making ??= api<{ id: string; title: string }>("/research", { body: { ask: ask.slice(0, 2_000), ...(this.fileId ? { fileId: this.fileId } : this.quick ? { quick: true } : {}) } }).then(
      (r) => {
        this.id = r.id;
        this.title = r.title;
        this.onChange();
        return r.id;
      },
      (err: unknown) => {
        this.making = null;
        if (err instanceof ApiError && err.status === 403) this.off = true;
        return null;
      },
    );
    return this.making;
  }

  /** Whether this is a quick question or research. Nothing asked yet: it only decides what the first question makes. */
  async setQuick(quick: boolean): Promise<void> {
    const was = this.quick;
    this.quick = quick;
    if (quick || !was) return;
    // It may be on its way to the server as a quick one this very moment.
    const id = this.id ?? (await this.making);
    if (!id) return;
    try {
      await keepAsResearch(id);
    } catch (err) {
      this.quick = true;
      throw err;
    }
  }

  /** The assistant read these files of the person's own for the answer it is working on. */
  read(ids: string[]): void {
    for (const id of ids) this.reading.add(id);
  }
  /** An answer is done: what was read until now was read for it. */
  settle(key: string): void {
    if (this.reading.size) this.files.set(key, [...this.reading].slice(0, 24));
    this.reading = new Set();
  }

  /** Waits for what is being saved. False when something of the conversation could not be. */
  async saved(): Promise<boolean> {
    while (this.work) await this.work;
    return !!this.id && !this.waiting().length;
  }

  /** Saves whatever of the conversation is not saved yet. */
  sync(turns: KeyedTurn[]): void {
    this.latest = turns;
    if (this.off || this.work) return;
    if (this.again) clearTimeout(this.again);
    this.again = null;
    this.work = this.send().finally(() => {
      this.work = null;
      // Something was added or changed while the last was on its way.
      if (!this.again && this.waiting().length) this.sync(this.latest);
    });
  }
  private waiting = () => (this.off ? [] : this.latest.filter((t) => t.key && this.sent.get(t.key) !== this.mark(t)));

  private async send(): Promise<void> {
    const first = this.waiting()[0];
    if (!first) return;
    const id = await this.ensure(this.latest[0]!.ask);
    if (!id) {
      if (!this.off) this.later();
      return;
    }
    for (const turn of this.waiting()) {
      const key = turn.key!;
      const { key: _key, ...rest } = turn;
      try {
        await api(`/research/${id}/turns/${key}`, { method: "PUT", body: { turn: rest, ...(this.files.has(key) ? { files: this.files.get(key) } : {}) } });
        this.say(null);
        if (!this.sent.has(key)) {
          window.dispatchEvent(new Event("gs:quota"));
          changed();
        }
      } catch (err) {
        if (!(err instanceof ApiError) || err.status >= 500 || err.status === 429) return this.later();
        if (err.status === 404) {
          this.off = true;
          return this.say("This research was deleted, so new answers are not saved.");
        }
        // The server will not take this one however often it is sent. The next may well go through.
        this.say(err.message);
      }
      this.sent.set(key, this.mark(turn));
    }
  }
  private later(): void {
    this.say("Not saved yet. It is tried again until the connection is back.");
    this.again = setTimeout(() => {
      this.again = null;
      this.sync(this.latest);
    }, RETRY_MS);
  }
  private say(problem: string | null): void {
    if (problem === this.problem) return;
    this.problem = problem;
    this.onChange();
  }

  /** Remembers what the person said about a sentence. */
  check(text: string, verdict: Verdict | null): void {
    if (this.id) markSentence(this.id, text, verdict);
  }

  /** Goes on with research there already is. */
  adopt(research: { id: string; title: string }): void {
    if (this.id) return;
    this.id = research.id;
    this.title = research.title;
    this.onChange();
  }

  readonly sources = async (): Promise<FactSource[]> => (this.id ? researchSources(await fetchResearch(this.id)) : []);
}

/** The tabs open in this browser: only which research, never what is in it. */
export interface OpenTabs {
  open: { id: string; title: string; quick?: boolean }[];
  active: string | null;
}
export function readTabs(): OpenTabs {
  try {
    const v = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null") as OpenTabs | null;
    if (!v || !Array.isArray(v.open)) return { open: [], active: null };
    return { open: v.open.filter((t) => t && typeof t.id === "string" && typeof t.title === "string"), active: typeof v.active === "string" ? v.active : null };
  } catch {
    return { open: [], active: null };
  }
}
export function writeTabs(tabs: OpenTabs): void {
  try {
    if (tabs.open.length) localStorage.setItem(TABS_KEY, JSON.stringify(tabs));
    else localStorage.removeItem(TABS_KEY);
  } catch {
    // Not kept: the tabs are gone after a reload, and still in Research.
  }
}
export const clearTabs = () => writeTabs({ open: [], active: null });
