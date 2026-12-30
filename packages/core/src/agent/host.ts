import type {
  AddonAnswer, AddonAsk, AddonChoice, AddonCount, AddonDoubt, AddonLook, AddonRan, AddonSkill, AIAgentMessage, AIHeldReason, AIModule, AIPublicConfig, AIReferenceInfo, AITaskInput, AIToolCall, DocsFound, DocSource, FactSource, HeldFile, LabelledWord, LooseWord, MapAsk, MapView, SearchDepth, SkillDraft, SkillRef, WebMedia, WebResult,
} from "../index";
import type { Logged } from "./changes";
import type { Verdict } from "./evidence";
import type { AddedMessage, QueuedMessage } from "./queue";
import type { AgentStep, StepWatch } from "./step";
import type { Carried, Turn } from "./turns";

/*
 * What the assistant's loop works with. The loop knows neither the page nor the server: it reads its request from a
 * `RunInput`, works on a file or Drive through `AgentTools`, and does everything else through an `AgentHost`. In the
 * browser the host draws what it is told; on the server it saves it and passes it on to whoever is watching.
 */

/** How the assistant's tool calls are carried out for one kind of file. Edits are only applied after the user approves them. */
export interface AgentTools {
  /** Document context sent with every step. */
  getInput: () => Pick<AITaskInput, "context" | "meta">;
  /**
   * Runs a read-only tool and returns its result for the model; `request` is what the user asked, and `untilRead` has
   * the scanned pages of files read and waits for it. May throw with a message for the model.
   */
  read: (call: AIToolCall, request?: string, untilRead?: (files: string[]) => Promise<void>) => string | Promise<string>;
  /**
   * For Drive: from here on the model hears of nothing but the items with these ids, what is in the folders among them,
   * and the files it made itself in this conversation; null for all of them. Comes back with the lines of the list
   * that are new since the last time.
   */
  only?: (ids: Iterable<string> | null, turns: readonly Pick<Turn, "proposed" | "outcome">[]) => string[];
  /**
   * For Drive: the files that a call would tell the model something of from inside, and the call without some of them,
   * or null when nothing is left of it.
   */
  looksInto?: (call: AIToolCall) => { files: AskedFile[]; without: (ids: ReadonlySet<string>) => AIToolCall | null };
  /**
   * Puts into a proposed change what only the app knows, such as the numbers of a chart, which never pass through the
   * model. `files` are the ones attached to the conversation: nothing is taken from any other. Throws with a message
   * for the model.
   */
  complete?: (call: AIToolCall, files: readonly AIReferenceInfo[]) => Promise<AIToolCall>;
  /** Files whose text the tools have read, by id. */
  opened?: () => string[];
  /** Something was read while the anonymizer was off, so it was never checked for private words. */
  open?: () => boolean;
  /** Files the tools were not given, because the anonymizer keeps them back. */
  held?: () => HeldFile[];
  /** Checks a proposed edit, which comes after the `earlier` ones, and describes it for the approval list. Throws when the arguments are wrong. */
  describe: (call: AIToolCall, earlier?: AIToolCall[]) => string;
  /** Applies approved edits in order, as one undo step. */
  apply: (calls: AIToolCall[], carried?: Carried) => void | Promise<void>;
  /** Changes are never applied without the user's review, whatever their own setting says. */
  alwaysReview?: boolean;
  /** These proposed changes are never applied without the user's review, whatever their own setting says. */
  mustReview?: (calls: AIToolCall[]) => boolean;
  /**
   * Checks a proposed step together with the steps before it, for rules that one step alone cannot break (such as
   * one plan making the same file twice). Throws with a message for the model; checked as each step is proposed.
   */
  validate?: (calls: AIToolCall[]) => void;
  /** Something the model needs to know about the step just recorded, the last of these, such as a new slide's number. */
  recorded?: (calls: AIToolCall[]) => string;
  /** Which earlier step the last of these takes the place of, such as a slide that was still without text; -1 for none. */
  replaces?: (calls: AIToolCall[]) => number;
  /**
   * What the proposed edits leave unfinished, told by rule and not by the model: `model` is what it is told once
   * before it may finish, `user` what the person reads if it is still so in the end, `did` the step in the activity.
   */
  gaps?: (calls: AIToolCall[]) => { model: string; user: string; did: string } | null;
  /**
   * The file as it would be with the proposed edits applied, without changing it.
   * `text` is for the model (the read_result tool), `image` for vision models.
   */
  preview?: (calls: AIToolCall[]) => { text: string; image?: () => Promise<string | null> };
  /**
   * A check of the proposed edits for the model to read once before it finishes, when no picture is used to check:
   * for a spreadsheet, what its new formulas would show.
   */
  check?: (calls: AIToolCall[]) => Promise<string | null>;
  /**
   * A mark of the file as the assistant last read it, for editors whose steps count slides or paragraphs. It is kept
   * with changes that wait: the page may be loaded anew, or the file opened, before they are applied.
   */
  basis?: () => string;
  /** Goes by the file as it is now. False, and nothing changes, when it is no longer the one with this mark. */
  resume?: (basis: string) => boolean;
  /** Pictures of what the user is looking at, for models that accept images. Data URLs. */
  getImages?: () => Promise<string[]>;
  /**
   * Waits until the agent can be used. A task that moves to a background copy of the file, because its editor
   * closed, waits here for that copy to open; the assistant calls it before it reads or changes anything.
   */
  ready?: () => Promise<void>;
  /** All of the file's text, where the outline shortens it. */
  wholeText?: () => string;
  /** What the assistant works on and where the person is in it, for the log of what was changed. */
  changes?: () => Logged;
}

