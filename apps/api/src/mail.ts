import { randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { config } from "./config";
import { db, getSetting } from "./db";
import { decrypt, sha256 } from "./util";

/** Outgoing mail as the admin set it up. The password is stored encrypted. */
export interface StoredMail {
  host: string;
  port: number;
  /** TLS from the first byte (usually port 465). Otherwise STARTTLS is used when the server offers it. */
  secure: boolean;
  user?: string;
  passwordEnc?: string;
  /** Address the mail comes from, optionally with a name: "Acme Docs <docs@example.com>". */
  from: string;
}

export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  replyTo?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

export async function mailSettings(): Promise<StoredMail | null> {
  const stored = await getSetting<StoredMail>("mail");
  if (stored?.host && stored.from) return stored;
  // SMTP_URL (smtp://user:pass@host:587 or smtps://...) and MAIL_FROM configure mail from the environment.
  const url = process.env.SMTP_URL;
  const from = process.env.MAIL_FROM;
  if (!url || !from) return null;
  try {
    const u = new URL(url);
    const secure = u.protocol === "smtps:";
    return {
      host: u.hostname,
      port: Number(u.port) || (secure ? 465 : 587),
      secure,
      user: u.username ? decodeURIComponent(u.username) : undefined,
      passwordEnc: undefined,
      from,
      ...(u.password ? { passwordPlain: decodeURIComponent(u.password) } : {}),
    } as StoredMail;
  } catch {
    return null;
  }
}

export const mailReady = async () => (await mailSettings()) !== null;

/** Sends one message. Throws with a readable reason when the mail server refuses it. */
export async function sendMail(message: MailMessage, settings?: StoredMail | null): Promise<void> {
  const s = settings ?? (await mailSettings());
  if (!s) throw new Error("Outgoing mail is not set up");
  const password = s.passwordEnc ? (decrypt(s.passwordEnc) ?? undefined) : (s as StoredMail & { passwordPlain?: string }).passwordPlain;
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    auth: s.user ? { user: s.user, pass: password ?? "" } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  try {
    await transport.sendMail({ from: s.from, to: message.to, subject: message.subject, text: message.text, replyTo: message.replyTo, attachments: message.attachments });
  } finally {
    transport.close();
  }
}

export const workspaceName = async () => (await getSetting<{ workspaceName?: string }>("branding"))?.workspaceName?.trim() || "GleamSuite";

/** Emails a link that lets the person choose a new password. It works once, for one hour, and replaces earlier links. */
export async function sendResetLink(user: { id: string; email: string; name: string }, invitedBy?: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  await db.query("delete from password_resets where user_id = $1 or expires_at < now()", [user.id]);
  // An invitation waits in an inbox longer than a reset someone just asked for.
  await db.query(`insert into password_resets (token_hash, user_id, expires_at) values ($1, $2, now() + interval '${invitedBy ? "7 days" : "1 hour"}')`, [sha256(token), user.id]);
  const name = await workspaceName();
  if (invitedBy) {
    await sendMail({
      to: user.email,
      subject: `${invitedBy} added you to ${name}`,
      text: `Hello ${user.name},\n\n${invitedBy} made an account for you on ${name}. Choose your password with this link; it works once, for seven days:\n\n${config.publicWebUrl}/reset?token=${token}\n\nAfter that, sign in with ${user.email}.`,
    });
    return;
  }
  await sendMail({
    to: user.email,
    subject: `Reset your ${name} password`,
    text: `Hello ${user.name},\n\nUse this link to choose a new password. It works once and for one hour:\n\n${config.publicWebUrl}/reset?token=${token}\n\nIf you did not expect this, ignore this message; your password stays as it is.`,
  });
}
