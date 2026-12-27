import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomInt } from "node:crypto";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { deviceOf, type Passkey } from "@gleamsuite/core";
import { createSession, getCtx, notSure, requireUser, sessionOf, type Session } from "../auth";
import { db } from "../db";
import { askPasskey, checkPasskey, home, offerPasskey, savePasskey } from "../passkeys";
import { HttpError, id, rateLimiter, sha256, verifyPassword } from "../util";

/*
 * Showing who one is: to unlock a device, to sign in, and before something that changes how one signs in. With a
 * passkey (Face ID), with the password, and on a new phone with a code from a computer that is signed in.
 */

const b64 = (most: number) => z.string().min(1).max(most).regex(/^[\w-]+$/);
/** The answer of a browser. What is in it is checked by the library; here only that it is no more than it should be. */
const base = { id: b64(1_400), rawId: b64(1_400), type: z.literal("public-key"), clientExtensionResults: z.record(z.string(), z.unknown()), authenticatorAttachment: z.string().max(40).optional() };
const signed = z.object({ ...base, response: z.object({ clientDataJSON: b64(4_000), authenticatorData: b64(4_000), signature: b64(8_000), userHandle: b64(400).nullish().transform((v) => v ?? undefined) }) });
const created = z.object({
  ...base,
  response: z.object({ clientDataJSON: b64(4_000), attestationObject: b64(60_000), authenticatorData: b64(20_000).optional(), transports: z.array(z.string().max(40)).max(10).optional(), publicKeyAlgorithm: z.number().optional(), publicKey: b64(20_000).nullish().transform((v) => v ?? undefined) }),
});
const proof = z.union([z.object({ passkey: signed }), z.object({ password: z.string().max(200) })]);

const MIN = 60 * 1000;
/* Someone who switches apps a lot unlocks a lot. Only tries that fail count for them; those of someone guessing stay counted. */
const allowAsk = rateLimiter(60, 10 * MIN);
const allowProof = rateLimiter(10, 10 * MIN);
const allowSignIn = rateLimiter(20, 10 * MIN);
const allowCode = rateLimiter(10, 10 * MIN);
/** Whoever guesses may come from many addresses. Far too few for the billions of codes there are, and too many to keep others out by. */
const allowCodes = rateLimiter(5_000, 10 * MIN);
const tooMany = () => new HttpError(429, "Too many attempts. Try again in a few minutes.");

/** Nothing that looks like something else, and no vowels, so that it makes no words. */
const LETTERS = "23456789BCDFGHJKMNPQRSTVWXZ";
const CODE_FOR = "5 minutes";
const makeCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const agentOf = (req: FastifyRequest) => String(req.headers["user-agent"] ?? "").slice(0, 500);