/** One thing the assistant did on the way: a step, a note about what was sent, or a step it got wrong and redid. */
export interface StepLine {
  kind: "step" | "note" | "retry";
  text: string;
  detail?: string;
  /** The commands that ran, word for word. */
  code?: string[];
}

/** Something to read after the reply: a warning, or why the request failed. */
export interface Notice {
  kind: "warn" | "error";
  text: string;
  /** Files the anonymizer kept back, for the person to look through. */
  look?: HeldFile[];
}

export interface Proposed {
  call: AIToolCall;
  summary: string;
}

/** What the last request was given of a conversation too long to go along whole. */
export interface Given {
  /** The newest exchanges, in full. */
  whole: number;
  older: number;
  /** Numbers of older questions whose answers came back, in part, because they fit. */
  recalled: number[];
  /** The older part as the model read it. */
  text: string;
  /** Changes it was told of. */
  changes: number;
}

/** Research that goes along with the requests of a conversation. */
export interface Brought {
  id: string;
  title: string;
  sources: number;
  /** Nothing was asked with it yet, so a request that names no subject is about all of it. */
  fresh: boolean;
}

export type HeldChoice = "with" | "without" | "skip";
/** A search held back because it would send details from an attached file; it goes out only if the user says so. */
export interface HeldQuery {
  name: string;
  query: string;
  pieces: string[];
}

/** A file that the assistant wants to look into, though the person did not attach it. `where`: the folder it is in. */
export interface AskedFile {
  id: string;
  name: string;
  kind: string;
  where?: string;
}

/** Everything a run shows while it works. */
export interface RunView {
  output: string;
  /** What the assistant did on the way, shown as a timeline. */
  activity: StepLine[];
  notices: Notice[];
  question: { text: string; options: string[] } | null;
  /** What it offered to do next. */
  nextSteps: string[];
  /** Changes it proposed, waiting for approval. */
  staged: Proposed[];
  /** Parts of the request the model said it cannot do. */
  cannot: string[];
  /** What the model is doing right now, so a long step never looks frozen. */
  live: { step: number; thinking: string; edit: { name: string; text: string } | null } | null;
  /** Tokens the conversation filled as of the last model turn, and while a step streams. */
  used: number;
  liveUsed: number | null;
  /**
   * What the model reads again was just made shorter, and it is reading that now: how many tokens it would have been.
   * `n` tells one time from another.
   */
  compacted: { n: number; from: number } | null;
  rate: number | null;
  /** Waiting for room in the server's context pool. */
  waiting: boolean;
  /** A search on its way; `deep` when it also reads the top pages. */
  searching: { deep: boolean; map?: boolean } | null;
  /** Looking at a server, or whatever else an addon looks at. */
  looking: boolean;
  /** Waiting for scans to be read. */
  scanning: { total: number; done: number; left?: number } | null;
  searched: boolean;
  /** What it found on the web, or in the sources kept. */
  found: WebResult[];
  /** The texts read in this conversation, for checking answers against them. */
  evidence: FactSource[];
  media: WebMedia[];
  map: MapView | null;
  /** Something above the answer is to stay in view while the answer is written below it. */
  still: boolean;
  /** The request had text from a scan to go by. */
  fromScan: boolean;
  answeredFrom: string[];
  aboutFile: FactSource | null;
  workedFrom: Given | null;
  /** Every address the model was shown, one a line. */
  shownLinks: string;
  /** Messages waiting their turn, and those that went into the running work. */
  queue: QueuedMessage[];
  added: AddedMessage[];
  /** What the anonymizer hid in this request: the AI service got labels for it, and the real words were put back in the answer. */
  hid: LabelledWord[];
}

