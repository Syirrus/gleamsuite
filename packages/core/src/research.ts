import type { AddonRan } from "./addon-ran";
import type { SkillRef } from "./addon-skills";
import type { AddonChoice, AddonCount, AddonDoubt, ChatAddon, AddonLook } from "./addons";
import type { DocSource } from "./addon-docs";
import type { MapView } from "./places";
import type { WebMedia } from "./ai-tasks";
import type { LabelledWord, LooseWord } from "./anonymizer";
import { searchTerms } from "./pdf-text";
import { naming } from "./saved-sources";

/*
 * Research kept in Drive. Each subject is one conversation on Re:Search with the pages, PDFs and pictures it used.
 * What is in it can be opened, downloaded and deleted, but never changed: it is there to check answers against.
 */

export interface ResearchInfo {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  trashedAt: string | null;
  questions: number;
  /** Pages, PDFs and files, without pictures. */
  sources: number;
  bytes: number;
  /** A quick question: in no list, and gone after a week unless the person makes it research. */
  quick?: boolean;
  /** A chat: in the list of chats rather than among the research. */
  chat?: boolean;
  /** It is a chat of an addon, about this server. */
  addon?: AddonChoice;
}

/** One line of the list of chats. A search finds research too. */
export interface ChatInfo {
  id: string;
  title: string;
  chat: boolean;
  /** The addon it belongs to. */
  addon?: ChatAddon;
  updatedAt: string;
  /** Its request is worked on, or waits for the person. */
  state: "working" | "waiting" | null;
  /** The words around what was searched for. */
  found?: string;
}

/** How long a quick question and its answer are kept. */
export const QUICK_DAYS = 7;

/** A page or PDF from the web, a file of the person's own as it was then, or a picture shown with an answer. */
export type ResearchSourceKind = "page" | "pdf" | "file" | "picture";

export interface ResearchSource {
  id: string;
  kind: ResearchSourceKind;
  title: string;
  url?: string;
  /** For a file from Drive. */
  fileId?: string;
  /** The day it was published, when known, and when it was read. */
  date?: string;
  readAt: string;
  pages?: number;
  /** How much text is kept. */
  chars: number;
  bytes: number;
  /** The PDF or picture itself is kept too. */
  file: boolean;
  /** Why not all of it is kept. */
  note?: "storage" | "size";
  /** The person deleted it; the conversation stays and says so. */
  deleted?: boolean;
}

/** One question and its answer, as they were. */
export interface ResearchTurn {
  /** Made by the browser, so saving twice does not make two. */
  key: string;
  /** Its number in the conversation, from 1. */
  n: number;
  at: string;
  turn: SavedTurn;
}

export interface SavedTurn {
  /** What an addon ran for the answer, and what it counted. */
  looks?: AddonLook[];
  doubt?: AddonDoubt;
  /** The documentation it was given something of. */
  docs?: DocSource[];
  /** What ran on servers for it, the skills it went by, and the one that was offered after it. */
  ran?: AddonRan[];
  by?: SkillRef[];
  skill?: SkillRef;
  counts?: AddonCount[];
  ask: string;
  said: string;
  proposed: string[];
  outcome: "applied" | "discarded" | "pending" | "none";
  added?: string[];
  question?: string;
  offered?: string[];
  sources?: { title: string; url: string; discovered?: boolean }[];
  media?: WebMedia[];
  map?: MapView;
  /** The saved sources read for this answer, by id. */
  from?: string[];
  /** Search results that were not opened: only their short description was used. */
  seen?: { title: string; url: string; snippet: string; date?: string }[];
  /**
   * The model answered without anything to go by: `none` when nothing was kept yet, `nothing` when the sources kept
   * have nothing about it.
   */
  bare?: "none" | "nothing";
  /** Other research the person brought in for it. */
  with?: { id: string; title: string }[];
  /** The earlier answers it went back to, by the key of their exchange. */
  back?: string[];
  /** Written with the anonymizer off and something of the person's files at hand; not known of older ones. */
  open?: boolean;
  /** Words in it that the anonymizer covered without asking. */
  loose?: LooseWord[];
  /** Words that the AI service only got as labels while it wrote this: those that stand in it, or else one of them. */
  hid?: LabelledWord[];
  /** All of it went through the anonymizer, and `hid` has every word of it that was hidden. */
  labelled?: boolean;
}

/** Research that goes with a file: what the file was made from, and what its own assistant looked up for it. */
export interface FileResearch {
  id: string;
  title: string;
  sources: number;
  /** The file's own: kept from searches its assistant made. */
  own: boolean;
  /** Something from it went into the file. */
  written: boolean;
  checks: ResearchCheck[];
}

/** What the app says under an answer that has nothing behind it. */
export const BARE_ANSWER = {
  none: "Answered without sources. This is what the model knows by itself, and it may be wrong.",
  nothing: "Nothing in your sources about this. The answer is what the model knows by itself, and it may be wrong.",
} as const;

