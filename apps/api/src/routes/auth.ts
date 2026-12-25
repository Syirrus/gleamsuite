import { SQUISHES, TEXT_EFFECTS, VOICE_SHAPES, WALLPAPER_PHOTO_NAME, cleanTheme, cleanWallpaper } from "@gleamsuite/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../config";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { db, getSetting, setSetting } from "../db";
import { createSession, destroySession, endSessions, getCtx, notSure, requireUser, sessionOf, toUser } from "../auth";
import { handOverAccount } from "../handover";
import { mailReady, sendMail, sendResetLink } from "../mail";
import { home } from "../passkeys";
import { storage } from "../storage";
import { HttpError, hashPassword, id, rateLimiter, sha256, verifyPassword } from "../util";

const credentials = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

const allowAttempt = rateLimiter(10, 10 * 60 * 1000);
// These do not depend on the caller's address, which a caller can make up.
const allowAccount = rateLimiter(20, 10 * 60 * 1000);
const allowSignups = rateLimiter(40, 60 * 60 * 1000);

/** Whether anyone may create an account: what an admin chose in Settings, else the server's ALLOW_SIGNUP. */
const signupOpen = async () => (await getSetting<{ open?: boolean }>("signup"))?.open ?? config.allowSignup;

const sameText = (a: string, b: string) => {
  const x = Buffer.from(sha256(a));
  const y = Buffer.from(sha256(b));
  return timingSafeEqual(x, y);
};

const MAX_WALLPAPER_BYTES = 6 * 1024 * 1024;

async function storedWallpaper(userId: string) {
  const rows = await db.query("select wallpaper from users where id = $1", [userId]);
  return cleanWallpaper(rows[0]?.wallpaper);
}

