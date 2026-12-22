import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { JOB_DID_MAX, JOB_MIN_RESERVE, JOB_STATE_LIMIT, jobRequestLine, type AIJobList, type AIJobPulse } from "@gleamsuite/core";
import { getCtx, requireAdmin, requireUser } from "../auth";
import { requireAccess } from "../access";
import { db, setSetting, deleteSetting } from "../db";
import { HttpError, id } from "../util";
import { JOB_COLUMNS, gauges, isHeld, jobLimits, runAdmission, sweepJobs, toJob, type JobRow, type StoredOutcome } from "../jobs";
import { modelContextTokens } from "./ai";

const holder = z.string().min(8).max(64);
const tokens = z.number().int().min(0).max(100_000_000);

const live = z
  .object({
    phase: z.string().max(80).optional(),
    thought: z.string().max(300).optional(),
    rate: z.number().min(0).max(100_000).nullable().optional(),
    question: z.object({ text: z.string().max(2000), options: z.array(z.string().max(300)).max(4) }).nullable().optional(),
    staged: z.number().int().min(0).max(10_000).optional(),
    seconds: z.number().int().min(0).max(10_000_000).optional(),
    window: z.number().int().min(0).max(100_000_000).nullable().optional(),
    held: z.enum(["web", "always"]).nullable().optional(),
  })
  .strict();

/** What the tab may say a task became. Running is the server's to give, through admission. */
const reported = z.enum(["asking", "review", "done", "failed", "stopped"]);

/** The steps that may take a task's changes back: none of them makes a file or deletes one for good. */
const fileId = z.string().min(1).max(64);
const undoStep = z.discriminatedUnion("op", [
  z.object({ op: z.literal("trash"), id: fileId }),
  z.object({ op: z.literal("restore"), id: fileId }),
  z.object({ op: z.literal("move"), id: fileId, parent: fileId.nullable() }),
  z.object({ op: z.literal("rename"), id: fileId, name: z.string().max(300) }),
  z.object({ op: z.literal("star"), id: fileId, on: z.boolean() }),
  z.object({ op: z.literal("revert"), id: fileId, version: z.string().max(64) }),
]);

const jobIds = z.array(z.string().max(64)).min(1).max(200);

const limits = () => jobLimits(modelContextTokens);

async function own(userId: string, jobId: string): Promise<JobRow> {
  const rows = await db.query<JobRow>(`select ${JOB_COLUMNS} from ai_jobs where id = $1 and user_id = $2`, [jobId, userId]);
  if (!rows[0]) throw new HttpError(404, "That task is gone");
  return rows[0];
}

