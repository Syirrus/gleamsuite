import { ADD_DRAWING_TOOL, type AddonAsk, type AddonChoice, type AIHeldReason, type AIJobStatus, type FileKind, type SearchDepth } from "../index";
import type { TableRange } from "../slide-table";
import type { DriveTree, Handoff } from "./drive";
import type { Verdict } from "./evidence";
import type { AskedFile, Brought, HeldChoice, HeldQuery, RunView } from "./host";
import type { Patch } from "./patch";
import type { QueuedMessage } from "./queue";
import type { Carried, Turn } from "./turns";

/*
 * Runs that the server carries out, as whoever watches them sees them. A run belongs to the server: phones and
 * browsers start it, follow it and answer it, and may leave and come back at any time.
 */

/** The files whose own assistant the server can be. */
export const SERVER_KINDS: readonly FileKind[] = ["doc", "slides", "sheet"];

/** The file a request is about, and where the person is in it. */
export interface RunFile {
  id: string;
  here?: FilePlace;
}
/** What the person has in front of them. What it means depends on the kind of file. */
export interface FilePlace {
  /** The slide or the sheet they are on, by its id. */
  at?: string | null;
  /** The marked elements of the slide, the marked cells ("B2:C9"), or where the marked text begins and ends. */
  selection?: string[];
  /** The marked cells of the table on the slide. */
  range?: TableRange | null;
}

/** A file whose own assistant was given work by a request, as a run of its own. */
export interface FileRun {
  run: string;
  job: string;
  file: { id: string; kind: FileKind; name: string };
}

/** A request for the server to work on. */
export interface RunRequest {
  /** Made by the client: sent again after a dropped connection, the request is still asked once. */
  key: string;
  /** The Drive folder it is about; null for the top of My Drive. */
  folderId: string | null;
  /** The file it is about, when it is asked in one: then it is for that file's assistant, not Drive's. */
  file?: RunFile;
  /** Pictures of what the person has in front of them, for a model that can see. They are not written down. */
  pictures?: string[];
  /** The request that handed this work to the file, and the conversation that was asked in. */
  from?: { run: string; research: string | null };
  /** What the task list calls it. */
  title: string;
  page: boolean;
  quick: boolean;
  /**
   * Asked in the phone app: kept as a chat, or with `page` as research. What was said before is known to the server, so
   * `turns` may stay empty.
   */
  chat?: boolean;
  /** Asked in a chat of an addon, such as Sys:Admin, with the server that was chosen. */
  addon?: AddonChoice;
  instruction: string;
  /** The version of a program it is about, when that is not the latest: see code.ts. */
  on?: string;
  answering: string | null;
  turns: Turn[];
  used: number;
  refs: string[];
  alsoScans: string[];
  web: boolean;
  webChoice: boolean;
  discover: boolean;
  depth: SearchDepth;
  verdicts: [string, Verdict][];
  allowed: string[];
  /** Files that an AI service outside their network may look into, though they are not attached. */
  opens?: string[];
  handed: "apply" | "review" | null;
  /** What came along with the words of a request that was handed over. */
  carried?: Carried;
  /** The person's setting to apply changes without asking; what must wait for them waits all the same. */
  autoApply: boolean;
  /** The research it belongs to, and whether the conversation is kept at all. */
  research: string | null;
  keep: boolean;
  brought: Brought[];
  person: { language: string; zone: string; miles: boolean };
  /** The task this carries on: the one whose question it answers. */
  continue?: string;
  /** The run before this one in the conversation: changes it proposed and nobody decided on go away. */
  previous?: string;
  /** Messages that wait their turn after this one. */
  queue?: QueuedMessage[];
}

/** Something for the screen of whoever is watching right now. */
export type RunEffect = { do: "open"; item: { id: string; name: string; kind: string } } | { do: "wallpaper" };

/** Everything there is to see of a run. */
export interface RunState extends RunView {
  id: string;
  /** The task it is listed as. */
  job: string;
  status: AIJobStatus;
  /** How long it has taken, as of when this was sent. */
  seconds: number;
  /** The run that took up the next message in the queue, or the answer to this one's question. */
  next: string | null;
  title: string;
  asked: { text: string; answering: string | null };
  /** The conversation it was asked in, without this exchange. */
  turns: Turn[];
  /** The finished exchange. */
  turn: Turn | null;
  ended: "done" | "stopped" | "failed" | null;
  /** Why the changes wait although the person set them to be applied by themselves. */
  waits: AIHeldReason | null;
  /**
   * The file it works on. `basis` marks how the file was when the run began, which is what its changes count by: an
   * editor can show them in its own copy while that is still the same.
   */
  file?: { id: string; kind: FileKind; name: string; basis: string };
  from?: RunRequest["from"];
  /** The folder as it was when the run began: the numbers in its changes count by this. */
  tree: DriveTree | null;
  folderId: string | null;
  refs: string[];
  /** Attached files whose details the person allowed in searches. */
  allowed: string[];
  /** Files that they let an AI service outside their network look into. */
  opens: string[];
  page: boolean;
  quick: boolean;
  chat?: boolean;
  addon?: AddonChoice;
  research: { id: string; title: string } | null;
  /** Why the answer is not kept, in words for the person. */
  problem: string | null;
  brought: Brought[];
  /** It waits for the person: may it search with these details, or where are they. */
  held: HeldQuery | null;
  /** The same for files that it wants to look into. */
  opening: AskedFile[] | null;
  /** Commands of an addon that wait for a yes. */
  asks: AddonAsk[] | null;
  /** The command that runs at this moment. What it writes is asked for apart, and is no part of the run. */
  running?: { ask: string; on: string; server: string; command: string } | null;
  where: { what: string; exact: boolean; problem?: string } | null;
  effects: RunEffect[];
  /** What was done with the proposed changes. */
  settled: { kind: "applied" | "discarded"; items: string[]; file: { id: string; kind: FileKind; name: string; translate?: true } | null; handoffs: Handoff[]; runs?: FileRun[] } | null;
}