/** Changes one thing that is shown: to a value, or by a function of what is there now. */
export type Show = <K extends keyof RunView>(key: K, next: RunView[K] | ((now: RunView[K]) => RunView[K])) => void;

/** One request to the assistant, with all that was chosen for it. */
export interface RunInput {
  /** The version of a program it is about, when that is not the latest: see code.ts. */
  on?: string;
  module: AIModule;
  /** The file it works on; empty in Drive and on Re:Search. */
  fileId: string;
  /** Asked on Re:Search, where questions about the world are looked up. */
  page: boolean;
  /** A quick question there, which wants only its answer. */
  quick: boolean;
  /** Asked in a chat of the app. */
  chat?: boolean;
  instruction: string;
  /** The question of the assistant's that this answers. */
  answering: string | null;
  /** The conversation so far. */
  turns: Turn[];
  /** Tokens it filled as of the last model turn. */
  used: number;
  /** Files that are mostly text, whose scanned pages are wanted as well. */
  alsoScans: string[];
  /** The person lets it search the web, and whether that was theirs to choose. */
  web: boolean;
  webChoice: boolean;
  /** Also ask independent search engines. */
  discover: boolean;
  depth: SearchDepth;
  /** What the person said about sentences they checked. */
  verdicts: ReadonlyMap<string, Verdict>;
  /** Pictures of the file go along. */
  images: boolean;
  /** Attached files whose details the person allowed in searches; what they allow in this run is added. */
  allowed: Set<string>;
  /** Files that an AI service outside their network may look into, though they are not attached; what they allow in this run is added. */
  opens: Set<string>;
  /** The request was handed over rather than typed. */
  handed: "apply" | "review" | null;
  /** What came along with its words. */
  carried?: Carried;
}

/** What one run gathered for the conversation and the checks after it. */
export interface RunRecord {
  said: string;
  proposed: Proposed[];
  question?: string;
  /** The answers the assistant suggested with its question. */
  options?: string[];
  offered?: string[];
  /** Asks the model, once the reply is shown, what it could do next; set when the run ended with a plain reply. */
  askNext?: (signal: AbortSignal) => Promise<string[]>;
  /** It searched the web, so its changes wait for approval. */
  searched?: boolean;
  /** What an addon ran for it, and what it counted. */
  looks?: AddonLook[];
  ran?: AddonRan[];
  /** The skills it went by, and one that is offered to keep. */
  by?: SkillRef[];
  skill?: SkillRef;
  /** Asks the model, after everything else, whether how it was done is worth keeping. */
  askSkill?: (signal: AbortSignal) => Promise<SkillRef | null>;
  counts?: AddonCount[];
  doubt?: AddonDoubt;
  /** What it was given of the person's documentation, and pages that a command was written by. */
  docs?: DocSource[];
  /** What its searches found, so the answer keeps its sources. */
  found?: WebResult[];
  /** The saved sources it was given passages from, by id; set (perhaps empty) when there are any. */
  kept?: string[];
  /** Research the person brought in, when something of it went along. */
  with?: { id: string; title: string }[];
  /** The earlier answers it was given something of, or read again, by their key. */
  back?: string[];
  /** Those passages were only a guess: they count when the answer names one of their pages. */
  guess?: boolean;
  /** It read files of the person's own, or looked something up in Drive. */
  read?: boolean;
  media?: WebMedia[];
  /** Its places on a map; only here with the person's own position, which is never saved. */
  map?: MapView;
  /** Something of the person's files went to a model while the anonymizer was off, or is in what went before. */
  open?: boolean;
  /** Words that the anonymizer covered without asking, and that came back in what the model wrote. */
  loose?: LooseWord[];
  /** The words that the AI service only got as labels. */
  hid?: LabelledWord[];
  /** Every step went through the anonymizer. */
  labelled?: boolean;
}

