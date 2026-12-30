"use client";
import * as React from "react";
import { DEFAULT_SEARCH_DEPTH, MAX_ATTACHED, MAX_BROUGHT, researchTitle, splitRequest, type AddonChoice, type AIPublicConfig, type Research } from "@gleamsuite/core";
import { MAX_QUEUED, newMessage, verdictsOf, type Brought, type FileRun, type HeldChoice, type QueuedMessage, type RunEffect, type RunRequest, type RunState, type StepLine, type Turn, type Verdict } from "@gleamsuite/core/agent";
import { ApiError, errorMessage } from "@/lib/api";
import { chatsOnScreen } from "@/lib/jobs";
import { RESEARCH_CHANGED, fetchResearch, saveVerdict, type KeyedTurn } from "@/lib/research";
import { askServer, decideRun, followRun, openRunsOf, stopRun, tellRun } from "@/lib/serverRun";
import { keepWhereabouts, locate, pageLanguage, usesMiles, whereabouts, type Whereabouts } from "@/lib/whereabouts";

/*
 * A chat as the app holds it: what was said, and the request that is worked on. The work is the server's; this asks,
 * follows and answers. Chats that were open stay in memory for the visit, so going back to one shows it at once.
 * Nothing of them is ever written to the phone.
 */

/** A file that goes along with a request. `progress` while it is still on its way to the server. */
export interface Attached {
  id: string;
  name: string;
  mime?: string | null;
  kind?: string;
  /** Of research. */
  sources?: number;
  progress?: number;
}

export interface Sending {
  text: string;
  answering: string | null;
  /** Why it did not arrive. The words are kept, to be sent again. */
  problem: string | null;
}

export interface ChatView {
  id: string | null;
  title: string;
  /** Research has its sources listed and is asked in Research mode. */
  research: boolean;
  /** The addon it belongs to, and the server it is about. */
  addon: AddonChoice | null;
  load: "ready" | "loading" | "gone" | "trashed" | "failed";
  /** The exchanges before the one that is followed. */
  turns: KeyedTurn[];
  /** The newest request, at work or done. */
  run: RunState | null;
  sending: Sending | null;
  /** The follow-up messages not yet known to the server. */
  queue: QueuedMessage[];
  /** The person was asked where they are, and what they chose before did not do. */
  whereProblem: string | null;
  /** Its request was asked in this visit, so its question moves to the top. */
  fresh: boolean;
  /** What is there now was written while nobody looked, so it is shown at once and not written out again. */
  atOnce: boolean;
  /** Decided on just now: changes are being made. */
  deciding: "apply" | "discard" | null;
}

/** Research attached with @ or the plus button. Unlike a file it is no part of Drive, and goes along as what was brought in. */
export const isTopic = (a: Attached) => a.kind === "research";
const topicsOf = (list: Attached[], now: Brought[] = []): Brought[] =>
  [...now, ...list.filter((a) => isTopic(a) && !now.some((b) => b.id === a.id)).map((a) => ({ id: a.id, title: a.name, sources: a.sources ?? 0, fresh: true }))].slice(-MAX_BROUGHT);
const idsOf = (list: Attached[]) => list.filter((a) => !isTopic(a)).map((a) => a.id);

export interface AskWith {
  research: boolean;
  web: boolean;
  refs: Attached[];
  /** What the programs of the chat have to say to it: see useCode. */
  code?: () => Promise<{ on?: string; turns: Turn[]; byHand: boolean }>;
}

const NEW: ChatView = { id: null, title: "", research: false, addon: null, load: "ready", turns: [], run: null, sending: null, queue: [], whereProblem: null, fresh: false, atOnce: false, deciding: null };
/** What the list of tasks calls a request in Sys:Admin. */
export const ADDON_TITLE = "Sys:Admin";
const key = () => crypto.getRandomValues(new Uint32Array(4)).join("");

export const working = (run: RunState | null) => run?.status === "running" || run?.status === "queued";

let made = 0;