export async function jobRoutes(app: FastifyInstance) {
  app.get("/ai/jobs", async (req): Promise<AIJobList> => {
    const user = await requireUser(req);
    await sweepJobs();
    const rows = await db.query<JobRow>(`select ${JOB_COLUMNS} from ai_jobs where user_id = $1 and cleared_at is null
       order by (status in ('done', 'failed', 'stopped')), created_at desc limit 100`, [user.id]);
    const l = await limits();
    const g = await gauges(user.id, l);
    return { jobs: rows.map((r) => toJob(r)), bucket: g.bucket, ...(user.isAdmin ? { pool: g.pool } : {}) };
  });

  /** A new task, or the next request in a task that asked a question. Says whether it may run now. */
  app.post("/ai/jobs", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const body = z
      .object({
        module: z.enum(["docs", "sheets", "slides", "drive"]),
        fileId: z.string().max(64).nullable(),
        title: z.string().max(300),
        request: z.string().max(40_000),
        reserve: tokens.optional(),
        holder,
        continue: z.string().max(64).optional(),
      })
      .parse(req.body);
    if (body.fileId) await requireAccess(ctx, body.fileId, body.module === "drive" ? "viewer" : "editor");
    const reserve = Math.max(JOB_MIN_RESERVE, body.reserve ?? 0);
    let jobId: string | null = null;
    if (body.continue) {
      const rows = await db.query<{ id: string }>(
        `update ai_jobs set status = 'queued', holder = $3, beat_at = now(), queued_at = now(), updated_at = now(), stop_requested = false, answer = null, seen_at = null, cleared_at = null,
           context = greatest(context, $4), live = '{}'::jsonb
         where id = $1 and user_id = $2 and status not in ('running', 'queued') returning id`,
        [body.continue, user.id, body.holder, reserve],
      );
      jobId = rows[0]?.id ?? null;
    }
    if (!jobId) {
      jobId = id();
      await db.query(
        "insert into ai_jobs (id, user_id, module, file_id, title, request, status, context, holder) values ($1,$2,$3,$4,$5,$6,'queued',$7,$8)",
        [jobId, user.id, body.module, body.fileId, body.title.trim() || "Untitled", jobRequestLine(body.request) || "A request", reserve, body.holder],
      );
    }
    const admitted = await runAdmission(jobId, await limits());
    return { id: jobId, admitted };
  });

  /** A waiting task asks again. Also counts as a heartbeat. */
  app.post("/ai/jobs/:id/admit", async (req) => {
    const user = await requireUser(req);
    const { holder: h } = z.object({ holder }).parse(req.body);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.holder !== h) return { admitted: false, lost: true };
    if (row.stop_requested) return { admitted: false, stop: true };
    await db.query("update ai_jobs set beat_at = now() where id = $1", [row.id]);
    if (row.status === "running") return { admitted: true };
    if (row.status !== "queued") return { admitted: false, stop: true };
    return { admitted: await runAdmission(row.id, await limits()) };
  });

  /** The tab running a task reports and saves. The reply tells it what others asked for. */
  app.patch("/ai/jobs/:id", { bodyLimit: JOB_STATE_LIMIT + 64 * 1024 }, async (req): Promise<AIJobPulse> => {
    const user = await requireUser(req);
    const body = z
      .object({
        holder,
        status: reported.optional(),
        live: live.optional(),
        context: tokens.optional(),
        state: z.unknown().optional(),
        title: z.string().max(300).optional(),
      })
      .parse(req.body);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.holder !== body.holder) return { lost: true };
    const state = body.state === undefined ? undefined : JSON.stringify(body.state);
    if (state && state.length > JOB_STATE_LIMIT) throw new HttpError(413, "The task's saved state is too large");
    const sets = ["beat_at = now()", "updated_at = now()"];
    const params: unknown[] = [row.id];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      sets.push(sql.replace("?", `$${params.length}`));
    };
    if (body.status) add("status = ?", body.status);
    if (body.live) add("live = ?::jsonb", JSON.stringify(body.live));
    if (body.context !== undefined) add("context = ?", body.context);
    if (state !== undefined) add("state = ?::jsonb", state);
    if (body.title?.trim()) add("title = ?", body.title.trim());
    // An answer is handed over once; a stop stays asked for until the task ends.
    const ended = body.status && body.status !== "asking";
    if (row.answer) sets.push("answer = null");
    if (ended) sets.push("stop_requested = false");
    await db.query(`update ai_jobs set ${sets.join(", ")} where id = $1`, params);
    return { ...(row.stop_requested && !ended ? { stop: true } : {}), ...(row.answer ? { answer: row.answer } : {}) };
  });

  /** Resume or take over a task on this device. The tab that had it lets go at its next report. */
  app.post("/ai/jobs/:id/claim", async (req) => {
    const user = await requireUser(req);
    const { holder: h } = z.object({ holder }).parse(req.body);
    const row = await own(user.id, (req.params as { id: string }).id);
    const rows = await db.query<{ state: unknown }>(
      `update ai_jobs set holder = $2, beat_at = now(), stop_requested = false, answer = null,
         status = case when status in ('running', 'queued') then 'stopped' else status end, updated_at = now()
       where id = $1 returning state`,
      [row.id, h],
    );
    return { job: toJob({ ...row, holder: h, beat_at: new Date(), status: row.status === "running" || row.status === "queued" ? "stopped" : row.status }), state: rows[0]?.state ?? null };
  });

  app.post("/ai/jobs/:id/stop", async (req) => {
    const user = await requireUser(req);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.status !== "running" && row.status !== "queued") return { ok: true };
    // A task nobody holds is stopped here; otherwise its tab stops it and reports.
    if (isHeld(row)) await db.query("update ai_jobs set stop_requested = true where id = $1", [row.id]);
    else await db.query("update ai_jobs set status = 'stopped', updated_at = now() where id = $1", [row.id]);
    return { ok: true };
  });

  app.post("/ai/jobs/:id/answer", async (req) => {
    const user = await requireUser(req);
    const { text } = z.object({ text: z.string().trim().min(1).max(4000) }).parse(req.body);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.status !== "asking") throw new HttpError(409, "The assistant is not waiting for an answer");
    if (!isHeld(row)) throw new HttpError(409, "The tab that ran this task is closed. Resume it here to answer.");
    await db.query("update ai_jobs set answer = $2 where id = $1", [row.id, text]);
    return { ok: true };
  });

  /** What a task changed, told once the changes are made. A second round of changes in the same task adds to the first. */
  app.put("/ai/jobs/:id/outcome", async (req) => {
    const user = await requireUser(req);
    const body = z
      .object({
        did: z.array(z.string().max(2000)).max(1000),
        file: z.object({ id: fileId, kind: z.enum(["doc", "sheet", "slides"]), name: z.string().max(300) }).nullable().optional(),
        steps: z.array(undoStep).max(5000).nullable(),
      })
      .parse(req.body);
    const row = await own(user.id, (req.params as { id: string }).id);
    const before = row.outcome?.undo === "done" ? null : row.outcome;
    const steps = body.steps || before?.steps ? [...(body.steps ?? []), ...(before?.steps ?? [])] : null;
    const next: StoredOutcome = {
      did: [...(before?.did ?? []), ...body.did.map((d) => (d.length > 300 ? `${d.slice(0, 299)}…` : d))].slice(0, JOB_DID_MAX),
      count: (before?.count ?? 0) + body.did.length,
      file: before ? null : (body.file ?? null),
      undo: steps?.length ? "ready" : null,
      steps: steps?.length ? steps : null,
      at: new Date().toISOString(),
    };
    await db.query("update ai_jobs set outcome = $2::jsonb where id = $1", [row.id, JSON.stringify(next)]);
    return { ok: true };
  });

  /** The steps that take a task's changes back. The browser runs them, with the person's own access to each file. */
  app.get("/ai/jobs/:id/undo", async (req) => {
    const user = await requireUser(req);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.outcome?.undo !== "ready" || !row.outcome.steps) throw new HttpError(409, "There is nothing to undo any more");
    return { steps: row.outcome.steps, at: row.outcome.at };
  });

  app.post("/ai/jobs/:id/undone", async (req) => {
    const user = await requireUser(req);
    const row = await own(user.id, (req.params as { id: string }).id);
    if (row.outcome) await db.query("update ai_jobs set outcome = $2::jsonb where id = $1", [row.id, JSON.stringify({ ...row.outcome, undo: "done", steps: null })]);
    return { ok: true };
  });

  /** The person has seen how these ended. */
  app.post("/ai/jobs/seen", async (req) => {
    const user = await requireUser(req);
    const { ids } = z.object({ ids: jobIds }).parse(req.body);
    await db.query("update ai_jobs set seen_at = now() where user_id = $1 and id = any($2::text[]) and seen_at is null", [user.id, ids]);
    return { ok: true };
  });

  /** Takes finished tasks off the list, or puts them back. They are deleted later, so a slip can be taken back. */
  app.post("/ai/jobs/clear", async (req) => {
    const user = await requireUser(req);
    const { ids, back } = z.object({ ids: jobIds, back: z.boolean().optional() }).parse(req.body);
    const rows = await db.query<{ id: string }>(
      `update ai_jobs set cleared_at = ${back ? "null" : "now()"}, seen_at = coalesce(seen_at, now())
       where user_id = $1 and id = any($2::text[]) and status not in ('running', 'queued') returning id`,
      [user.id, ids],
    );
    return { cleared: rows.length };
  });

  app.delete("/ai/jobs/:id", async (req) => {
    const user = await requireUser(req);
    const row = await own(user.id, (req.params as { id: string }).id);
    // The tab holding a task may drop it: it knows the task is no longer running there.
    const from = (req.query as { holder?: string }).holder;
    if ((row.status === "running" || row.status === "queued") && isHeld(row) && row.holder !== from) throw new HttpError(409, "Stop the task first");
    await db.query("delete from ai_jobs where id = $1", [row.id]);
    return { ok: true };
  });

  app.get("/settings/ai/jobs", async (req) => {
    await requireAdmin(req);
    const l = await limits();
    return { pool: l.setPool, bucket: l.setBucket, model: await modelContextTokens() };
  });

  app.put("/settings/ai/jobs", async (req) => {
    await requireAdmin(req);
    const body = z.object({ pool: tokens.min(1000).nullable(), bucket: tokens.min(1000).nullable() }).parse(req.body);
    if (body.pool && body.bucket && body.bucket > body.pool) throw new HttpError(400, "A person's bucket cannot be larger than the server's pool");
    for (const [key, v] of [["ai_jobs_pool", body.pool], ["ai_jobs_bucket", body.bucket]] as const) {
      if (v === null) await deleteSetting(key);
      else await setSetting(key, v);
    }
    return { ok: true };
  });
}