/** What is sent to a watcher: all of it at first or after too long away, then only what changed. */
export type RunEvent = { n: number; state: RunState } | { n: number; patch: Patch } | { n: number; end: true };

/** What the person says to a run on the way. */
export type RunWord =
  /** A message to take in at the next step, with the files attached by now. */
  | { say: "message"; id: string; text: string; now: boolean; refs?: string[]; brought?: Brought[] }
  /** Takes a message out of the queue again. */
  | { say: "unqueue"; id: string }
  /** Go on with what was read of the scans so far. */
  | { say: "enough" }
  | { say: "search"; choice: HeldChoice }
  /** Whether it may look into the files it asked about; an answer to another question than the one it waits for does not count. */
  | { say: "open"; files: string[]; yes: boolean }
  /** Whether these commands may run. A password never comes this way: it goes to the addon alone. */
  /** `sure` is set by the server alone: the person showed on this device, a moment ago, that it is them. */
  | { say: "run"; ids: string[]; yes: boolean; sure?: boolean }
  /** Where the person is: a point from their browser, a town, or neither. */
  | { say: "where"; point?: { lat: number; lon: number }; town?: string };

/** The question before an AI service outside the person's network looks into files that they did not attach, and what a yes means. */
export const openQuestion = (files: AskedFile[]): string => (files.length === 1 ? `May the AI open “${files[0]!.name}”?` : `May the AI open these ${files.length} files?`);
export const openMeans = (files: AskedFile[]): string =>
  files.length === 1
    ? "You did not attach it, and the AI in use is outside your network. If you allow it, what is in the file can go there, for this conversation."
    : "You did not attach them, and the AI in use is outside your network. If you allow it, what is in these files can go there, for this conversation.";

/** What a run is doing at this moment, in a few words. */
export function phaseOf(v: Pick<RunView, "scanning" | "waiting" | "searching" | "looking" | "live" | "output"> & Pick<RunState, "running">, asks: boolean): string {
  if (v.scanning) return `Reading the scan, page ${Math.min(v.scanning.done + 1, v.scanning.total)} of ${v.scanning.total}`;
  if (v.waiting) return "Waiting for room";
  if (asks) return "Waiting for your answer";
  if (v.running) return "Running a command";
  if (v.looking) return "Looking at your server";
  if (v.searching) return v.searching.map ? "Looking on the map" : v.searching.deep ? "Searching and reading the top pages" : "Searching the web";
  if (v.live?.edit) return v.live.edit.name === ADD_DRAWING_TOOL ? "Drawing" : "Writing changes";
  if (v.output && !v.live?.thinking) return "Writing the reply";
  return v.live?.thinking ? "Thinking" : "Waiting for the model";
}

/** Markup taken off a line so it reads as plain words in the one-line preview. */
// Underscores inside a word, as in a tool name, are kept; those used for emphasis go.
const plainLine = (line: string) => line.replace(/[*`#>]+|(?<!\w)_+|_+(?!\w)/g, "").replace(/\s+/g, " ").trim();

/**
 * The line that sums up where the reasoning is: the latest heading the model wrote, such as "**Reading the file**",
 * or else the latest finished sentence. It changes only when a thought is complete, so it does not flicker.
 */
export function headline(text: string): string {
  const headings = [...text.matchAll(/^\s*(?:#{1,6}\s+(.+)|\*\*(.+?)\*\*:?)\s*$/gm)];
  const heading = headings.at(-1);
  if (heading && heading.index >= text.length - 1500) return plainLine(heading[1] ?? heading[2] ?? "");
  const tail = text.slice(-800);
  const sentences = tail.match(/[^.!?\n]+[.!?]+(?=\s|$)/g);
  const last = sentences?.at(-1) ?? tail.trimEnd().split("\n").pop() ?? "";
  return plainLine(last);
}

export const EMPTY_VIEW: RunView = {
  output: "", activity: [], notices: [], question: null, nextSteps: [], staged: [], cannot: [], live: null, used: 0, liveUsed: null, compacted: null, rate: null, waiting: false,
  searching: null, scanning: null, looking: false, searched: false, found: [], evidence: [], media: [], map: null, still: false, fromScan: false, answeredFrom: [], aboutFile: null,
  workedFrom: null, shownLinks: "", queue: [], added: [], hid: [],
};
