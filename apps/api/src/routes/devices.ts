import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Device } from "@gleamsuite/core";
import { LOCKED, createSession, cutLines, endSessions, getCtx, isLocked, notSure, renewSession, requireUser, sessionOf } from "../auth";
import { db } from "../db";
import { mailReady } from "../mail";
import { addPushDevice, pushKeys, pushProblem, sendPush, testMessage } from "../push";
import { HttpError, rateLimiter } from "../util";

/*
 * The devices a person is signed in on: whether one is in use, what it gets told, and how it is signed out from afar.
 */

/** A device goes by the start of what it is kept under: enough to tell a person's devices apart, and of no use for signing in. */
const SHORT = 20;
const shortId = z.string().regex(/^[0-9a-f]{20}$/);
/** One window of a browser, by a name it gave itself. */
const page = z.string().max(40).optional();
const allowTest = rateLimiter(10, 10 * 60 * 1000);

const base64url = (bytes: (n: number) => boolean) => z.string().max(200).regex(/^[\w-]+={0,2}$/).refine((v) => bytes(Buffer.from(v, "base64url").length), "is not a key");
const address = z.object({ endpoint: z.string().url().max(2_000), keys: z.object({ p256dh: base64url((n) => n === 65), auth: base64url((n) => n >= 16) }) });

