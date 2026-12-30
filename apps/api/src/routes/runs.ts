import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { addonChoice } from "../addons";
import { MAX_ATTACHED, MAX_LOOKS_SEVERAL, MAX_BROUGHT } from "@gleamsuite/core";
import { MAX_QUEUED, type RunEvent, type RunRequest, type Verdict } from "@gleamsuite/core/agent";
import { requireAccess } from "../access";
import { looseWord } from "./ai";
import { getCtx, holdLine, notSure, requireUser, sessionOf, stillSignedIn } from "../auth";
import { db } from "../db";
import { appOn, serverRunsOn } from "../jobs";
import { HttpError, rateLimiter } from "../util";

/*
 * Requests to the assistant that the server works on, for whoever asks, watches and answers them: see runner.ts.
 */

const someId = z.string().min(1).max(64);
const text = z.string().max(40_000);
/** Research that goes along. Whether it is this person's is checked where it is read. */
const broughtList = z.array(z.object({ id: someId, title: z.string().max(300), sources: z.number(), fresh: z.boolean() })).max(MAX_BROUGHT);
const queued = z.object({ id: someId, text, now: z.boolean().optional() });

/** What was said before, as the conversation keeps it. It goes to the model as this person's own words, whatever is in it. */
const turn = z.looseObject({
  key: z.string().max(64).optional(),
  ask: z.string().max(60_000),
  said: z.string().max(200_000),
  proposed: z.array(z.string().max(10_000)).max(1_000),
  outcome: z.enum(["applied", "discarded", "pending", "none"]).optional(),
});

/** What was said about a sentence in the fact check. The type keeps it to what the app sends. */
const verdict: z.ZodType<Verdict> = z.union([z.enum(["checked", "wrong"]), z.looseObject({ note: z.string() })]);

const cellNumber = z.number().int().min(0).max(10_000);

const request = z.object({
  key: z.string().min(8).max(64),
  folderId: someId.nullable(),
  file: z.object({
    id: someId,
    here: z.object({
      at: someId.nullable().optional(),
      selection: z.array(z.string().max(100)).max(500).optional(),
      range: z.object({ r1: cellNumber, c1: cellNumber, r2: cellNumber, c2: cellNumber }).nullable().optional(),
    }).optional(),
  }).optional(),
  pictures: z.array(z.string().max(3_000_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)).max(4).optional(),
  title: z.string().max(300),
  page: z.boolean(),
  quick: z.boolean(),
  chat: z.boolean().optional(),
  addon: addonChoice.optional(),
  instruction: z.string().trim().min(1).max(60_000),
  on: z.string().max(80).optional(),
  answering: z.string().max(4_000).nullable(),
  turns: z.array(turn).max(2_000),
  used: z.number().min(0).max(100_000_000),
  refs: z.array(someId).max(MAX_ATTACHED),
  alsoScans: z.array(someId).max(MAX_ATTACHED * 10),
  web: z.boolean(),
  webChoice: z.boolean(),
  discover: z.boolean(),
  depth: z.enum(["quick", "standard", "deep"]),
  verdicts: z.array(z.tuple([z.string().max(4_000), verdict])).max(2_000),
  allowed: z.array(someId).max(1_000),
  opens: z.array(someId).max(1_000).optional(),
  handed: z.enum(["apply", "review"]).nullable(),
  carried: z.object({ open: z.boolean().optional(), loose: z.array(looseWord).max(400).optional(), uses: z.array(someId).max(20).optional() }).optional(),
  autoApply: z.boolean(),
  research: someId.nullable(),
  keep: z.boolean(),
  brought: broughtList,
  person: z.object({ language: z.string().regex(/^[a-z]{2,3}$/), zone: z.string().max(100).refine(knownZone, "is not a time zone"), miles: z.boolean() }),
  continue: someId.optional(),
  previous: someId.optional(),
  queue: z.array(queued).max(MAX_QUEUED).optional(),
});
function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const word = z.discriminatedUnion("say", [
  z.object({ say: z.literal("message"), id: someId, text: text.trim().min(1), now: z.boolean(), refs: z.array(someId).max(MAX_ATTACHED).optional(), brought: broughtList.optional() }),
  z.object({ say: z.literal("unqueue"), id: someId }),
  z.object({ say: z.literal("enough") }),
  z.object({ say: z.literal("open"), files: z.array(someId).min(1).max(1_000), yes: z.boolean() }),
  z.object({ say: z.literal("run"), ids: z.array(someId).min(1).max(MAX_LOOKS_SEVERAL), yes: z.boolean() }),
  z.object({ say: z.literal("search"), choice: z.enum(["with", "without", "skip"]) }),
  z.object({ say: z.literal("where"), point: z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).optional(), town: z.string().trim().min(1).max(120).optional() }),
]);