/** What a task saves: before each step, where to pick up from; once ended, how it ended. */
export interface JobSnapshot {
  v: 1;
  phase: "running" | "ended";
  instruction: string;
  answering: string | null;
  input: Pick<AITaskInput, "context" | "meta">;
  /** The mark of the file the proposed changes were made for (see `AgentTools.basis`). */
  basis?: string;
  refIds: string[];
  web: boolean;
  depth: SearchDepth;
  messages: AIAgentMessage[];
  proposed: Proposed[];
  said: string;
  round: number;
  limit: number;
  verified: boolean;
  searches: number;
  /** Tokens the conversation filled when this was saved. */
  context: number;
  activity: StepLine[];
  turns: Turn[];
  handed: "apply" | "review" | null;
  searched: boolean;
  found: WebResult[];
  docs?: DocSource[];
  question?: { text: string; options: string[] } | null;
  ended?: "done" | "stopped" | "failed" | null;
  held?: AIHeldReason | null;
  /** Messages waiting their turn, and those that went into this request. */
  queue?: QueuedMessage[];
  added?: AddedMessage[];
  /** The saved research it was asked in. */
  research?: { id: string; title: string } | null;
  /** Its request came with passages from saved sources: those used, by id. */
  kept?: string[];
  /** Research that was brought in. */
  brought?: Brought[];
  open?: boolean;
  loose?: LooseWord[];
  hid?: LabelledWord[];
  labelled?: boolean;
  carried?: Carried;
  /** Of Drive it was told only of what the person added, and the files that they did not let it open. */
  onlyAdded?: boolean;
  closed?: string[];
}

/** What was changed lately in the file or in Drive, as the app wrote it down. */
export interface Told {
  /** For the model, in front of the request; empty when there is nothing to tell. */
  text: string;
  /** Whether the request is about what was changed, and how many changes it was told of. */
  about: boolean;
  shown: number;
  /** It is about the person's own files for sure, so what was read on the web has no part in it. */
  own: boolean;
  /** What became of changes the assistant made at an earlier request, by what it said it would do. */
  fate: (ask: string, did: string[]) => "partly" | "undone" | null;
}

/** Calls GleamSuite's own API as the person asking, so what a run may read or change is what they may. */
export type CallApi = <T = unknown>(path: string, opts?: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> }) => Promise<T>;

/** Where the research at hand is kept, and what the person brought into the conversation. */
export interface RunKeeper {
  readonly id: string | null;
  readonly title: string | null;
  /** Set for the assistant of a file: what it looks up is kept with that file. */
  readonly fileId: string | null;
  ensure: (ask: string) => Promise<string | null>;
  read: (ids: string[]) => void;
}
export interface RunBrought {
  ready: { readonly current: Promise<void> };
  now: { readonly current: Brought[] };
  drop: (id: string) => void;
  used: (ids: string[]) => void;
  /** Research that a request speaks of in words, such as "use my facelift research". */
  byName: (request: string, page: boolean, answering: boolean) => Promise<{ found?: Brought; which?: string[] }>;
}

