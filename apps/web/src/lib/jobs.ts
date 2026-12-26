"use client";
import * as React from "react";
import { JOB_HEARTBEAT_MS, fileHref, type AIJob, type AIJobList, type AIJobOutcome, type AIJobPulse, type AIJobStatus, type AIJobView, type AIModule, type FileKind } from "@gleamsuite/core";
import type { JobSnapshot } from "@gleamsuite/core/agent";
import type { PanelControls, PanelJob, PanelStatus } from "@/components/editor/AIPanel";
import { ApiError, api } from "./api";

/*
 * Background AI tasks in the browser. A Runner follows one assistant (a file's, or the Drive assistant): it registers
 * each request as a task on the server, waits for room in the pool, reports progress, saves what Resume needs and
 * hears back when someone stopped or answered the task elsewhere. The store below keeps what the task list shows.
 */

/** This tab, kept across reloads, and this page load: a task held by an earlier load of this tab was cut off by the reload. */
const TAB = (() => {
  if (typeof window === "undefined") return "server";
  try {
    const kept = sessionStorage.getItem("gs:tab");
    if (kept) return kept;
    const made = Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem("gs:tab", made);
    return made;
  } catch {
    return Math.random().toString(36).slice(2, 10);
  }
})();
export const HOLDER = `${TAB}.${Math.random().toString(36).slice(2, 10)}`;
/** Held by this tab before it was reloaded: nothing runs it any more. */
const cutOff = (holder: string | null) => !!holder && holder !== HOLDER && holder.startsWith(`${TAB}.`);

export const KIND_OF: Record<AIModule, FileKind | null> = { docs: "doc", sheets: "sheet", slides: "slides", drive: null };
export const MODULE_OF: Partial<Record<FileKind, AIModule>> = { doc: "docs", sheet: "sheets", slides: "slides" };

export const IDLE_STATUS: PanelStatus = {
  running: false, phase: "", clock: "0:00", staged: 0, question: false, ended: null, talking: false, draft: false,
  waiting: false, rate: null, used: 0, window: null, thought: "", ask: null, request: "", held: null, queued: 0,
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Stopped", "AbortError"));
      },
      { once: true },
    );
  });
const aborted = () => new DOMException("Stopped", "AbortError");

/** The status a panel's state stands for, once a request has been made a task. */
function viewOf(s: PanelStatus): AIJobView {
  if (s.waiting) return "queued";
  if (s.running) return "running";
  if (s.ask) return "asking";
  if (s.staged > 0) return "review";
  if (s.ended === "failed") return "failed";
  if (s.ended === "stopped") return "stopped";
  return "done";
}

export interface RunnerInfo {
  module: AIModule;
  /** The file, or the Drive folder (null for the top of My Drive). */
  fileId: string | null;
  title: string;
}