/** A watcher is told this often that the connection stands; it is also when its sign-in is looked at again. */
const PING_MS = 20_000;
/**
 * WebKit may hand over only the first part of what came in, and the rest not before something else arrives. So when
 * nothing follows an event, a few empty lines do: otherwise the last word of a run could wait for the next ping.
 */
const NUDGES_MS = [60, 250, 1_000];
/** How often a run that does not work here at the moment is looked at. */
const LOOK_MS = 1_500;
/** What a slow connection may have waiting before it is dropped: it comes back for all there is to see. */
const BACKLOG = 4 * 1024 * 1024;

const allowAsk = rateLimiter(60, 60_000);

export async function runRoutes(app: FastifyInstance) {
  const runIdOf = (req: { params: unknown }) => (req.params as { id: string }).id;

  /** Asks. The answer comes at once; the work goes on whether or not anyone watches. */
  app.post("/ai/runs", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    if (!(await serverRunsOn()) && !(await appOn())) throw new HttpError(403, "The assistant does not run on the server here. An admin can change that in Settings › AI.");
    if (!allowAsk(user.id)) throw new HttpError(429, "Too many requests in a short time. Wait a minute and try again.");
    const body = request.parse(req.body) as RunRequest;
    if (body.folderId) await requireAccess(ctx, body.folderId, "viewer");
    return app.runner.ask(user.id, ctx.linkIds, body);
  });

  /**
   * What there is to see of a run, then whatever happens, as numbered events. Someone who was away says which number
   * they saw last and gets the rest. It ends when nothing more can happen without the person, or with `once` as soon as
   * they have what there is: a browser has few connections to give, so only what is on screen keeps one.
   */
  app.get("/ai/runs/:id/events", async (req, reply) => {
    const user = await requireUser(req);
    const runId = runIdOf(req);
    const { after, once } = z.object({ after: z.coerce.number().int().min(0).default(0), once: z.enum(["1"]).optional() }).parse(req.query);
    if (!(await app.runner.belongs(user.id, runId))) throw new HttpError(404, "That request is gone");
    reply.hijack();
    const { raw } = reply;
    raw.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", connection: "keep-alive" });
    let last = after;
    let gone = false;
    let wake: () => void = () => {};
    const end = () => {
      gone = true;
      wake();
    };
    raw.on("close", end);
    const letGo = holdLine((await getCtx(req)).session, end);
    const guest = { runId, end, look: () => wake() };
    app.runner.guests.add(guest);
    let nudge: ReturnType<typeof setTimeout> | undefined;
    const nudgeSoon = (i = 0) => {
      clearTimeout(nudge);
      if (i < NUDGES_MS.length) nudge = setTimeout(() => (raw.write(":\n\n"), nudgeSoon(i + 1)), NUDGES_MS[i]);
    };
    const send = (event: RunEvent) => {
      if (gone) return;
      last = event.n;
      raw.write(`data: ${JSON.stringify(event)}\n\n`);
      if (raw.writableLength > BACKLOG) raw.destroy();
      else nudgeSoon();
    };
    const ping = setInterval(() => {
      raw.write(": still here\n\n");
      stillSignedIn(req).then((yes) => yes || end(), () => {});
    }, PING_MS);
    try {
      while (!gone) {
        const run = app.runner.get(runId);
        if (run) {
          const stop = run.watch(last, send);
          if (once) {
            stop();
            break;
          }
          await Promise.race([run.over.then(() => run.lastWords()), new Promise<void>((resolve) => (wake = resolve))]);
          stop();
          // It may go on at another place, or have ended: what is written down says which.
          continue;
        }
        const now = await app.runner.written(runId);
        if (!now) break;
        if (now.n > last) {
          const all = await app.runner.view(runId);
          if (all) send(all);
        }
        if (now.phase === "ended" && now.status !== "asking" && now.status !== "review") {
          send({ n: Math.max(last, now.n), end: true });
          break;
        }
        if (once) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, LOOK_MS);
          wake = () => (clearTimeout(timer), resolve());
        });
      }
    } catch (err) {
      req.log.error(err);
    } finally {
      clearInterval(ping);
      clearTimeout(nudge);
      letGo();
      app.runner.guests.delete(guest);
      if (!raw.writableEnded) raw.end();
    }
  });

  /** The request in a conversation, or in a file, that is still open, for a page that comes back to it. */
  app.get("/ai/runs", async (req) => {
    const user = await requireUser(req);
    const { research, file } = z.object({ research: someId.optional(), file: someId.optional() }).parse(req.query);
    if (file) return { run: await app.runner.openInFile(user.id, file), handed: [] };
    if (!research) return { run: null, handed: [] };
    const [run, handed] = await Promise.all([app.runner.openIn(user.id, research), app.runner.handedIn(user.id, research)]);
    return { run, handed };
  });

  /** The file as it was when the request began: what is proposed counts by it, so a preview is drawn from it. */
  app.get("/ai/runs/:id/file", async (req, reply) => {
    const user = await requireUser(req);
    const [base] = await db.query<{ file_id: string; state: Uint8Array }>("select f.file_id, f.state from ai_run_files f join ai_runs r on r.id = f.run_id where r.id = $1 and r.user_id = $2", [runIdOf(req), user.id]);
    if (!base) throw new HttpError(404, "What was proposed is not there any more");
    await requireAccess(await getCtx(req), base.file_id, "viewer");
    return reply.header("content-type", "application/octet-stream").header("cache-control", "no-store").send(Buffer.from(base.state));
  });

  /** Which conversation a run belongs to, to open it in. */
  app.get("/ai/runs/:id", async (req) => {
    const user = await requireUser(req);
    if (!(await app.runner.belongs(user.id, runIdOf(req)))) throw new HttpError(404, "That request is gone");
    const all = await app.runner.view(runIdOf(req));
    if (!all) throw new HttpError(404, "That request is gone");
    const { job, research, folderId, page, quick, chat, file, from } = all.state;
    return { job, research, folderId, page, quick, chat, file, from };
  });

  /**
   * The person had its end, or what it waits for, on their screen: no device needs to tell them. Only `told` of it in
   * passing, they are not told again, and may still get to it later.
   */
  app.post("/ai/runs/:id/seen", async (req) => {
    const user = await requireUser(req);
    const { told } = z.object({ told: z.boolean().optional() }).parse(req.body ?? {});
    await db.query(`update ai_runs set told_at = coalesce(told_at, now())${told ? "" : ", looked_at = coalesce(looked_at, now())"} where id = $1 and user_id = $2 and phase = 'ended'`, [runIdOf(req), user.id]);
    return { ok: true };
  });

  app.post("/ai/runs/:id/handoffs", async (req) => {
    const user = await requireUser(req);
    return { handoffs: await app.runner.takeHandoffs(user.id, runIdOf(req)) };
  });

  /** Something for a run on its way: a message, or the answer to what it asks before it can go on. */
  app.post("/ai/runs/:id/say", async (req) => {
    const user = await requireUser(req);
    const said = word.parse(req.body);
    if (said.say === "run") {
      // A yes comes from the person's own hand, and what can do real harm wants to know that it is theirs.
      if ((await getCtx(req)).run) throw new HttpError(403, "The assistant cannot do that.");
      const sure = !!(await sessionOf(req))?.sure;
      if (said.yes && !sure && (await app.runner.wantsSure(user.id, runIdOf(req)))) throw notSure();
      await app.runner.say(user.id, runIdOf(req), { ...said, sure });
      return { ok: true };
    }
    await app.runner.say(user.id, runIdOf(req), said);
    return { ok: true };
  });

  /** Answers the question a run ended with. The answer is a run of its own. */
  app.post("/ai/runs/:id/answer", async (req) => {
    const user = await requireUser(req);
    const body = z.object({ text: text.trim().min(1) }).parse(req.body);
    return { id: await app.runner.reply(user.id, runIdOf(req), body.text) };
  });

  /** Makes the changes a run proposed, or discards them. */
  app.post("/ai/runs/:id/decide", async (req) => {
    const user = await requireUser(req);
    const { apply } = z.object({ apply: z.boolean() }).parse(req.body);
    await app.runner.decide(user.id, runIdOf(req), apply);
    return { ok: true };
  });

  app.post("/ai/runs/:id/stop", async (req) => {
    const user = await requireUser(req);
    await app.runner.stop(user.id, runIdOf(req));
    return { ok: true };
  });
}