/** An addon that a run may use. The server adds its tools and rules to each step; here is what the run has to know. */
export interface RunAddon {
  choice: AddonChoice;
  /** The servers that were chosen and are there. With several, a call without a server is for each of them. */
  chosen: { id: string; name: string }[];
  /** The names of its tools, and what they and the rules take of the context. */
  tools: ReadonlySet<string>;
  tokens: number;
  /** What the model is told of the servers. */
  rules: string;
  call: (name: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<AddonAnswer>;
  /** Asks the person whether these commands may run. Null when nobody answers. */
  mayRun: (asks: AddonAsk[], signal: AbortSignal) => Promise<boolean | null>;
  /** Looks in the person's own documentation; not there when they have none. */
  docs?: (o: { ask: string; chars: number; before?: string[] }, signal?: AbortSignal) => Promise<DocsFound>;
  /** The skills the person kept that may be read now. */
  skills: AddonSkill[];
  /** Writes down a skill to be kept or not. */
  offerSkill?: (draft: SkillDraft) => Promise<SkillRef | null>;
  /** A skill was gone by, and its command worked or did not. */
  usedSkill?: (id: string, worked: boolean) => void;
  /** Runs one that they said yes to; `next` are those that follow, which must not run out of time meanwhile. Once it was sent off, it answers also when it is stopped: what is known of it then. */
  run: (name: string, ask: AddonAsk, signal: AbortSignal, next: readonly AddonAsk[]) => Promise<AddonAnswer>;
}

/** Everything a run needs from where it runs. */
export interface AgentHost {
  tools: AgentTools;
  api: CallApi;
  /** One turn of the model. */
  step: (body: StepBody, opts: StepWatch & { signal?: AbortSignal }) => Promise<AgentStep>;
  show: Show;
  /** What is shown right now. */
  now: <K extends "activity" | "queue" | "added" | "compacted">(key: K) => RunView[K];
  /** The AI settings as they are now. */
  status: () => Promise<AIPublicConfig | null>;
  /** The files attached right now: one attached later joins with a message sent into the running work. */
  attached: () => { ids: string[]; info: AIReferenceInfo[] };
  /** Files read for this request so far, also before a restart. */
  opened?: () => string[];
  /** Goes on with what was read of the scans so far. */
  enoughScans: { current: boolean };
  /** The mark of the file that the proposed changes count slides or paragraphs in. */
  madeFor: { current: string };
  keeper: RunKeeper | null | undefined;
  addon?: RunAddon;
  brought: RunBrought;
  /** The person's own language, time zone and whether they think in miles. */
  person: { language: string; zone: string; miles: boolean };
  tellChanges: (o: { ask: string; contextTokens?: number; page?: boolean }) => Promise<Told | null>;
  /** A picture from Drive, made ready to send. */
  picture: (fileId: string, side: number, most: number) => Promise<string>;
  /** Asks before a search that would carry details out of an attached file. */
  mayISearch: (held: HeldQuery, signal: AbortSignal) => Promise<HeldChoice>;
  /** Asks before an AI service outside their network looks into files that they did not attach. Null when nobody answers. */
  mayIOpen: (files: AskedFile[], signal: AbortSignal) => Promise<boolean | null>;
  /** Where the person is, for a map; null when they rather not say. */
  start: (ask: MapAsk, signal: AbortSignal) => Promise<NonNullable<MapView["from"]> | null>;
  /** Waits for room before the first step. Rejects (as an abort) when the run was stopped. */
  gate?: (info: { request: string; reserve: number; signal: AbortSignal; resume: boolean }) => Promise<void>;
  save: (snapshot: JobSnapshot) => void | Promise<void>;
}

/** What a step of the model is asked with. */
export interface StepBody {
  module: AIModule;
  fileId: string;
  context?: string;
  meta?: Record<string, string>;
  references?: string[];
  photos?: string[];
  web?: boolean;
  depth?: SearchDepth;
  saved?: boolean;
  earlier?: boolean;
  /** Of Drive the context has only what the person added, as the model is outside their network. */
  onlyAdded?: boolean;
  /** Programs are what this is about, so the rules for them go along. */
  code?: boolean;
  /** The addon this conversation belongs to. Only taken from a run on the server. */
  addon?: AddonChoice;
  /** The model the request began with, null for everybody's. */
  model?: string | null;
  messages: AIAgentMessage[];
  /** For the anonymizer: something in this was written or read while it was off, the words it covered without asking until now, and the files it has text of. */
  open?: boolean;
  loose?: LooseWord[];
  uses?: string[];
}