/** Follows one assistant's requests as tasks. */
export class Runner {
  jobId: string | null = null;
  status: PanelStatus = IDLE_STATUS;
  /** Another tab took the task over; this one lets go without reporting. */
  lost = false;
  private onScreen = false;
  /** Its panel is on screen, so it needs no other call for attention. */
  get watched(): boolean {
    return this.onScreen;
  }
  set watched(on: boolean) {
    if (on === this.onScreen) return;
    this.onScreen = on;
    // The pill and the calls for attention leave out what is on screen, so they follow at once.
    jobsStore.changed();
  }
  /** Every task it has run in this tab: an earlier request on the same panel is in view as well. */
  readonly ran = new Set<string>();
  private reported: AIJobStatus | null = null;
  private continueNext = false;
  /** The run on the server that its panel follows: the server reports and keeps it, this tab only shows it. */
  private run: string | null = null;
  /** What the current task last waited on the person for, until it ends or another request takes over. */
  private pending: "asking" | "review" | null = null;
  /** Set by the Drive assistant as it makes changes: the steps that take them back, and the one file they made. */
  made: { steps: unknown[] | null; file: AIJobOutcome["file"] } = { steps: null, file: null };
  /** Where the current task was asked: Re:Search or a folder. Moving to another page does not rename it. */
  private askedIn: string | null = null;
  /** What the current task is listed under. A file's task follows the file's name. */
  get title(): string {
    return this.info.module === "drive" ? (this.askedIn ?? this.info.title) : this.info.title;
  }
  private liveAt = 0;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private state: JobSnapshot | null = null;
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly key: string,
    public info: RunnerInfo,
    readonly controls: React.RefObject<PanelControls | null>,
    private readonly hooks: { changed: () => void; lost: (key: string) => void; started?: () => void },
  ) {}

  /** The next request carries on this task rather than starting a new one: an answer, or a Resume. */
  carryOn(jobId: string): void {
    this.jobId = jobId;
    this.ran.add(jobId);
    this.continueNext = true;
    this.lost = false;
    this.startBeat();
  }

  get onServer(): boolean {
    return !!this.run;
  }

  /** The server works on the panel's request, as this task. */
  readonly follows = (run: string, jobId: string, title: string) => {
    this.stopBeat();
    this.run = run;
    this.jobId = jobId;
    this.ran.add(jobId);
    this.askedIn = title;
    this.reported = null;
    this.state = null;
    this.lost = false;
    this.continueNext = false;
    this.hooks.changed();
    this.hooks.started?.();
  };

  readonly job: PanelJob = {
    follows: this.follows,
    gate: async ({ request, reserve, signal, resume }) => {
      this.run = null;
      // By now the panel shows the new request as running, so an open question is known from `pending`, not `reported`.
      const carry = (resume || this.continueNext || this.pending === "asking") && this.jobId;
      const left = this.pending === "review" && !carry ? this.jobId : null;
      this.continueNext = false;
      this.askedIn = this.info.title;
      const res = await api<{ id: string; admitted: boolean }>("/ai/jobs", {
        body: { module: this.info.module, fileId: this.info.fileId, title: this.info.title, request, reserve, holder: HOLDER, ...(carry ? { continue: this.jobId } : {}) },
      });
      // The changes the last task proposed went away with this request: nothing there waits on the person any more.
      if (left && left !== res.id) void api(`/ai/jobs/${left}`, { method: "PATCH", body: { holder: HOLDER, status: "done" } }).catch(() => {});
      this.jobId = res.id;
      this.ran.add(res.id);
      this.pending = null;
      this.reported = null;
      this.lost = false;
      this.state = null;
      this.startBeat();
      this.hooks.changed();
      // The gauges count this task from now on: fetch them rather than wait for the next quiet poll.
      this.hooks.started?.();
      if (res.admitted) return;
      for (;;) {
        await sleep(2000, signal);
        const r = await api<{ admitted: boolean; stop?: boolean; lost?: boolean }>(`/ai/jobs/${res.id}/admit`, { body: { holder: HOLDER } });
        if (r.lost) {
          this.lose();
          throw aborted();
        }
        if (r.stop) throw aborted();
        if (r.admitted) {
          this.hooks.started?.();
          return;
        }
      }
    },
    save: (snapshot) => {
      if (!this.jobId || this.lost) return;
      this.state = snapshot;
      if (this.stateTimer) clearTimeout(this.stateTimer);
      // The end of a task is saved straight away; mid-way, a burst of steps is saved once.
      this.stateTimer = setTimeout(() => void this.flush(), snapshot.phase === "ended" ? 0 : 600);
    },
    applied: (items) => {
      const { steps, file } = this.made;
      this.made = { steps: null, file: null };
      if (!this.jobId || this.lost) return;
      const path = `/ai/jobs/${this.jobId}/outcome`;
      const tell = () => api(path, { method: "PUT", body: { did: items.map((d) => d.slice(0, 2000)), file, steps } }).then(() => this.hooks.started?.());
      // Without this the task would show no Undo, so a dropped connection gets a second try.
      void tell().catch(() => setTimeout(() => void tell().catch(() => {}), 4000));
    },
  };

  /** Told about every change of the panel's state. */
  readonly onStatus = (next: PanelStatus) => {
    this.status = next;
    this.hooks.changed();
    if (!this.jobId || this.lost) return;
    const view = viewOf(next);
    const settled: AIJobStatus | null = view === "running" || view === "queued" || view === "paused" ? null : view;
    if (settled) this.pending = settled === "asking" || settled === "review" ? settled : null;
    if (this.run) return;
    if (settled !== this.reported) {
      this.reported = settled;
      void this.flush();
      return;
    }
    // Progress goes out every couple of seconds at most.
    if (this.liveTimer) return;
    const wait = Math.max(0, 2000 - (Date.now() - this.liveAt));
    this.liveTimer = setTimeout(() => {
      this.liveTimer = null;
      void this.flush();
    }, wait);
  };

  /** Whether the assistant is in the middle of something the user has not finished with. */
  get busy(): boolean {
    const s = this.status;
    return s.running || s.waiting || s.staged > 0 || !!s.ask || s.queued > 0;
  }

  private live() {
    const s = this.status;
    return {
      phase: s.phase.slice(0, 80),
      thought: s.thought.slice(0, 300),
      rate: s.rate === null ? null : Math.round(s.rate * 10) / 10,
      question: s.ask ? { text: s.ask.text.slice(0, 2000), options: s.ask.options.slice(0, 4).map((o) => o.slice(0, 300)) } : null,
      staged: s.staged,
      seconds: clockSeconds(s.clock),
      window: s.window,
      held: s.held,
    };
  }

  private async flush(): Promise<void> {
    if (!this.jobId || this.lost || this.run) return;
    this.liveAt = Date.now();
    const state = this.state;
    this.state = null;
    if (this.stateTimer) {
      clearTimeout(this.stateTimer);
      this.stateTimer = null;
    }
    const body = {
      holder: HOLDER,
      live: this.live(),
      context: Math.round(this.status.used),
      title: this.title,
      ...(this.reported ? { status: this.reported } : {}),
      ...(state ? { state } : {}),
    };
    const send = (b: object) => api<AIJobPulse>(`/ai/jobs/${this.jobId}`, { method: "PATCH", body: b });
    let sent = false;
    try {
      this.pulse(await send(body));
      sent = true;
    } catch (err) {
      // A report the server turns down as it is (too large, or not as it expects) goes again with its status alone,
      // so the task still ends where everyone can see it.
      const refused = err instanceof ApiError && err.status >= 400 && err.status < 500;
      if (refused && this.reported) {
        try {
          this.pulse(await send({ holder: HOLDER, status: this.reported, context: body.context }));
          sent = true;
        } catch {
          /* tried again below */
        }
      } else if (state && !this.state) {
        // The next report tries again; what was to be saved goes with it.
        this.state = state;
      }
    }
    const final = !!this.reported && this.reported !== "asking" && this.reported !== "review";
    if (!final) return;
    // The heartbeat keeps going until the server has heard how the task ended: until then it would still count the
    // task as running, and it could not be dismissed.
    if (sent) this.stopBeat();
    else if (!this.retryTimer) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        void this.flush();
      }, 5000);
    }
  }

  private pulse(p: AIJobPulse) {
    if (p.lost) return this.lose();
    if (p.stop && this.status.running) this.controls.current?.stop();
    if (p.answer && this.status.ask) {
      this.continueNext = true;
      this.controls.current?.send(p.answer);
    }
  }

  private lose() {
    this.lost = true;
    this.stopBeat();
    this.controls.current?.stop();
    this.hooks.lost(this.key);
  }

  private startBeat() {
    this.stopBeat();
    this.beat = setInterval(() => void this.flush(), JOB_HEARTBEAT_MS);
  }
  private stopBeat() {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
  }

  /** Its conversation was closed: the question or changes that waited there wait on nobody any more. */
  close(): void {
    // On the server a question can still be answered from the task list. Changes were given up with the conversation.
    if (this.run) {
      if (this.pending === "review") void api(`/ai/runs/${this.run}/decide`, { body: { apply: false } }).catch(() => {});
    } else if (this.jobId && !this.lost && this.pending) void api(`/ai/jobs/${this.jobId}`, { method: "PATCH", body: { holder: HOLDER, status: "done" } }).catch(() => {});
    this.forget();
  }

  /** Lets go of a task that was dismissed: it is no longer reported or listed. */
  forget(): void {
    this.stopBeat();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.retryTimer = this.stateTimer = null;
    this.state = null;
    this.jobId = null;
    this.run = null;
    this.reported = null;
    this.pending = null;
    this.hooks.changed();
  }

  dispose() {
    this.stopBeat();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.liveTimer) clearTimeout(this.liveTimer);
    if (this.stateTimer) clearTimeout(this.stateTimer);
  }
}

