import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { fileHref, type FileKind } from "@gleamsuite/core";
import { getCtx, requireAdmin, requireUser } from "../auth";
import { requireAccess } from "../access";
import { config } from "../config";
import { db, deleteSetting, getSetting, setSetting } from "../db";
import { mailReady, mailSettings, sendMail, type StoredMail } from "../mail";
import { HttpError, encrypt, hashPassword, id, rateLimiter, sha256 } from "../util";

const allowForgot = rateLimiter(5, 15 * 60 * 1000);
const allowSend = rateLimiter(20, 60 * 60 * 1000);
const address = z.string().trim().toLowerCase().email().max(254);

async function publicMail() {
  const stored = await getSetting<StoredMail>("mail");
  const active = await mailSettings();
  return {
    enabled: !!active,
    source: stored?.host ? ("settings" as const) : active ? ("env" as const) : ("none" as const),
    host: active?.host ?? "",
    port: active?.port ?? 587,
    secure: active?.secure ?? false,
    user: active?.user ?? "",
    hasPassword: !!stored?.passwordEnc,
    from: active?.from ?? "",
  };
}

const workspace = async () => (await getSetting<{ workspaceName?: string }>("branding"))?.workspaceName?.trim() || "GleamSuite";

export async function mailRoutes(app: FastifyInstance) {
  app.get("/settings/mail", async (req) => {
    await requireAdmin(req);
    return publicMail();
  });

  app.put("/settings/mail", async (req) => {
    await requireAdmin(req);
    const body = z
      .object({
        host: z.string().trim().min(1).max(255),
        port: z.number().int().min(1).max(65535),
        secure: z.boolean(),
        user: z.string().trim().max(255).optional(),
        /** Left out to keep the stored password; an empty string removes it. */
        password: z.string().max(500).optional(),
        from: z.string().trim().min(3).max(320).regex(/@/, "Enter the address mail is sent from"),
      })
      .parse(req.body);
    const before = await getSetting<StoredMail>("mail");
    const next: StoredMail = { host: body.host, port: body.port, secure: body.secure, user: body.user || undefined, from: body.from };
    if (body.password === undefined) next.passwordEnc = before?.passwordEnc;
    else if (body.password) next.passwordEnc = encrypt(body.password);
    await setSetting("mail", next);
    return publicMail();
  });

  app.delete("/settings/mail", async (req) => {
    await requireAdmin(req);
    await deleteSetting("mail");
    return publicMail();
  });

  /** Sends a short message to the admin's own address, to prove the settings work. */
  app.post("/settings/mail/test", async (req) => {
    const admin = await requireAdmin(req);
    if (!(await mailReady())) throw new HttpError(400, "Save the mail settings first");
    try {
      await sendMail({ to: admin.email, subject: `Test message from ${await workspace()}`, text: "Outgoing mail is working.\n\nThis message was sent from the mail settings page." });
    } catch (err) {
      throw new HttpError(502, `The mail server did not accept the message: ${(err as Error).message}`);
    }
    return { ok: true, to: admin.email };
  });

  /* ------------------------------ Password reset ------------------------------ */

  app.post("/auth/forgot", async (req) => {
    const body = z.object({ email: address }).parse(req.body);
    if (!allowForgot(`forgot:${req.ip}`)) throw new HttpError(429, "Too many attempts. Try again later.");
    if (!(await mailReady())) throw new HttpError(503, "Password reset by email is not set up. Ask a workspace admin to reset your password.");
    const users = await db.query<{ id: string; email: string; name: string }>("select id, email, name from users where email = $1", [body.email]);
    // The answer is the same whether or not the address has an account.
    if (users[0] && allowForgot(`forgot-user:${users[0].id}`)) {
      const token = randomBytes(32).toString("base64url");
      await db.query("delete from password_resets where user_id = $1 or expires_at < now()", [users[0].id]);
      await db.query("insert into password_resets (token_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')", [sha256(token), users[0].id]);
      const name = await workspace();
      sendMail({
        to: users[0].email,
        subject: `Reset your ${name} password`,
        text: `Hello ${users[0].name},\n\nUse this link to choose a new password. It works once and for one hour:\n\n${config.publicWebUrl}/reset?token=${token}\n\nIf you did not ask for this, ignore this message; your password stays as it is.`,
      }).catch((err) => req.log.error(err, "password reset mail failed"));
    }
    return { ok: true };
  });

  app.post("/auth/reset", async (req) => {
    const body = z.object({ token: z.string().min(20).max(200), password: z.string().min(8, "Use at least 8 characters").max(200) }).parse(req.body);
    if (!allowForgot(`reset:${req.ip}`)) throw new HttpError(429, "Too many attempts. Try again later.");
    const rows = await db.query<{ user_id: string }>("delete from password_resets where token_hash = $1 and expires_at > now() returning user_id", [sha256(body.token)]);
    if (!rows[0]) throw new HttpError(400, "This link has expired or was already used. Ask for a new one.");
    await db.query("update users set password_hash = $2 where id = $1", [rows[0].user_id, await hashPassword(body.password)]);
    // Everyone signed in with the old password is signed out.
    await db.query("delete from sessions where user_id = $1", [rows[0].user_id]);
    return { ok: true };
  });

  /* ------------------------------ Email a file ------------------------------ */

  app.get("/mail/status", async (req) => {
    await requireUser(req);
    return { enabled: await mailReady() };
  });

  /** Sends a link to a file, and optionally a copy of it as an attachment, to the addresses the user gives. */
  app.post("/files/:id/email", { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({
        to: z.array(address).min(1).max(10),
        message: z.string().trim().max(4000).optional(),
        attachment: z.object({ filename: z.string().min(1).max(200), base64: z.string().max(14 * 1024 * 1024).regex(/^[A-Za-z0-9+/=]+$/) }).optional(),
      })
      .parse(req.body);
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (!(await mailReady())) throw new HttpError(503, "Outgoing mail is not set up for this workspace");
    if (!allowSend(user.id)) throw new HttpError(429, "You have sent many emails in the last hour. Try again later.");
    const link = `${config.publicWebUrl}${fileHref({ id: file.id, kind: file.kind as FileKind })}`;
    const text = [
      `${user.name} (${user.email}) sent you "${file.name}" from ${await workspace()}.`,
      body.message ? `Their message:\n${body.message}` : "",
      body.attachment ? "A copy is attached." : "",
      `Open it online (for people it is shared with): ${link}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    try {
      await sendMail({
        to: body.to,
        subject: `${user.name} sent you "${file.name}"`,
        text,
        replyTo: user.email,
        attachments: body.attachment ? [{ filename: body.attachment.filename.replace(/[\\/\r\n]+/g, " "), content: Buffer.from(body.attachment.base64, "base64") }] : undefined,
      });
    } catch (err) {
      throw new HttpError(502, `The mail server did not accept the message: ${(err as Error).message}`);
    }
    return { ok: true, sent: body.to.length, id: id(6) };
  });
}