export async function authRoutes(app: FastifyInstance) {
  app.get("/auth/status", async () => {
    const rows = await db.query<{ n: number }>("select count(*)::int as n from users");
    const first = (rows[0]?.n ?? 0) === 0;
    return { signupOpen: first || (await signupOpen()), firstUser: first, setupCode: first && !!config.setupCode, mail: await mailReady(), passkeys: home().origin };
  });

  /** Admin: whether people may create their own accounts. */
  app.get("/settings/signup", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    return { open: await signupOpen() };
  });

  app.put("/settings/signup", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const body = z.object({ open: z.boolean() }).parse(req.body);
    await setSetting("signup", { open: body.open });
    return { open: body.open };
  });

  /**
   * Admin: makes an account for someone. With a password, the admin passes it on; without one, the person gets a
   * link by email to choose their own (needs outgoing mail).
   */
  app.post("/users", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const body = z
      .object({
        name: z.string().trim().min(1).max(80),
        email: z.string().trim().toLowerCase().email().max(254),
        password: z.string().min(8, "Use at least 8 characters").max(200).optional(),
      })
      .parse(req.body);
    if (!body.password && !(await mailReady())) throw new HttpError(400, "Outgoing mail is not set up, so no link can be sent. Give the account a password instead.");
    if ((await db.query("select 1 from users where email = $1", [body.email]))[0]) throw new HttpError(409, "An account with that email already exists");
    const userId = id();
    // Without a password the account gets one nobody knows, until the person follows their link.
    const hash = await hashPassword(body.password ?? randomBytes(32).toString("base64url"));
    await db.query("insert into users (id, email, name, password_hash, is_admin, quota_bytes) values ($1, $2, $3, $4, false, $5)", [userId, body.email, body.name, hash, config.defaultQuotaBytes]);
    let invited = false;
    let mailError: string | null = null;
    if (!body.password) {
      try {
        await sendResetLink({ id: userId, email: body.email, name: body.name }, me.name);
        invited = true;
      } catch (err) {
        mailError = (err as Error).message;
      }
    }
    const rows = await db.query("select * from users where id = $1", [userId]);
    return { user: await toUser(rows[0]), invited, mailError };
  });

  app.post("/auth/register", async (req, reply) => {
    const body = credentials.extend({ name: z.string().trim().min(1).max(80), setupCode: z.string().max(200).optional() }).parse(req.body);
    if (!allowAttempt(`register:${req.ip}`) || !allowSignups("all")) throw new HttpError(429, "Too many attempts. Try again later.");
    const count = await db.query<{ n: number }>("select count(*)::int as n from users");
    const first = (count[0]?.n ?? 0) === 0;
    if (!first && !(await signupOpen())) throw new HttpError(403, "Sign-ups are closed for this workspace. Ask a workspace admin for an account.");
    // On a fresh install the first account is the admin: with a setup code set, only whoever installed it can take it.
    if (first && config.setupCode && !sameText(body.setupCode?.trim() ?? "", config.setupCode)) throw new HttpError(403, "The setup code is not right. It is the SETUP_CODE value in the server's settings.");
    const existing = await db.query("select 1 from users where email = $1", [body.email]);
    if (existing.length) throw new HttpError(409, "An account with that email already exists");
    const userId = id();
    // The first account owns the workspace. Decided inside the insert, so two sign-ups at once cannot both get it.
    await db.query(
      `insert into users (id, email, name, password_hash, is_admin, quota_bytes)
       select $1, $2, $3, $4, not exists (select 1 from users), $5`,
      [userId, body.email, body.name, await hashPassword(body.password), config.defaultQuotaBytes],
    );
    await createSession(req, reply, userId);
    const rows = await db.query("select * from users where id = $1", [userId]);
    return { user: await toUser(rows[0]) };
  });

  app.post("/auth/login", async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200), app: z.boolean().optional() }).parse(req.body);
    if (!allowAttempt(`login:${req.ip}:${body.email}`) || !allowAccount(`login:${body.email}`)) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
    const rows = await db.query("select * from users where email = $1", [body.email]);
    const ok = await verifyPassword(body.password, rows[0]?.password_hash ?? null);
    if (!rows[0] || !ok) throw new HttpError(401, "Wrong email or password");
    if (rows[0].disabled_at) throw new HttpError(403, "This account has been deactivated. Ask a workspace admin.");
    await createSession(req, reply, rows[0].id, { app: body.app });
    return { user: await toUser(rows[0]) };
  });

  app.post("/auth/logout", async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  app.get("/auth/me", async (req, reply) => {
    const s = await sessionOf(req);
    if (s?.locked) {
      // Of the person only the look of their app, so that the lock looks like it too.
      const [row] = await db.query("select theme from users where id = $1", [s.userId]);
      return reply.code(423).send({ error: "Locked", theme: cleanTheme(row?.theme) });
    }
    const { user } = await getCtx(req);
    if (!user) throw new HttpError(401, "Not signed in");
    return { user, lock: s?.lockAfter ?? null };
  });

  app.patch("/auth/me", async (req) => {
    const user = await requireUser(req);
    const body = z
      .object({
        name: z.string().trim().min(1).max(80).optional(),
        currentPassword: z.string().optional(),
        newPassword: z.string().min(8, "Use at least 8 characters").max(200).optional(),
        /** Interface theme; null returns to the workspace default. */
        theme: z.record(z.string(), z.unknown()).nullable().optional(),
        notifyComments: z.boolean().optional(),
        /** Only what is named changes. */
        prefs: z.object({ effect: z.enum(TEXT_EFFECTS).optional(), voice: z.enum(VOICE_SHAPES).optional(), squish: z.enum(SQUISHES).optional(), ramble: z.boolean().optional(), mailTasks: z.boolean().optional() }).optional(),
        /** Wallpaper choices; the stored picture itself only changes through its own upload. */
        wallpaper: z
          .object({
            kind: z.enum(["none", "preset", "photo"]),
            preset: z.string().max(40).optional(),
            blur: z.number().optional(),
            shade: z.number().optional(),
            depth: z.boolean().optional(),
            matchAccent: z.boolean().optional(),
            /** The picture's colour, for a picture uploaded before colours were picked. */
            photoAccent: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
          })
          .optional(),
      })
      .parse(req.body);
    if (body.wallpaper) {
      const before = await storedWallpaper(user.id);
      const next = cleanWallpaper({ ...before, ...body.wallpaper, photo: before.photo });
      await db.query("update users set wallpaper = $2::jsonb where id = $1", [user.id, JSON.stringify(next)]);
    }
    if (body.theme !== undefined) {
      const theme = cleanTheme(body.theme);
      await db.query("update users set theme = $2::jsonb where id = $1", [user.id, theme ? JSON.stringify(theme) : null]);
    }
    if (body.prefs) await db.query("update users set prefs = prefs || $2::jsonb where id = $1", [user.id, JSON.stringify(body.prefs)]);
    if (body.name) await db.query("update users set name = $2 where id = $1", [user.id, body.name]);
    if (body.notifyComments !== undefined) await db.query("update users set notify_comments = $2 where id = $1", [user.id, body.notifyComments]);
    if (body.newPassword) {
      const rows = await db.query("select password_hash from users where id = $1", [user.id]);
      if (!allowAccount(`password:${user.id}`)) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
      if (!(await verifyPassword(body.currentPassword ?? "", rows[0].password_hash))) {
        throw new HttpError(400, "Current password is incorrect");
      }
      await db.query("update users set password_hash = $2 where id = $1", [user.id, await hashPassword(body.newPassword)]);
      // The old password stops working everywhere else: other browsers are signed out and pending reset links die.
      await endSessions("user_id = $1 and id <> $2", [user.id, (await getCtx(req)).session ?? ""]);
      await db.query("delete from password_resets where user_id = $1", [user.id]);
    }
    const rows = await db.query("select * from users where id = $1", [user.id]);
    return { user: await toUser(rows[0]) };
  });

  /**
   * A new wallpaper picture: the raw JPEG, already made smaller (and stripped of its location and camera details)
   * by the browser. It replaces the previous one.
   */
  app.post("/auth/me/wallpaper", { bodyLimit: MAX_WALLPAPER_BYTES }, async (req) => {
    const user = await requireUser(req);
    const mime = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    const body = req.body;
    if (mime !== "image/jpeg" || !Buffer.isBuffer(body) || body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) {
      throw new HttpError(415, "The wallpaper must be a JPEG picture");
    }
    const before = await storedWallpaper(user.id);
    const name = `wp-${id(16)}.jpg`;
    await storage.put(`wallpapers/${name}`, body);
    if (before.photo) await storage.delete(`wallpapers/${before.photo}`).catch(() => {});
    // The browser picks the picture's colour while it shrinks it; a new picture never keeps the old one's.
    const accent = String(req.headers["x-wallpaper-accent"] ?? "");
    const next = cleanWallpaper({ ...before, kind: "photo", photo: name, photoAccent: /^#[0-9a-f]{6}$/i.test(accent) ? accent : undefined });
    await db.query("update users set wallpaper = $2::jsonb where id = $1", [user.id, JSON.stringify(next)]);
    return { wallpaper: next };
  });

  /** Removes the wallpaper picture; a wallpaper that showed it goes back to none. */
  app.delete("/auth/me/wallpaper", async (req) => {
    const user = await requireUser(req);
    const before = await storedWallpaper(user.id);
    if (before.photo) await storage.delete(`wallpapers/${before.photo}`).catch(() => {});
    const next = cleanWallpaper({ ...before, photo: undefined, kind: before.kind === "photo" ? "none" : before.kind });
    await db.query("update users set wallpaper = $2::jsonb where id = $1", [user.id, JSON.stringify(next)]);
    return { wallpaper: next };
  });

  /** A wallpaper picture, only for the person whose wallpaper it is: it is often a personal photo. */
  app.get("/wallpapers/:name", async (req, reply) => {
    const user = await requireUser(req);
    const { name } = req.params as { name: string };
    if (!WALLPAPER_PHOTO_NAME.test(name) || (await storedWallpaper(user.id)).photo !== name) throw new HttpError(404, "Not found");
    let stream;
    try {
      stream = await storage.get(`wallpapers/${name}`);
    } catch {
      throw new HttpError(404, "Not found");
    }
    return reply
      .header("content-type", "image/jpeg")
      // Each upload gets a new name, so the browser may keep it; private, as it belongs to one person.
      .header("cache-control", "private, max-age=31536000, immutable")
      .header("x-content-type-options", "nosniff")
      .header("content-security-policy", "default-src 'none'; sandbox")
      .send(stream);
  });

  /** Admin: list users and set per-user storage quotas. */
  app.get("/users", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const rows = await db.query("select * from users order by created_at");
    return { users: await Promise.all(rows.map(toUser)) };
  });

  app.patch("/users/:id", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const { id: userId } = req.params as { id: string };
    const body = z
      .object({
        quotaBytes: z.number().int().min(0).max(1024 ** 5).optional(),
        isAdmin: z.boolean().optional(),
        disabled: z.boolean().optional(),
        /** A new password chosen by the admin. */
        password: z.string().min(8, "Use at least 8 characters").max(200).optional(),
      })
      .parse(req.body);
    if (!(await db.query("select 1 from users where id = $1", [userId]))[0]) throw new HttpError(404, "Not found");
    // How someone signs in, and who may do everything here, takes the admin themselves and not just their open browser.
    if ((body.password !== undefined || body.isAdmin) && !(await sessionOf(req))?.sure) throw notSure();
    if (body.disabled !== undefined) {
      if (userId === me.id) throw new HttpError(400, "You cannot deactivate your own account");
      await db.query("update users set disabled_at = case when $2 then now() else null end where id = $1", [userId, body.disabled]);
      // Deactivating signs the person out everywhere.
      if (body.disabled) await endSessions("user_id = $1", [userId]);
    }
    if (body.password !== undefined) {
      await db.query("update users set password_hash = $2 where id = $1", [userId, await hashPassword(body.password)]);
      await db.query("delete from password_resets where user_id = $1", [userId]);
      // Other people are signed out so the old password stops working at once; an admin changing their own stays in.
      // Passkeys go as well: one that somebody else added would still open the account.
      if (userId !== me.id) {
        await endSessions("user_id = $1", [userId]);
        await db.query("delete from passkeys where user_id = $1", [userId]);
      }
    }
    if (body.quotaBytes !== undefined) await db.query("update users set quota_bytes = $2 where id = $1", [userId, body.quotaBytes]);
    if (body.isAdmin !== undefined) {
      if (userId === me.id && !body.isAdmin) throw new HttpError(400, "You cannot remove your own admin role");
      await db.query("update users set is_admin = $2 where id = $1", [userId, body.isAdmin]);
    }
    const rows = await db.query("select * from users where id = $1", [userId]);
    if (!rows[0]) throw new HttpError(404, "Not found");
    return { user: await toUser(rows[0]) };
  });

  /** Admin: gives everything a deactivated person owns to someone else. */
  app.post("/users/:id/handover", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const { id: userId } = req.params as { id: string };
    const { email } = z.object({ email: z.string().trim().toLowerCase().email() }).parse(req.body);
    const done = await handOverAccount(userId, email);
    if (done.to.id !== me.id && (await mailReady())) {
      sendMail({
        to: done.to.email,
        subject: `You now own the files of ${done.from}`,
        text: `Hello ${done.to.name},\n\n${me.name} (${me.email}) gave you the files of ${done.from}.${done.folder ? ` They are in the folder "${done.folder}" in your Drive.` : ""}\n\nOpen your Drive: ${config.publicWebUrl}/drive`,
        replyTo: me.email,
      }).catch((err) => req.log.error(err, "handover notification failed"));
    }
    return { to: { id: done.to.id, name: done.to.name }, items: done.items, folder: done.folder, elsewhere: done.elsewhere };
  });

  /** Admin: emails a person a link to choose a new password. Needs outgoing mail. */
  app.post("/users/:id/reset-link", async (req) => {
    const me = await requireUser(req);
    if (!me.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
    const { id: userId } = req.params as { id: string };
    const rows = await db.query<{ id: string; email: string; name: string; disabled_at: string | null }>("select id, email, name, disabled_at from users where id = $1", [userId]);
    if (!rows[0]) throw new HttpError(404, "Not found");
    if (rows[0].disabled_at) throw new HttpError(400, "This account is deactivated. Reactivate it first.");
    if (!(await mailReady())) throw new HttpError(400, "Outgoing mail is not set up, so a link cannot be sent. Set a new password for them instead.");
    try {
      await sendResetLink(rows[0]);
    } catch (err) {
      throw new HttpError(502, `The mail server did not accept the message: ${(err as Error).message}`);
    }
    return { ok: true, to: rows[0].email };
  });
}