export class Chat {
  /** Tells chats apart that have no address yet. */
  readonly uid = ++made;
  view: ChatView;
  /** What is typed and not sent, and what is to go along with it. */
  draft = "";
  attached: Attached[] = [];
  /** The Drive folder it is about. */
  folderId: string | null = null;
  /** The files that went along with a question, and the steps of its answer, by its number: for as long as the visit lasts. */
  readonly went = new Map<number, Attached[]>();
  /** Words that were put on the anonymizer's list by hand while it was open. */
  readonly hid = new Set<string>();
  readonly steps = new Map<number, { steps: StepLine[]; seconds: number; searched: boolean }>();
  /** The files whose own assistants took over from a question, by its number. */
  readonly handed = new Map<number, FileRun[]>();
  verdicts = new Map<string, Verdict>();
  /** Told what a request asks of the screen, such as opening a file. */
  onEffect: ((e: RunEffect) => void) | null = null;
  onNamed: ((id: string) => void) | null = null;

  private readonly listeners = new Set<() => void>();
  private watch: AbortController | null = null;
  private asked: string | null = null;
  private get runId() {
    return this.asked;
  }
  private set runId(id: string | null) {
    this.asked = id;
    this.onScreen();
  }
  private onScreen() {
    if (this.shown && this.asked) chatsOnScreen.set(this, this.asked);
    else chatsOnScreen.delete(this);
  }
  /** Requests this phone asked: their place in the queue and their answers are sent from here. */
  private stopping = false;
  private town: string | null = null;
  /** Messages on their way to the run, and since when: it does not show them yet. */
  private readonly sent = new Map<string, number>();
  private shown = false;
  private loadedAt = 0;
  private later: ReturnType<typeof setTimeout> | undefined;