const clockSeconds = (clock: string) => {
  const [m, s] = clock.split(":").map(Number);
  return (m ?? 0) * 60 + (s ?? 0);
};

/** One row of the task list: the server's record, with this tab's own runner's fresher state over it. */
export interface TaskRow extends AIJob {
  /** Run by this tab, so it can be worked directly. */
  local: boolean;
  href: string | null;
}

type Listener = () => void;

/** The request of each chat that is on screen in the phone app or in Sys:Admin: whoever reads it needs no word that it is answered. */
export const chatsOnScreen = new Map<object, string>();

/** What the task list shows, shared by the sidebar, the pill and the editor's assistant button. */
class JobsStore {
  list: AIJobList | null = null;
  runners = new Map<string, Runner>();
  private listeners = new Set<Listener>();
  private snapshot: { rows: TaskRow[]; list: AIJobList | null; inView: ReadonlySet<string> } = { rows: [], list: null, inView: new Set() };

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  get = () => this.snapshot;

  changed() {
    this.snapshot = { rows: this.rows(), list: this.list, inView: this.inView() };
    this.listeners.forEach((fn) => fn());
  }

  /** Tasks whose panel is on screen: every request such a panel ran in this tab, an earlier one included. */
  private inView(): Set<string> {
    const out = new Set<string>();
    this.runners.forEach((r) => r.watched && r.ran.forEach((id) => out.add(id)));
    if (chatsOnScreen.size) {
      const runs = new Set(chatsOnScreen.values());
      for (const job of this.list?.jobs ?? []) if (job.run && runs.has(job.run)) out.add(job.id);
    }
    return out;
  }