export async function passkeyRoutes(app: FastifyInstance) {
  /** The device, locked or not. */
  const device = async (req: FastifyRequest): Promise<Session> => {
    const s = await sessionOf(req);
    if (!s) throw new HttpError(401, "Not signed in");
    return s;
  };
  const here = async (req: FastifyRequest, sure = false) => {
    const user = await requireUser(req);
    if (!(await getCtx(req)).session) throw new HttpError(403, "Only a signed-in device can do that");
    const s = await device(req);
    if (sure && !s.sure) throw notSure();
    return { user, session: s.id };
  };
  const prove = async (req: FastifyRequest, s: Session, purpose: "unlock" | "confirm") => {
    const body = proof.parse(req.body);
    if ("passkey" in body) {
      if (!allowSignIn(`prove:${s.id}`)) throw tooMany();
      await checkPasskey(purpose, s.id, s.userId, body.passkey as AuthenticationResponseJSON);
      allowSignIn.back(`prove:${s.id}`);
      allowAsk.back(`ask:${s.id}`);
      return;
    }
    // The same number of tries whichever of the person's devices they come from.
    if (!allowProof(`password:${s.userId}`)) throw tooMany();
    const [row] = await db.query<{ password_hash: string }>("select password_hash from users where id = $1", [s.userId]);
    if (!(await verifyPassword(body.password, row?.password_hash ?? null))) throw new HttpError(401, "Wrong password");
    allowProof.back(`password:${s.userId}`);
  };

  /** What a locked device may know: that it is, and how it can be opened. */
  app.get("/auth/lock", async (req) => {
    const s = await device(req);
    const [row] = await db.query<{ n: number }>("select count(*)::int as n from passkeys where user_id = $1", [s.userId]);
    return { locked: s.locked, after: s.lockAfter, passkeys: row!.n > 0, origin: home().origin };
  });

  app.post("/auth/unlock", async (req) => {
    const s = await device(req);
    await prove(req, s, "unlock");
    // Being let in is not yet a reason to let someone take the lock off: for that they are asked again.
    await db.query("update sessions set locked_at = null, away_at = null, used_at = now(), front_at = now(), seen_at = now(), sure_at = null where id = $1", [s.id]);
    return { ok: true };
  });

  /** Before a change to how someone signs in. */
  app.post("/auth/confirm", async (req) => {
    const { session } = await here(req);
    await prove(req, await device(req), "confirm");
    await db.query("update sessions set sure_at = now(), used_at = now() where id = $1", [session]);
    return { ok: true };
  });

  /** Whether they did so a moment ago. Asked before something that has to be sure, so that the question comes in its place. */
  app.post("/auth/sure", async (req) => {
    await here(req, true);
    return { ok: true };
  });

  /* ---------------- passkeys ---------------- */

  app.post("/auth/passkeys/ask", async (req) => {
    const { to } = z.object({ to: z.enum(["signin", "unlock", "confirm"]) }).parse(req.body);
    const s = to === "signin" ? null : await device(req);
    if (!allowAsk(`ask:${s?.id ?? req.ip}`)) throw tooMany();
    if (!s) return askPasskey("signin", null, null);
    return askPasskey(to, s.id, s.userId);
  });

  app.post("/auth/passkeys/signin", async (req, reply) => {
    const { passkey, app: isApp } = z.object({ passkey: signed, app: z.boolean().optional() }).parse(req.body);
    if (!allowSignIn(`signin:${req.ip}`)) throw tooMany();
    const userId = await checkPasskey("signin", null, null, passkey as AuthenticationResponseJSON);
    const [user] = await db.query("select disabled_at from users where id = $1", [userId]);
    if (!user || user.disabled_at) throw new HttpError(403, "This account has been deactivated. Ask a workspace admin.");
    await createSession(req, reply, userId, { app: isApp });
    return { ok: true };
  });

  app.get("/auth/passkeys", async (req): Promise<{ origin: string; passkeys: Passkey[] }> => {
    const { user } = await here(req);
    const rows = await db.query("select id, name, synced, created_at, used_at from passkeys where user_id = $1 order by created_at", [user.id]);
    return {
      origin: home().origin,
      passkeys: rows.map((r) => ({ id: r.id, name: r.name, synced: r.synced, createdAt: new Date(r.created_at).toISOString(), usedAt: r.used_at ? new Date(r.used_at).toISOString() : null })),
    };
  });

  app.post("/auth/passkeys/new", async (req) => {
    const { user, session } = await here(req, true);
    return offerPasskey(user, session);
  });

  app.post("/auth/passkeys", async (req) => {
    const { user, session } = await here(req, true);
    const body = z.object({ passkey: created }).parse(req.body);
    return { id: await savePasskey(user.id, session, body.passkey as RegistrationResponseJSON, agentOf(req)) };
  });

  app.patch("/auth/passkeys/:id", async (req) => {
    const { user } = await here(req);
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const rows = await db.query("update passkeys set name = $3 where id = $1 and user_id = $2 returning id", [(req.params as { id: string }).id, user.id, name]);
    if (!rows.length) throw new HttpError(404, "That passkey is gone already");
    return { ok: true };
  });

  app.delete("/auth/passkeys/:id", async (req) => {
    const { user } = await here(req, true);
    await db.query("delete from passkeys where id = $1 and user_id = $2", [(req.params as { id: string }).id, user.id]);
    return { ok: true };
  });

  /* ---------------- a code for another device ---------------- */

  /** Shown on a computer that is signed in. It works once, and only after the computer has agreed to who uses it. */
  app.post("/auth/code", async (req) => {
    const { user, session } = await here(req, true);
    const code = makeCode();
    const one = id();
    await db.query("delete from device_codes where session_id = $1 or expires_at < now()", [session]);
    const [row] = await db.query<{ expires_at: Date }>("insert into device_codes (id, user_id, session_id, code_hash, expires_at) values ($1, $2, $3, $4, now() + $5::interval) returning expires_at", [
      one, user.id, session, sha256(code), CODE_FOR,
    ]);
    return { id: one, code, until: new Date(row!.expires_at).toISOString() };
  });

  const oneOf = (req: FastifyRequest) => (req.params as { id: string }).id;
  app.get("/auth/code/:id", async (req) => {
    const { session } = await here(req);
    const [row] = await db.query("select device, browser, agreed, wait_hash is not null as used, expires_at > now() as open from device_codes where id = $1 and session_id = $2", [oneOf(req), session]);
    if (!row) return { state: "done" };
    if (!row.open) return { state: "over" };
    return { state: row.agreed ? "agreed" : row.used ? "asks" : "open", device: row.device, browser: row.browser };
  });

  app.post("/auth/code/:id", async (req) => {
    const { session } = await here(req);
    const { agree } = z.object({ agree: z.boolean() }).parse(req.body);
    const rows = agree
      ? await db.query("update device_codes set agreed = true where id = $1 and session_id = $2 and wait_hash is not null and expires_at > now() returning id", [oneOf(req), session])
      : await db.query("delete from device_codes where id = $1 and session_id = $2 returning id", [oneOf(req), session]);
    if (!rows.length) throw new HttpError(410, "That code is no longer valid. Make a new one.");
    return { ok: true };
  });

  /** The phone types the code. It gets a secret of its own to wait with: the code alone is of no use from now on. */
  app.post("/auth/code/use", async (req) => {
    const { code } = z.object({ code: z.string().max(40) }).parse(req.body);
    if (!allowCode(`code:${req.ip}`) || !allowCodes("all")) throw tooMany();
    const wait = id(32);
    const { name, browser } = deviceOf(agentOf(req));
    const rows = await db.query("update device_codes set wait_hash = $2, device = $3, browser = $4 where code_hash = $1 and wait_hash is null and expires_at > now() returning id", [
      sha256(code.toUpperCase().replace(/[^A-Z0-9]/g, "")), sha256(wait), name, browser,
    ]);
    if (!rows.length) throw new HttpError(400, "That code is not right, or no longer valid.");
    return { wait };
  });

  app.post("/auth/code/wait", async (req, reply) => {
    const body = z.object({ wait: z.string().max(100), app: z.boolean().optional() }).parse(req.body);
    const [row] = await db.query("select c.user_id, c.agreed, c.expires_at > now() as open, u.disabled_at from device_codes c join users u on u.id = c.user_id where c.wait_hash = $1", [sha256(body.wait)]);
    if (!row?.open || row.disabled_at) throw new HttpError(410, "This was not agreed to on the computer. Make a new code there.");
    if (!row.agreed) return { ok: false };
    const mine = await db.query("delete from device_codes where wait_hash = $1 and agreed returning id", [sha256(body.wait)]);
    if (!mine.length) throw new HttpError(410, "That code is no longer valid.");
    await createSession(req, reply, row.user_id, { app: body.app });
    return { ok: true };
  });
}