  constructor(id: string | null, about?: Partial<Pick<ChatView, "title" | "research" | "addon">>) {
    this.view = { ...NEW, ...about, id, load: id ? "loading" : "ready" };
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  get = () => this.view;
  private set(part: Partial<ChatView>) {
    this.view = { ...this.view, ...part };
    this.listeners.forEach((fn) => fn());
  }

  /** It came to the front, or went away. Out of sight nothing is followed; the work goes on without. */
  show(on: boolean) {
    if (on === this.shown) return;
    this.shown = on;
    this.onScreen();
    if (!on) {
      this.watch?.abort();
      this.watch = null;
      clearTimeout(this.later);
      this.missed();
      return;
    }
    if (this.view.id) void this.load();
    else if (this.runId) this.follow(this.runId);
  }

  private behind = false;
  /** Nobody looks for now: another chat is in front, or another app. */
  missed() {
    this.behind = true;
    if (!this.view.atOnce) this.set({ atOnce: true });
  }

  /** What the server knows of it. A chat shown from memory is brought up to date without a word. */
  async load(quietly = false): Promise<void> {
    const { id } = this.view;
    if (!id) return;
    // Coming back within a moment, what is here is still so, and a run at work says the rest itself.
    if (this.runId && Date.now() - this.loadedAt < 4_000) return this.follow(this.runId);
    clearTimeout(this.later);
    if (this.view.load === "failed" && !quietly) this.set({ load: "loading" });
    try {
      const [research, { run, handed }] = await Promise.all([fetchResearch(id), openRunsOf(id)]);
      if (this.view.id !== id) return;
      this.loadedAt = Date.now();
      for (const { at, run: file } of handed) this.hand(Math.min(at, Math.max(0, research.turns.length - 1)), [file]);
      this.take(research, run);
    } catch (err) {
      if (this.view.id !== id) return;
      if (err instanceof ApiError && err.status === 404) return this.set({ load: "gone" });
      // Shown from memory it stays readable; the line at the top says that there is no connection.
      if (this.view.load !== "ready") {
        this.set({ load: "failed" });
        // It opens by itself as soon as there is an answer again.
        if (this.shown) this.later = setTimeout(() => this.shown && !document.hidden && void this.load(true), 5_000);
      }
      else if (this.runId && this.shown) this.follow(this.runId);
    }
  }

  private take(research: Research, open: string | null) {
    const { info } = research;
    this.verdicts = new Map(verdictsOf(research.checks));
    const turns = research.turns.map((t) => ({ ...t.turn, key: t.key }));
    const addon = info.addon && { ...info.addon, ...this.chosen };
    const about = { title: info.title, research: !info.chat, addon: addon ?? null, load: info.trashedAt ? ("trashed" as const) : ("ready" as const) };
    const next = open ?? this.runId;
    // Nothing was asked since: the newest answer stays as it was drawn, with its steps.
    const same = !open && !!this.runId && !!this.view.run && turns.length <= this.view.turns.length + 1;
    if (same) this.set(about);
    else if (open) this.set({ ...about, ...(this.view.run ? {} : { turns }) });
    else this.set({ ...about, turns, run: null, fresh: false });
    if (next && this.shown && (open || same)) this.follow(next);
  }

  /** The server chosen here for what is asked next, or several, before the chat itself knows. */
  private chosen: AddonChoice | undefined;
  choose(server: AddonChoice) {
    if (!this.view.addon) return;
    this.chosen = server;
    this.set({ addon: server });
  }

  /* ---------------- asking ---------------- */

  /** Asks, or, while it is at work, adds a message that waits its turn. */
  async ask(text: string, status: AIPublicConfig | null, w: AskWith): Promise<void> {
    const { run } = this.view;
    if (this.view.sending && !this.view.sending.problem) return;
    if (working(run) && this.runId) return this.add(text, status, w);
    const answering = run?.question && !run.next ? run.question.text : null;
    const previous = this.runId;
    const research = w.research || this.view.research;
    if (w.refs.length) this.went.set(this.view.turns.length + (run ? 1 : 0), w.refs);
    this.set({ sending: { text, answering, problem: null }, fresh: true, ...(this.view.id ? {} : { title: this.view.title || researchTitle(splitRequest(text).request) }) });
    const program = await w.code?.();
    const request: RunRequest = {
      key: (answering && previous ? `a:${previous}` : `n:${key()}`).slice(0, 64),
      folderId: this.folderId, title: this.view.addon ? ADDON_TITLE : research ? "Re:Search" : "Chat", page: research, quick: false, chat: true, ...(this.view.addon ? { addon: this.view.addon } : {}), instruction: text, answering, turns: program?.byHand && !this.view.id ? program.turns : [], ...(program?.on ? { on: program.on } : {}), used: run?.used ?? 0,
      // What was attached before stays part of the conversation, unless it may be why the last request failed.
      refs: [...new Set([...idsOf(w.refs), ...(run && run.ended !== "failed" ? run.refs : [])])].slice(0, MAX_ATTACHED), alsoScans: [], web: w.web, webChoice: !research && !!status?.webSearch && !status.simple, discover: false, depth: DEFAULT_SEARCH_DEPTH,
      verdicts: [...this.verdicts], allowed: run?.allowed ?? [], opens: [...new Set([...(run?.opens ?? []), ...this.lookedAt])], handed: null, autoApply: false, research: this.view.id, keep: true, brought: topicsOf(w.refs, run?.brought),
      person: { language: pageLanguage(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, miles: usesMiles() },
      ...(answering && run ? { continue: run.job } : {}), ...(previous ? { previous } : {}),
    };
    try {
      const { id } = await askServer(request);
      this.keepSteps();
      if (this.stopping) void stopRun(id).catch(() => {});
      this.stopping = false;
      if (this.shown) this.follow(id);
      else this.runId = id;
    } catch (err) {
      this.stopping = false;
      this.set({ sending: { text, answering, problem: err instanceof ApiError ? err.message : "It could not be sent: there is no connection to your GleamSuite." } });
    }
  }

  /** Files the person looked through because the assistant wanted to read them. It is not asked about those again. */
  mayOpen(ids: string[]) {
    for (const id of ids) this.lookedAt.add(id);
  }
  private readonly lookedAt = new Set<string>();

  /** Takes back a request that did not arrive, to be changed. */
  takeBack(): string {
    const text = this.view.sending?.text ?? "";
    this.set({ sending: null });
    return text;
  }

  private add(text: string, status: AIPublicConfig | null, w: AskWith) {
    if (this.view.queue.length >= MAX_QUEUED) return this.back(text, "That many messages are waiting already.");
    const message = newMessage(text);
    this.sent.set(message.id, Date.now());
    this.set({ queue: [...this.view.queue, message] });
    const refs = [...new Set([...(this.view.run?.refs ?? []), ...idsOf(w.refs)])];
    this.say({ say: "message", id: message.id, text, now: false, refs, brought: topicsOf(w.refs) }, async (err) => {
      this.sent.delete(message.id);
      this.set({ queue: this.view.queue.filter((q) => q.id !== message.id) });
      if (!(err instanceof ApiError && err.status === 409)) return this.back(text, errorMessage(err));
      // It was done just before this came: then it is the next request.
      for (let i = 0; i < 40 && working(this.view.run); i++) await new Promise((r) => setTimeout(r, 250));
      await this.ask(text, status, w);
    });
  }
  /** Gives words back that could not be sent. */
  private back(text: string, why: string) {
    this.onTrouble?.(why);
    this.onReturn?.(text);
  }
  onReturn: ((text: string) => void) | null = null;
  /** A message that waits is taken in at the next step instead. */
  now(id: string) {
    const item = this.view.queue.find((q) => q.id === id);
    if (!item) return;
    this.set({ queue: this.view.queue.map((q) => (q.id === id ? { ...q, now: true } : q)) });
    this.say({ say: "unqueue", id });
    this.say({ say: "message", id, text: item.text, now: true });
  }
  unqueue(id: string): string {
    const text = this.view.queue.find((q) => q.id === id)?.text ?? "";
    this.set({ queue: this.view.queue.filter((q) => q.id !== id) });
    this.say({ say: "unqueue", id });
    return text;
  }

  /** Words to the run at work, one after another, as they were said. */
  private line: Promise<unknown> = Promise.resolve();
  private say(word: Parameters<typeof tellRun>[1], failed?: (err: unknown) => unknown) {
    const id = this.runId;
    if (!id) return;
    this.line = this.line.then(() => tellRun(id, word)).catch((err) => {
      if (failed) return void failed(err);
      // Done in the meantime: the server says what became of it.
      if (!(err instanceof ApiError && err.status === 409)) this.onTrouble?.(errorMessage(err));
    });
  }
  onTrouble: ((text: string) => void) | null = null;

  async stop() {
    if (this.view.sending && !this.view.sending.problem) return void (this.stopping = true);
    if (!this.runId || !working(this.view.run)) return;
    await stopRun(this.runId).catch((err) => this.onTrouble?.(`It could not be stopped: ${errorMessage(err)}`));
  }

  async decide(apply: boolean) {
    if (!this.runId || this.view.deciding) return;
    this.set({ deciding: apply ? "apply" : "discard" });
    try {
      await decideRun(this.runId, apply);
    } catch (err) {
      this.set({ deciding: null });
      this.onTrouble?.(errorMessage(err));
    }
  }

  /** Whether a search may use details from an attached file. */
  search = (choice: HeldChoice) => this.say({ say: "search", choice });

  /** Whether an AI outside the network may look into the files it asked about. */
  open = (yes: boolean) => {
    const files = this.view.run?.opening;
    if (files) this.say({ say: "open", files: files.map((f) => f.id), yes });
  };

  /**
   * Whether commands may run on the servers. `ids` are those the person saw when they said it: others may wait by now,
   * and a yes is never for them.
   */
  run = (yes: boolean, ids: string[]) => this.say({ say: "run", ids, yes });

  /** Where the person is, as they answer now or chose before. */
  async where(answer: Whereabouts | null): Promise<void> {
    this.town = null;
    if (!answer) return this.say({ say: "where" });
    if (answer.way === "town") {
      this.town = answer.name;
      return this.say({ say: "where", town: answer.name });
    }
    try {
      const { lat, lon } = await locate();
      keepWhereabouts(answer);
      this.set({ whereProblem: null });
      if (this.view.run?.where) this.say({ say: "where", point: { lat, lon } });
    } catch (err) {
      this.set({ whereProblem: errorMessage(err) });
    }
  }

  judge(sentence: string, verdict: Verdict | null) {
    if (verdict) this.verdicts.set(sentence, verdict);
    else this.verdicts.delete(sentence);
    this.verdicts = new Map(this.verdicts);
    if (this.view.id) void saveVerdict(this.view.id, sentence, verdict).catch(() => {});
    this.set({});
  }

  about(part: Partial<Pick<ChatView, "title" | "research" | "load">>) {
    this.set(part);
  }

  private hand(at: number, runs: FileRun[]) {
    const known = this.handed.get(at) ?? [];
    // Gone on with after an answer, the work in a file has another run.
    const more = runs.filter((r) => !known.some((k) => k.file.id === r.file.id));
    if (more.length) this.handed.set(at, [...known, ...more]);
  }

  /* ---------------- following ---------------- */

  private keepSteps() {
    const { run } = this.view;
    if (run?.activity.length) this.steps.set(run.turns.length, { steps: run.activity, seconds: run.seconds, searched: run.searched });
  }

  private follow(id: string) {
    this.watch?.abort();
    const watch = (this.watch = new AbortController());
    this.runId = id;
    let first = true;
    followRun(id, watch.signal, () => this.shown, (s, effects) => {
      if (this.watch !== watch) return;
      this.draw(s, effects, first);
      first = false;
    }).catch((err) => {
      if (this.watch !== watch) return;
      this.watch = null;
      this.runId = null;
      // Done and cleared away since: what is on screen stays. One that never showed is told of.
      if (this.view.run?.id === id && !working(this.view.run)) return;
      if (this.view.sending) this.set({ sending: { ...this.view.sending, problem: errorMessage(err) } });
      else if (this.view.id) {
        this.set({ run: null });
        this.loadedAt = 0;
        void this.load();
      }
    });
  }

  private draw(s: RunState, effects: RunEffect[], first: boolean) {
    const before = this.view.run;
    const known = this.view.id;
    if (s.settled?.runs) this.hand(s.turns.length, s.settled.runs);
    for (const m of [...s.queue, ...s.added]) this.sent.delete(m.id);
    const atOnce = first || this.behind;
    this.behind = document.hidden;
    const queue = [...s.queue, ...this.view.queue.filter((m) => working(s) && Date.now() - (this.sent.get(m.id) ?? 0) < 8_000)];
    this.set({
      run: s, sending: null, atOnce, turns: s.turns, load: this.view.load === "loading" ? "ready" : this.view.load, queue,
      ...(s.research ? { id: s.research.id, title: s.research.title } : {}),
      research: this.view.research || (s.page && !!s.research), addon: this.view.addon ?? s.addon ?? null,
      // Decided, or it could not be done and waits again.
      ...(s.settled || (s.status === "review" && (before?.status !== "review" || before.id !== s.id)) ? { deciding: null } : {}),
      ...(s.where ? {} : { whereProblem: null }),
    });
    if (s.research && !known) {
      this.onNamed?.(s.research.id);
      window.dispatchEvent(new Event(RESEARCH_CHANGED));
    }
    // The files lie under the chat, and show what was made in them.
    if (before && !before.settled && s.settled?.kind === "applied") window.dispatchEvent(new Event("gs:drive-changed"));
    if (before && working(before) && !working(s)) window.dispatchEvent(new Event(RESEARCH_CHANGED));
    if (!first) for (const e of effects) this.onEffect?.(e);
    if (s.where && (!before?.where || before.where.problem !== s.where.problem)) {
      // What they chose before is used without asking again, unless it just failed.
      const kept = s.where.problem ? null : whereabouts();
      if (kept) void this.where(kept);
    } else if (before?.where && !s.where && this.town) {
      keepWhereabouts({ way: "town", name: this.town });
      this.town = null;
    }
    // Asked on from here, on this phone or another device, or the next in the queue.
    if (s.next && s.next !== this.runId) {
      this.keepSteps();
      this.follow(s.next);
    }
  }
}

/* ---------------- the chats of this visit ---------------- */

const OPEN = 8;
const open = new Map<string, Chat>();

let fresh: Chat | null = null;
/** The one new chat, until it has an address. The server, which only draws the first screen, keeps none. */
export const freshChat = (): Chat => (typeof window === "undefined" ? new Chat(null) : (fresh ??= new Chat(null)));
export const startFresh = (addon: AddonChoice | null = null): Chat => (fresh = new Chat(null, { addon }));

/** The chat with this id, as it was left if it was open before. */
export function chatOf(id: string): Chat {
  if (typeof window === "undefined") return new Chat(id);
  const chat = open.get(id) ?? new Chat(id);
  keepOpen(id, chat);
  return chat;
}
export function keepOpen(id: string, chat: Chat) {
  if (fresh === chat) fresh = null;
  open.delete(id);
  open.set(id, chat);
  for (const [old, c] of open) {
    if (open.size <= OPEN) break;
    // One with words that were not sent stays.
    if (!c.draft) open.delete(old);
  }
}
export const forget = (id: string) => void open.delete(id);
/** One that is held here went to the trash, or came back from it. */
export const marked = (id: string, trashed: boolean) => {
  const chat = open.get(id);
  if (chat && (chat.view.load === "ready" || chat.view.load === "trashed")) chat.about({ load: trashed ? "trashed" : "ready" });
};

export const useChat = (chat: Chat): ChatView => React.useSyncExternalStore(chat.subscribe, chat.get, chat.get);