/** What the person decided about a sentence while checking the facts. */
export interface ResearchCheck {
  text: string;
  /** `corrected` is right in the person's own words, which are in `note`. */
  verdict: "checked" | "wrong" | "corrected";
  note?: string;
  source?: string;
  sent?: boolean;
  at: string;
}

export interface ResearchMade {
  id: string;
  name: string;
  kind: string;
  at: string;
  trashed: boolean;
}

export interface Research {
  info: ResearchInfo;
  turns: ResearchTurn[];
  sources: ResearchSource[];
  checks: ResearchCheck[];
  /** Files made from it. */
  made: ResearchMade[];
}

/** A day as it is written beside a source: 24 December 2026. */
export const researchDay = (at: string | Date): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** The most text of one source that is kept: a book of about 200 pages. */
export const SOURCE_CHARS = 600_000;
export const RESEARCH_TITLE = 160;

const POLITE = /^(?:please|can you|could you|would you|hey|hi|hello|ok|okay)[,\s]+/i;
const ASKING = /^(?:tell me|look up|search (?:the web )?(?:for|about)|search|find out|find|research|i(?:'d| would) like to know|i want to know|what(?:'s| is| are| was| were)|explain)\s+(?:about\s+)?(?:me\s+)?(?=\S+\s+\S)/i;

/** What to make from research, and what its assistant is asked when the person adds nothing. */
export const MAKE_FROM_RESEARCH = {
  doc: "Write a report from this research. Start with a short summary, then a section for each thing that was asked. Link every fact to the page it came from, and end with a list of the sources.",
  sheet: "Put the figures and facts from this research into a table, one per row, with what each is about, and the source and its address in columns of their own.",
  slides: "Make a short presentation of this research: a title slide, one slide for each main finding, and a last slide with the sources.",
} as const;

const SAID_RESEARCH = /\b(?:research\w*|my (?:search|searches|findings|notes)|(?:what|everything) (?:i|we) (?:found|learned|looked up|searched)|recherchen?|nachforschung\w*|recherches|investigaci[oó]n(?:es)?|ricerc(?:a|he)|onderzoek|pesquisas?)\b/iu;

/** "This research": the one already at hand. */
const AT_HAND = /\b(?:th(?:is|ese|at)|dies\w*|cette|ces|est[ae]|quest[ao]|deze|dit) (?:research|findings|notes|recherchen?|nachforschung\w*|recherches|investigaci[oó]n|ricerca|onderzoek|pesquisa)\b/iu;
export const meansAtHand = (request: string): boolean => AT_HAND.test(request);

/** Whether a request speaks of research that was done, in the languages people write to it in. */
export const speaksOfResearch = (request: string): boolean => SAID_RESEARCH.test(request);

/**
 * The research a request names in plain words, such as "make a deck from my facelift research". Only when it speaks
 * of research at all, or has the whole name in it; several come back when it could be any of them.
 */
export function researchNamed<T extends { title: string }>(request: string, list: T[]): T[] {
  const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const text = plain(request);
  // A name of one word could be there by chance.
  const whole = list.filter((r) => searchTerms(r.title).length > 1 && text.includes(plain(r.title)));
  if (whole.length) return whole.filter((r) => !whole.some((o) => o !== r && plain(o.title).length > plain(r.title).length && plain(o.title).includes(plain(r.title))));
  if (!speaksOfResearch(request)) return [];
  // "Main" or "each" in both says nothing about what it is about.
  const asked = new Set(naming(request));
  const scored = list
    .map((r) => {
      const terms = naming(r.title);
      const has = terms.filter((t) => asked.has(t));
      return { r, n: has.length, share: terms.length ? has.length / terms.length : 0 };
    })
    .filter((s) => s.n > 0);
  const most = Math.max(0, ...scored.map((s) => s.n));
  const best = scored.filter((s) => s.n === most);
  const share = Math.max(0, ...best.map((s) => s.share));
  return best.filter((s) => s.share >= share * 0.6).map((s) => s.r);
}

/** A subject's name from its first question: its first sentence on one line, without the words that only ask. */
export function researchTitle(ask: string): string {
  const all = ask.replace(/\s+/g, " ").trim();
  const first = /^.{12,}?[.?!](?=\s|$)/.exec(all)?.[0] ?? all;
  let line = first;
  for (let i = 0; i < 3 && POLITE.test(line); i++) line = line.replace(POLITE, "");
  line = line.replace(ASKING, "").replace(/[?.!,;:\s]+$/, "");
  const text = line || first || "Research";
  const cut = text.length > 80 ? `${text.slice(0, 80).replace(/\s+\S*$/, "")}…` : text;
  return cut.charAt(0).toUpperCase() + cut.slice(1);
}