  private rows(): TaskRow[] {
    const mine = new Map<string, Runner>();
    this.runners.forEach((r) => r.jobId && !r.lost && mine.set(r.jobId, r));
    const rows: TaskRow[] = (this.list?.jobs ?? []).map((job) => {
      const kind = KIND_OF[job.module];
      const href = kind && job.fileId ? fileHref({ id: job.fileId, kind }) : null;
      const runner = mine.get(job.id);
      mine.delete(job.id);
      if (!runner) {
        // The Drive assistant's conversation lives in its tab: once that is gone, its question or changes cannot be
        // answered anywhere, so the task no longer calls for the person.
        if (job.module === "drive" && !job.run && NEEDS_YOU.includes(job.status) && (!job.holder || cutOff(job.holder))) {
          return { ...job, status: "stopped", holder: null, local: false, href };
        }
        // A task an earlier load of this tab held was cut off by the reload: nobody holds it any more.
        if (cutOff(job.holder)) {
          const status = job.status === "running" || job.status === "queued" ? "paused" : job.status;
          return { ...job, status, holder: null, local: false, href };
        }
        return { ...job, local: false, href };
      }
      return { ...job, ...fromRunner(runner), local: true, href };
    });
    // Tasks this tab just made, before the list has caught up.
    mine.forEach((runner, id) => {
      const kind = KIND_OF[runner.info.module];
      const now = new Date().toISOString();
      rows.unshift({
        id, module: runner.info.module, fileId: runner.info.fileId, request: runner.status.request.split("\n")[0] ?? "",
        holder: HOLDER, resumable: false, outcome: null, seen: false, createdAt: now, updatedAt: now, ...fromRunner(runner), local: true,
        href: kind && runner.info.fileId ? fileHref({ id: runner.info.fileId, kind }) : null,
      });
    });
    return rows;
  }
}

function fromRunner(r: Runner): Pick<AIJob, "status" | "context" | "live" | "title"> {
  const s = r.status;
  return {
    status: viewOf(s),
    context: Math.round(s.used),
    title: r.title,
    live: { phase: s.phase, thought: s.thought, rate: s.rate, question: s.ask, staged: s.staged, seconds: clockSeconds(s.clock), window: s.window, held: s.held },
  };
}

export const jobsStore = new JobsStore();
/** What the server drew: no tasks yet. The first render in the browser must match it, even when the list came sooner. */
const AT_START = jobsStore.get();

export function useTasks() {
  return React.useSyncExternalStore(jobsStore.subscribe, jobsStore.get, () => AT_START);
}

/** Statuses that are still going, or wait on the person. */
export const ACTIVE: AIJobView[] = ["queued", "running", "asking", "review", "paused"];
export const NEEDS_YOU: AIJobView[] = ["asking", "review"];
export const FINISHED: AIJobView[] = ["done", "failed", "stopped"];
