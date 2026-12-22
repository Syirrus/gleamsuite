import { JOB_KEEP_MS, JOB_MIN_RESERVE, JOB_QUIET_MS, admit, type AIContextGauge, type AIJob, type AIJobLive, type AIJobOutcome, type AIJobStatus, type AIModule } from "@gleamsuite/core";
import { db, getSetting } from "./db";

/**
 * Background AI tasks, kept in `ai_jobs`. The work itself runs in a browser tab; the server keeps what the tab
 * reports, so the list is the same on every device, and decides which tasks may start so the model is not swamped.
 */

/** What is stored of an outcome: what the list shows, and the steps that take it back until they are used. */
export interface StoredOutcome extends AIJobOutcome {
  steps: unknown[] | null;
  /** When the changes were made, so a file edited since can be told apart. */
  at: string;
}

export interface JobRow {
  id: string;
  user_id: string;
  module: AIModule;
  file_id: string | null;
  title: string;
  request: string;
  status: AIJobStatus;
  context: number;
  live: AIJobLive;
  has_state: boolean;
  holder: string | null;
  stop_requested: boolean;
  answer: string | null;
  beat_at: Date | string;
  queued_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
  outcome: StoredOutcome | null;
  seen_at: Date | string | null;
}

export const JOB_COLUMNS =
  "id, user_id, module, file_id, title, request, status, context, live, (state is not null) as has_state, holder, stop_requested, answer, beat_at, queued_at, created_at, updated_at, outcome, seen_at";

/** Tasks in the middle of a model step, by id: the tab may be quiet for minutes while the model thinks. */
const stepping = new Map<string, number>();

export function stepStarted(jobId: string): void {
  stepping.set(jobId, (stepping.get(jobId) ?? 0) + 1);
}
export function stepEnded(jobId: string): void {
  const n = (stepping.get(jobId) ?? 1) - 1;
  if (n > 0) stepping.set(jobId, n);
  else stepping.delete(jobId);
}

const time = (v: Date | string) => (v instanceof Date ? v.getTime() : new Date(v).getTime());

/** Whether the tab holding a task is still there. */
export function isHeld(row: Pick<JobRow, "id" | "beat_at" | "holder">, now = Date.now()): boolean {
  return !!row.holder && (stepping.has(row.id) || now - time(row.beat_at) < JOB_QUIET_MS);
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

export function toJob(row: JobRow, now = Date.now()): AIJob {
  const held = isHeld(row, now);
  const paused = (row.status === "running" || row.status === "queued") && !held;
  return {
    id: row.id,
    module: row.module,
    fileId: row.file_id,
    title: row.title,
    request: row.request,
    status: paused ? "paused" : row.status,
    context: row.context,
    live: row.live ?? {},
    holder: held ? row.holder : null,
    resumable: row.has_state,
    outcome: row.outcome ? { did: row.outcome.did, count: row.outcome.count, file: row.outcome.file ?? null, undo: row.outcome.undo } : null,
    seen: !!row.seen_at,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export interface Limits {
  pool: number | null;
  bucket: number | null;
}

const positive = (v: unknown) => {
  const n = Number(v);
  return v !== null && v !== undefined && Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};

/** The admin's pool and bucket, each falling back as the design says: the pool to the model's context, the bucket to the pool. */
export async function jobLimits(modelTokens: () => Promise<number | null>): Promise<Limits & { setPool: number | null; setBucket: number | null }> {
  const setPool = positive(await getSetting<number>("ai_jobs_pool"));
  const setBucket = positive(await getSetting<number>("ai_jobs_bucket"));
  const pool = setPool ?? (await modelTokens());
  return { pool, bucket: setBucket ?? pool, setPool, setBucket };
}

const reserve = (row: Pick<JobRow, "context">) => Math.max(JOB_MIN_RESERVE, row.context);

/** Tasks that count against the pool right now, and those waiting to start, oldest first. Quiet tabs count for neither. */
async function activeRows(): Promise<{ running: JobRow[]; queued: JobRow[] }> {
  const rows = await db.query<JobRow>(`select ${JOB_COLUMNS} from ai_jobs where status in ('running', 'queued') order by queued_at, id`);
  const now = Date.now();
  const live = rows.filter((r) => isHeld(r, now));
  return { running: live.filter((r) => r.status === "running"), queued: live.filter((r) => r.status === "queued") };
}

export async function gauges(userId: string, limits: Limits): Promise<{ bucket: AIContextGauge; pool: AIContextGauge }> {
  const { running, queued } = await activeRows();
  const mine = running.filter((r) => r.user_id === userId);
  return {
    bucket: { used: mine.reduce((n, r) => n + reserve(r), 0), limit: limits.bucket, running: mine.length, queued: queued.filter((r) => r.user_id === userId).length },
    pool: { used: running.reduce((n, r) => n + reserve(r), 0), limit: limits.pool, running: running.length, queued: queued.length },
  };
}

// Two tabs asking at once must not both take the last room: admission runs one at a time.
let lock: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = lock.then(fn, fn);
  lock = next.catch(() => {});
  return next;
}

/** Starts every waiting task that now fits, and says whether the given one is running. */
export function runAdmission(jobId: string, limits: Limits): Promise<boolean> {
  return serial(async () => {
    const { running, queued } = await activeRows();
    const pick = (r: JobRow) => ({ id: r.id, userId: r.user_id, tokens: r.context });
    const started = admit(running.map(pick), queued.map(pick), limits);
    if (started.size) await db.query("update ai_jobs set status = 'running', updated_at = now() where status = 'queued' and id = any($1)", [[...started]]);
    if (started.has(jobId)) return true;
    const rows = await db.query<{ status: string }>("select status from ai_jobs where id = $1", [jobId]);
    return rows[0]?.status === "running";
  });
}

/**
 * Finished tasks stay a week as a record of what was done; what they saved for Resume goes after a day, as it is large.
 * Tasks whose tab went away a day ago are dropped, and so are cleared ones once "Put back" is no longer on offer.
 */
export async function sweepJobs(): Promise<void> {
  await db.query(
    `delete from ai_jobs where cleared_at < now() - interval '1 hour'
       or (status in ('done', 'failed', 'stopped') and updated_at < now() - $1::integer * interval '1 second')
       or (status not in ('done', 'failed', 'stopped') and updated_at < now() - interval '24 hours' and (status not in ('running', 'queued') or beat_at < now() - interval '24 hours'))`,
    [JOB_KEEP_MS / 1000],
  );
  await db.query("update ai_jobs set state = null where state is not null and status in ('done', 'failed', 'stopped') and updated_at < now() - interval '24 hours'");
}
