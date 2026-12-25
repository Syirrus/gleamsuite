import type { FastifyReply, FastifyRequest } from "fastify";
import { cleanTheme, cleanWallpaper, colorFor, type User } from "@gleamsuite/core";
import { config } from "./config";
import { db, type Query } from "./db";
import { HttpError, id, sha256, sign, verify } from "./util";

export const SESSION_COOKIE = "gs_session";
export const LINKS_COOKIE = "gs_links";

export interface Ctx {
  user: User | null;
  /** Share links this browser has unlocked. */
  linkIds: string[];
  /** The call comes from a run of the assistant on this server. */
  run?: boolean;
}

const cookieOptions = (maxAgeDays: number) => ({
  path: "/",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: config.publicWebUrl.startsWith("https://"),
  maxAge: maxAgeDays * 86400,
});

export async function usedBytes(userId: string, query: Query = db.query): Promise<number> {
  const rows = await query<{ used: number }>(
    `select (
       coalesce((select sum(size) from files where owner_id = $1), 0)
       + coalesce((select sum(v.size) from file_versions v join files f on f.id = v.file_id where f.owner_id = $1), 0)
       + coalesce((select sum(m.size) from media m join files f on f.id = m.file_id where f.owner_id = $1), 0)
       + coalesce((select sum(s.size) from research_sources s join research r on r.id = s.research_id where r.user_id = $1), 0)
       + coalesce((select sum(t.size) from research_turns t join research r on r.id = t.research_id where r.user_id = $1), 0)
     )::float8 as used`,
    [userId],
  );
  return Number(rows[0]?.used ?? 0);
}

export async function toUser(row: any): Promise<User> {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    color: colorFor(row.id),
    isAdmin: row.is_admin,
    quotaBytes: Number(row.quota_bytes),
    usedBytes: await usedBytes(row.id),
    disabled: !!row.disabled_at,
    theme: cleanTheme(row.theme),
    wallpaper: cleanWallpaper(row.wallpaper),
    notifyComments: row.notify_comments !== false,
    prefs: row.prefs ?? {},
  };
}

export async function createSession(reply: FastifyReply, userId: string): Promise<void> {
  const token = id(32);
  await db.query("insert into sessions (id, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))", [
    sha256(token),
    userId,
    config.sessionDays,
  ]);
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(config.sessionDays));
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies[SESSION_COOKIE];
  if (token) await db.query("delete from sessions where id = $1", [sha256(token)]);
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** The header a run of the assistant shows on the server's calls to itself. */
export const RUN_HEADER = "x-gs-run";
/**
 * Whom the runs on this server work for, by a secret made for each run. It is kept in memory only and never leaves the
 * process. A run has no rights of its own: each of its calls is checked as one of that person's, as things are then.
 */
const runs = new Map<string, { userId: string; linkIds: string[] }>();
export function actAs(userId: string, linkIds: string[]): { token: string; end: () => void } {
  const token = id(43);
  runs.set(token, { userId, linkIds });
  return { token, end: () => void runs.delete(token) };
}

/** Whether the person who opened a long-lived answer is still signed in with that session. */
export async function stillSignedIn(req: FastifyRequest): Promise<boolean> {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return false;
  return (await db.query("select 1 from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.disabled_at is null", [sha256(token)])).length > 0;
}

export async function getCtx(req: FastifyRequest): Promise<Ctx> {
  const cached = (req as any).ctx as Ctx | undefined;
  if (cached) return cached;
  let user: User | null = null;
  const run = runs.get(String(req.headers[RUN_HEADER] ?? ""));
  if (run) {
    const rows = await db.query("select * from users where id = $1 and disabled_at is null", [run.userId]);
    const ctx: Ctx = { user: rows[0] ? await toUser(rows[0]) : null, linkIds: run.linkIds, run: true };
    (req as any).ctx = ctx;
    return ctx;
  }
  const token = req.cookies[SESSION_COOKIE];
  if (token) {
    const rows = await db.query(
      "select u.* from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.disabled_at is null",
      [sha256(token)],
    );
    if (rows[0]) user = await toUser(rows[0]);
  }
  const links = verify<{ ids: string[] }>(req.cookies[LINKS_COOKIE]);
  const ctx: Ctx = { user, linkIds: links?.ids ?? [] };
  (req as any).ctx = ctx;
  return ctx;
}

export async function requireUser(req: FastifyRequest): Promise<User> {
  const { user } = await getCtx(req);
  if (!user) throw new HttpError(401, "Sign in to continue");
  return user;
}

export async function requireAdmin(req: FastifyRequest): Promise<User> {
  const user = await requireUser(req);
  if (!user.isAdmin) throw new HttpError(403, "Only workspace admins can do that");
  return user;
}

/** Remembers an unlocked share link in a signed cookie. */
export function grantLink(req: FastifyRequest, reply: FastifyReply, linkId: string): void {
  const current = verify<{ ids: string[] }>(req.cookies[LINKS_COOKIE])?.ids ?? [];
  const ids = Array.from(new Set([...current, linkId])).slice(-50);
  reply.setCookie(LINKS_COOKIE, sign({ ids }), cookieOptions(30));
}
