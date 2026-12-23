import type { Turn } from "@/components/editor/contextFit";

/*
 * My Search's recent searches, kept in this browser only: never sent to the server, and cleared when the person
 * signs out, so the next person on a shared computer does not see them.
 */

const KEY = "gleamsuite.search.recent";
const MAX = 12;
/** An answer kept for reopening; the conversation keeps no more of the latest answer than this either. */
const ANSWER_CHARS = 16_000;
/** How much of one long conversation is kept: its latest questions and answers up to this many characters. */
const SEARCH_CHARS = 150_000;

export interface RecentSearch {
  id: string;
  /** The first question, as the list shows it. */
  title: string;
  /** When it last changed, in milliseconds. */
  at: number;
  turns: Turn[];
}

export function readRecent(): RecentSearch[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? (list as RecentSearch[]).filter((r) => r && typeof r.id === "string" && Array.isArray(r.turns) && r.turns.length > 0) : [];
  } catch {
    return [];
  }
}

function write(list: RecentSearch[]): void {
  // A full store drops the oldest searches until the rest fit.
  for (let keep = list.length; keep >= 0; keep--) {
    try {
      if (keep) localStorage.setItem(KEY, JSON.stringify(list.slice(0, keep)));
      else localStorage.removeItem(KEY);
      return;
    } catch {
      // Over the browser's limit: try with one fewer.
    }
  }
}

/** The latest turns that fit, always with the last one. */
function newest(turns: Turn[]): Turn[] {
  let from = turns.length - 1;
  let chars = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    chars += JSON.stringify(turns[i]).length;
    if (chars > SEARCH_CHARS && i < turns.length - 1) break;
    from = i;
  }
  return turns.slice(Math.max(0, from));
}

/** Saves a search as it stands now, newest first. */
export function saveRecent(entry: RecentSearch): RecentSearch[] {
  const kept: RecentSearch = {
    ...entry,
    title: entry.title.replace(/\s+/g, " ").trim().slice(0, 160),
    turns: newest(entry.turns.map((t) => ({ ...t, ask: t.ask.slice(0, 3000), said: t.said.slice(0, ANSWER_CHARS) }))),
  };
  const list = [kept, ...readRecent().filter((r) => r.id !== entry.id)].slice(0, MAX);
  write(list);
  return list;
}

export function removeRecent(id: string): RecentSearch[] {
  const list = readRecent().filter((r) => r.id !== id);
  write(list);
  return list;
}

export function clearRecent(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Storage is off in this browser: there is nothing to clear.
  }
}

/** "just now", "12 min ago", "3 h ago", "yesterday", or the date. */
export function ago(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  if (min < 48 * 60) return "yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
