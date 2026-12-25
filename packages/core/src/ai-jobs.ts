/**
 * Background AI tasks ("jobs"): one request to the assistant, followed from start to finish wherever the user goes.
 * The shapes the web app and the server share, and the rule that decides which waiting tasks may start. No I/O here.
 */
import type { AIModule } from "./ai-tasks";
import type { FileKind } from "./types";

/** Where a task is in its life. "paused" is never stored: it is a running or waiting task whose tab went quiet. */
export type AIJobStatus = "queued" | "running" | "asking" | "review" | "done" | "failed" | "stopped";
export type AIJobView = AIJobStatus | "paused";

/** What the tab running a task reports while it works, shown in the task list on every device. */
export interface AIJobLive {
  /** "Thinking", "Writing changes" and so on. */
  phase?: string;
  /** The latest line of the model's reasoning. */
  thought?: string;
  /** Tokens per second, live while a step streams, else the last step's. */
  rate?: number | null;
  /** The question the assistant asked, and the answers it suggested. */
  question?: { text: string; options: string[] } | null;
  /** Proposed changes waiting for review. */
  staged?: number;
  /** Seconds the run has taken. */
  seconds?: number;
  /** The model's context size, as the tab knows it. */
  window?: number | null;
  /**
   * Why changes wait for review although auto-apply is on: they came from a web search, or they are a kind of
   * change (making new files, rearranging Drive) that a person always checks.
   */
  held?: AIHeldReason | null;
}

export type AIHeldReason = "web" | "always";

/** What a task changed, kept with it so the list can say what was done and take it back. */
export interface AIJobOutcome {
  /** One line per change, as the preview worded it; a long list is cut short. */
  did: string[];
  /** How many changes there were in all. */
  count: number;
  /** The one file it made, to open from the list. */
  file?: { id: string; kind: FileKind; name: string } | null;
  /** Changes in Drive can be taken back from the list. A file's own changes are undone in the file, so null there. */
  undo: "ready" | "done" | null;
}

export interface AIJob {
  id: string;
  module: AIModule;
  fileId: string | null;
  /** The file's name, or the Drive folder's. */
  title: string;
  /** What the user asked for, first line. */
  request: string;
  status: AIJobView;
  /** Tokens the conversation fills as of its last step (or the starting estimate). */
  context: number;
  live: AIJobLive;
  /** The tab that runs the task; another tab sees the task as running elsewhere. */
  holder: string | null;
  /** The task has saved state to resume from. */
  resumable: boolean;
  /** What it changed, once changes were applied; null for a task that only answered. */
  outcome: AIJobOutcome | null;
  /** The person has seen how it ended, so the list may fold it away. */
  seen: boolean;
  /** Its latest run on the server, which can be watched and answered from anywhere; null for a tab's own task. */
  run?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Context in use against a limit; `limit` null means no limit is set or known. */
export interface AIContextGauge {
  used: number;
  limit: number | null;
  running: number;
  queued: number;
}

export interface AIJobList {
  jobs: AIJob[];
  bucket: AIContextGauge;
  /** Only for admins. */
  pool?: AIContextGauge;
}

/** The answer to the tab running a task, on every report it sends. */
export interface AIJobPulse {
  /** Someone asked, here or elsewhere, to stop the task. */
  stop?: boolean;
  /** An answer to the task's question typed on another device. */
  answer?: string;
  /** Another tab took the task over; this one lets go of it without stopping anything. */
  lost?: boolean;
}

/** A tab that has not reported for this long, and is not in the middle of a model step, has gone away. */
export const JOB_QUIET_MS = 150_000;
/** How often a tab reports while it holds a task, so it is not taken for gone. */
export const JOB_HEARTBEAT_MS = 20_000;
/** A task is never reserved less than this, so many small ones cannot crowd a model. */
export const JOB_MIN_RESERVE = 2_000;
/** How long finished tasks stay in the list, as a record of what was done. */
export const JOB_KEEP_MS = 7 * 24 * 3600_000;
/** How many of a task's changes are kept word for word. */
export const JOB_DID_MAX = 20;
/** Largest saved state a task may keep for Resume. */
export const JOB_STATE_LIMIT = 4 * 1024 * 1024;

export interface AdmissionJob {
  id: string;
  userId: string;
  /** Running: the context it fills now. Waiting: what it is expected to need at the start. */
  tokens: number;
}

/**
 * Decides which waiting tasks may start now. Running tasks stay as they are. Waiting tasks are taken oldest first;
 * each starts if it fits in the pool and in its owner's bucket. Room is never held for a large task that does not
 * fit, so a small one behind it is not kept waiting. A person with nothing running is never stopped by their own
 * bucket, and when nothing runs anywhere the oldest waiting task starts however large, so a task can always start.
 */
export function admit(
  running: AdmissionJob[],
  queued: AdmissionJob[],
  limits: { pool: number | null; bucket: number | null },
): Set<string> {
  const reserve = (j: AdmissionJob) => Math.max(JOB_MIN_RESERVE, j.tokens);
  let total = 0;
  let count = 0;
  const perUser = new Map<string, { used: number; count: number }>();
  const add = (j: AdmissionJob) => {
    total += reserve(j);
    count++;
    const u = perUser.get(j.userId) ?? { used: 0, count: 0 };
    u.used += reserve(j);
    u.count++;
    perUser.set(j.userId, u);
  };
  running.forEach(add);
  const started = new Set<string>();
  for (const job of queued) {
    const r = reserve(job);
    const mine = perUser.get(job.userId) ?? { used: 0, count: 0 };
    const poolOk = count === 0 || limits.pool === null || total + r <= limits.pool;
    const bucketOk = mine.count === 0 || limits.bucket === null || mine.used + r <= limits.bucket;
    if (poolOk && bucketOk) {
      started.add(job.id);
      add(job);
    }
  }
  return started;
}

/** The first line of a request, short enough for a list. Material handed over from Drive is left out. */
export function jobRequestLine(text: string): string {
  const cut = text.indexOf("<handoff_material>");
  const line = (cut >= 0 ? text.slice(0, cut) : text).trim().split("\n")[0]?.trim() ?? "";
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

const PAST: Record<string, string> = { Create: "Created", Move: "Moved", Copy: "Copied", Save: "Saved", Rename: "Renamed", Add: "Added", Star: "Starred", Unstar: "Unstarred", Remove: "Removed" };

/** A change as the preview words it ("Create document "X" (240 words)"), told as something that happened. */
export function pastChange(summary: string): string {
  if (summary.startsWith("Move to trash: ")) return `Moved to trash: ${summary.slice(15)}`;
  if (summary.startsWith("Then open ")) return `Handed on to ${summary.slice(10).replace(/ and ask its assistant: /, ": ")}`;
  const word = /^[A-Z][a-z]+(?= )/.exec(summary)?.[0];
  return word && PAST[word] ? PAST[word] + summary.slice(word.length) : summary;
}
