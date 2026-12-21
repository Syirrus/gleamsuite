/**
 * Background AI tasks ("jobs"): one request to the assistant, followed from start to finish wherever the user goes.
 * The shapes the web app and the server share, and the rule that decides which waiting tasks may start. No I/O here.
 */
import type { AIModule } from "./ai-tasks";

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
/** How long finished tasks stay in the list. */
export const JOB_KEEP_MS = 24 * 3600_000;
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