export async function deviceRoutes(app: FastifyInstance) {
  const here = async (req: FastifyRequest) => {
    const user = await requireUser(req);
    const { session } = await getCtx(req);
    // A run of the assistant is no device.
    if (!session) throw new HttpError(403, "Only a signed-in device can do that");
    return { user, session };
  };

  /**
   * The app in front says that it is, and whether it was touched since. Being in front keeps notifications away from it;
   * only real use keeps it unlocked. A device that locked hears so here.
   */
  app.post("/auth/use", async (req) => {
    const s = await sessionOf(req);
    if (!s) throw new HttpError(401, "Not signed in");
    const body = z.object({ touched: z.boolean().optional(), page }).parse(req.body ?? {});
    const rows = await db.query(
      `update sessions s set front_at = now(), front_page = $2, seen_at = now(), away_at = null${body.touched ? ", used_at = now()" : ""} where id = $1 and not ${LOCKED} returning id`,
      [s.id, body.page ?? null],
    );
    if (!rows.length) throw isLocked();
    return { ok: true };
  });

  /** It went out of sight: the time until it locks counts from here. A window that another one has taken over from says nothing any more. */
  app.post("/auth/away", async (req) => {
    const s = await sessionOf(req);
    const body = z.object({ page }).parse(req.body ?? {});
    // One that has locked in the meantime stays locked: a word that comes late does not start its time anew.
    if (s) await db.query(`update sessions s set front_at = null, away_at = coalesce(away_at, now()) where s.id = $1 and front_page is not distinct from $2 and not ${LOCKED}`, [s.id, body.page ?? null]);
    return { ok: true };
  });

  /**
   * The app was opened from the home screen. On an iPhone it starts with the browser's sign-in, but keeps its own from
   * then on: `apart` gives it a session of its own, with its own lock and its own line in the list of devices.
   */
  app.post("/auth/app", async (req, reply) => {
    const { user, session } = await here(req);
    const { apart } = z.object({ apart: z.boolean() }).parse(req.body);
    const now = await sessionOf(req);
    if (!now) throw new HttpError(401, "Not signed in");
    if (!now.app && apart) await createSession(req, reply, user.id, { app: true, from: session });
    else {
      if (!now.app) await db.query("update sessions set app = true where id = $1", [session]);
      await renewSession(req, reply);
    }
    return { ok: true };
  });

  app.get("/auth/devices", async (req): Promise<{ devices: Device[] }> => {
    const { user, session } = await here(req);
    const rows = await db.query(
      `select s.id, s.device, s.browser, s.app, s.created_at, s.seen_at, s.lock_after, p.detail, me.made_from = s.id as source
       from sessions s left join push_devices p on p.session_id = s.id left join sessions me on me.id = $2
       where s.user_id = $1 and s.expires_at > now() order by s.id = $2 desc, s.seen_at desc limit 100`,
      [user.id, session],
    );
    return {
      devices: rows.map((r) => ({
        id: r.id.slice(0, SHORT), name: r.device ?? "Unknown device", browser: r.app ? "" : (r.browser ?? ""), app: r.app, current: r.id === session, ...(r.source ? { source: true } : {}),
        createdAt: new Date(r.created_at).toISOString(), seenAt: new Date(r.seen_at).toISOString(), lock: r.lock_after, push: r.detail === null ? null : { detail: r.detail },
      })),
    };
  });

  /** Signs a device out, such as a phone that was lost: its sign-in, its notifications and what it has open end at once. */
  app.delete("/auth/devices/:id", async (req) => {
    const { user } = await here(req);
    const id = shortId.parse((req.params as { id: string }).id);
    if (!(await endSessions(`user_id = $1 and left(id, ${SHORT}) = $2`, [user.id, id]))) throw new HttpError(404, "That device is signed out already");
    return { ok: true };
  });

  /* ---------------- the lock ---------------- */

  /**
   * After how many seconds away this device locks; null for never. Making it stricter is always possible. Making it
   * weaker takes the person themselves, and not just their unlocked phone.
   */
  app.put("/auth/lock", async (req) => {
    const { session } = await here(req);
    const { after } = z.object({ after: z.union([z.literal(0), z.literal(60), z.literal(300), z.literal(900), z.literal(3600), z.null()]) }).parse(req.body);
    const now = (await sessionOf(req))!;
    const weaker = now.lockAfter !== null && (after === null || after > now.lockAfter);
    if (weaker && !now.sure) throw notSure();
    await db.query("update sessions set lock_after = $2, locked_at = null, away_at = null, used_at = now(), front_at = now() where id = $1", [session, after]);
    return { after };
  });

  app.post("/auth/lock", async (req) => {
    const { session } = await here(req);
    const rows = await db.query("update sessions set locked_at = now(), sure_at = null where id = $1 and lock_after is not null returning id", [session]);
    if (!rows.length) throw new HttpError(400, "This device has no lock");
    cutLines(session, true);
    return { ok: true };
  });

  /* ---------------- notifications ---------------- */

  const mine = async (session: string) => (await db.query<{ id: string; address: string; detail: boolean; problem: string | null }>("select id, address, detail, problem from push_devices where session_id = $1", [session]))[0];
  const told = (d: Awaited<ReturnType<typeof mine>>) => (d ? { detail: d.detail, ...(d.problem ? { problem: pushProblem(d.problem) } : {}) } : null);

  app.get("/push", async (req) => {
    const { user, session } = await here(req);
    const device = await mine(session);
    return { key: (await pushKeys()).publicKey, device: session.slice(0, SHORT), here: told(device), mail: { ready: await mailReady(), on: !!user.prefs?.mailTasks } };
  });

  /** This device gets notifications, at the address its browser gave it. Without `detail` it stays as it was chosen before. */
  app.put("/push", async (req) => {
    const { user, session } = await here(req);
    const body = z.object({ address: address.optional(), detail: z.boolean().optional() }).parse(req.body);
    if (body.address) await addPushDevice(user.id, session, body.address, body.detail);
    else if (body.detail !== undefined) await db.query("update push_devices set detail = $2 where session_id = $1", [session, body.detail]);
    return { here: told(await mine(session)) };
  });

  app.delete("/push", async (req) => {
    const { session } = await here(req);
    await db.query("delete from push_devices where session_id = $1", [session]);
    return { here: null };
  });

  /** Another device gets no notifications any more. It stays signed in. */
  app.delete("/push/:id", async (req) => {
    const { user } = await here(req);
    const id = shortId.parse((req.params as { id: string }).id);
    await db.query(`delete from push_devices where user_id = $1 and left(session_id, ${SHORT}) = $2`, [user.id, id]);
    return { ok: true };
  });

  app.post("/push/test", async (req) => {
    const { user, session } = await here(req);
    if (!allowTest(user.id)) throw new HttpError(429, "That is enough tests for now. Try again in a few minutes.");
    const device = await mine(session);
    if (!device) throw new HttpError(400, "Notifications are off on this device");
    let arrived: boolean;
    try {
      arrived = await sendPush(device, testMessage());
    } catch (err) {
      const { statusCode, message } = err as Error & { statusCode?: number };
      req.log.warn({ status: statusCode, reason: message }, "a test notification could not be delivered");
      throw new HttpError(502, pushProblem(statusCode === undefined ? "away" : String(statusCode)));
    }
    if (!arrived) throw new HttpError(410, "This phone's address for notifications is no longer valid. Switch them off and on again.");
    return { ok: true };
  });
}
