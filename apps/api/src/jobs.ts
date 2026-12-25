import { JOB_DID_MAX, JOB_KEEP_MS, JOB_MIN_RESERVE, JOB_QUIET_MS, admit, type AIContextGauge, type AIJob, type AIJobLive, type AIJobOutcome, type AIJobStatus, type AIModule } from "@gleamsuite/core";
import { db, getSetting, type Query } from "./db";

/**
 * Background AI tasks, kept in `ai_jobs`. The work itself runs in a browser tab, or on this server (runner.ts); this keeps what the
 * holder reports, so the list is the same on every device, and decides which tasks may start so the model is not swamped.
 */

/** Who holds a task that runs on a server. */
export const SERVER_HOLDER = "server:";
/** The admin's choice of where requests in Drive and Re:Search run. */
export const serverRunsOn = async () => (await getSetting<boolean>("ai_server_runs")) === true;
/** Whether the phone app may be used. Its requests always run on the server. */
export const appOn = async () => (await getSetting<boolean>("phone_app")) === true;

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
  /** The latest run of this task on the server, when it ran here. */
  run_id: string | null;
}

export const JOB_COLUMNS =
  "id, user_id, module, file_id, title, request, status, context, live, (state is not null) as has_state, holder, stop_requested, answer, beat_at, queued_at, created_at, updated_at, outcome, seen_at, (select r.id from ai_runs r where r.job_id = ai_jobs.id order by r.created_at desc, r.id limit 1) as run_id";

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
    run: row.run_id ?? null,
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
 * Tasks whose tab went away a day ago are dropped (what waits on the person in a run of the server's stays a week), and so are cleared ones once "Put back" is no longer on offer.
 */
export async function sweepJobs(): Promise<void> {
  await db.query(
    `delete from ai_jobs where cleared_at < now() - interval '1 hour'
       or (status in ('done', 'failed', 'stopped') and updated_at < now() - $1::integer * interval '1 second')
       or (status not in ('done', 'failed', 'stopped') and updated_at < now() - (case when holder like '${SERVER_HOLDER}%' then interval '7 days' else interval '24 hours' end) and (status not in ('running', 'queued') or beat_at < now() - interval '24 hours'))`,
    [JOB_KEEP_MS / 1000],
  );
  // What a run went by goes with it; what there is to see of it stays as long as the task.
  await db.query("update ai_runs set snapshot = null, extra = null where snapshot is not null and phase = 'ended' and updated_at < now() - interval '24 hours'");
  await db.query("delete from ai_run_files f using ai_runs r where r.id = f.run_id and r.phase = 'ended' and coalesce(jsonb_array_length(r.view->'staged'), 0) = 0");
  await db.query("update ai_jobs set state = null where state is not null and status in ('done', 'failed', 'stopped') and updated_at < now() - interval '24 hours'");
}

/** Notes what a task changed. A second round of changes in the same task adds to the first. */
export async function addOutcome(query: Query, jobId: string, made: { did: string[]; file?: AIJobOutcome["file"]; steps: unknown[] | null }): Promise<void> {
  const [row] = await query<{ outcome: StoredOutcome | null }>("select outcome from ai_jobs where id = $1", [jobId]);
  if (!row) return;
  const before = row.outcome?.undo === "done" ? null : row.outcome;
  const steps = made.steps || before?.steps ? [...(made.steps ?? []), ...(before?.steps ?? [])] : null;
  const next: StoredOutcome = {
    did: [...(before?.did ?? []), ...made.did.map((d) => (d.length > 300 ? `${d.slice(0, 299)}…` : d))].slice(0, JOB_DID_MAX),
    count: (before?.count ?? 0) + made.did.length,
    file: before ? null : (made.file ?? null),
    undo: steps?.length ? "ready" : null,
    steps: steps?.length ? steps : null,
    at: new Date().toISOString(),
  };
  await query("update ai_jobs set outcome = $2::jsonb where id = $1", [jobId, JSON.stringify(next)]);
}
