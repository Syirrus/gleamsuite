import type { FastifyReply, FastifyRequest } from "fastify";
import { cleanTheme, cleanWallpaper, colorFor, deviceOf, type User } from "@gleamsuite/core";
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
  /** The signed-in device that asks. */
  session?: string;
}

/** A signed-in device, as the database has it. */
export interface Session {
  id: string;
  userId: string;
  app: boolean;
  /** Seconds away after which it locks; null when it does not. */
  lockAfter: number | null;
  locked: boolean;
  /** The person proved who they are a moment ago. */
  sure: boolean;
}

/** An app that lies open untouched locks too, but not sooner than this many seconds: someone may be reading. */
export const IDLE_LOCK = 300;
/** Going to another page looks like leaving for a moment, and so does taking a photo: "right away" means so many seconds. */
export const LEAST_LOCK = 10;
/** An app in front says so once a minute. When it falls silent without a word, it counts as left from then on. */
const SILENT = "75 seconds";
/** Whether session `s` is locked now. Only a passkey or the password opens it again. */
export const LOCKED = `coalesce(s.lock_after is not null and (s.locked_at is not null
  or coalesce(s.away_at, s.front_at + interval '${SILENT}', s.used_at) + make_interval(secs => greatest(s.lock_after, ${LEAST_LOCK})) <= now()
  or s.used_at + make_interval(secs => greatest(s.lock_after, ${IDLE_LOCK})) <= now()), false)`;
/** For changes to how someone signs in: this long after they last proved who they are, they are not asked again. */
const SURE = "5 minutes";
/** What a locked device hears, whatever it asks. */
export const isLocked = () => new HttpError(423, "Locked");
/** What someone hears who wants to change how they sign in, until they have shown who they are. */
export const notSure = () => new HttpError(428, "Please confirm that it is you");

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

const agentOf = (req: FastifyRequest) => deviceOf(String(req.headers["user-agent"] ?? "").slice(0, 500));
const sessionIdOf = (req: FastifyRequest) => (req.cookies[SESSION_COOKIE] ? sha256(req.cookies[SESSION_COOKIE]) : null);

/** Signs in on the device that asks. `app` is the app on a phone's home screen; `from` the browser it was added from. */
export async function createSession(req: FastifyRequest, reply: FastifyReply, userId: string, o: { app?: boolean; from?: string } = {}): Promise<string> {
  const token = id(32);
  const session = sha256(token);
  const { name, browser } = agentOf(req);
  await db.query(
    // The app takes over the browser's lock: a phone that is unlocked for a moment must not give a sign-in without one.
    `insert into sessions (id, user_id, expires_at, app, device, browser, made_from, sure_at, lock_after)
     values ($1, $2, now() + make_interval(days => $3), $4, $5, $6, $7, case when $7::text is null then now() else (select o.sure_at from sessions o where o.id = $7) end,
       (select o.lock_after from sessions o where o.id = $7))`,
    [session, userId, config.sessionDays, !!o.app, name, browser, o.from ?? null],
  );
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(config.sessionDays));
  return session;
}

/** An app that is used stays signed in: its time starts anew each time it is opened. */
export async function renewSession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return;
  await db.query("update sessions set expires_at = now() + make_interval(days => $2) where id = $1", [sha256(token), config.sessionDays]);
  reply.setCookie(SESSION_COOKIE, token, cookieOptions(config.sessionDays));
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const session = sessionIdOf(req);
  if (session) await endSessions("id = $1", [session]);
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
  // The next person in this browser gets neither the share links that were opened here nor the pictures it kept.
  reply.clearCookie(LINKS_COOKIE, { path: "/" });
  reply.header("clear-site-data", '"cache"');
}

/** Live connections of signed-in devices, each with how it is ended when its device is signed out or locks. */
const lines = new Map<string, Map<() => void, boolean>>();
/** `evenLocked`: it goes on while the device is locked, as music does, and ends when it is signed out. */
export function holdLine(session: string | null | undefined, end: () => void, evenLocked = false): () => void {
  if (!session) return () => {};
  const set = lines.get(session) ?? new Map<() => void, boolean>();
  lines.set(session, set.set(end, evenLocked));
  return () => {
    set.delete(end);
    if (!set.size && lines.get(session) === set) lines.delete(session);
  };
}
/** Ends them at once here. On other servers they are found out by the checks each connection makes now and then. */
export const cutLines = (session: string, onlyLocked = false) => [...(lines.get(session) ?? [])].forEach(([end, evenLocked]) => (onlyLocked && evenLocked) || end());

/** The same for an answer that takes long, such as a zip or what the assistant writes. */
export function holdReply(req: FastifyRequest, reply: FastifyReply): void {
  const letGo = holdLine(((req as any).ctx as Ctx | undefined)?.session, () => reply.raw.destroy());
  reply.raw.once("close", letGo);
}

/** Signs devices out: their notifications end with them. */
export async function endSessions(where: string, params: unknown[]): Promise<number> {
  const rows = await db.query<{ id: string }>(`delete from sessions where ${where} returning id`, params);
  for (const r of rows) cutLines(r.id);
  return rows.length;
}

/** The device that asks, locked or not. */
export async function sessionOf(req: FastifyRequest): Promise<Session | null> {
  const session = sessionIdOf(req);
  if (!session) return null;
  const [row] = await db.query(
    `select s.id, s.user_id, s.app, s.lock_after, ${LOCKED} as locked, coalesce(s.sure_at > now() - interval '${SURE}', false) as sure
     from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.disabled_at is null`,
    [session],
  );
  return row ? { id: row.id, userId: row.user_id, app: row.app, lockAfter: row.lock_after, locked: row.locked, sure: row.sure } : null;
}

/** The person of a device, locked or not. Only for what may go on while a phone is locked, such as the next song. */
export async function personEvenLocked(req: FastifyRequest): Promise<{ user: User; locked: boolean; session: string } | null> {
  const session = await sessionOf(req);
  const [row] = session ? await db.query("select * from users where id = $1 and disabled_at is null", [session.userId]) : [];
  return row ? { user: await toUser(row), locked: session!.locked, session: session!.id } : null;
}

/** Whether a session that a live connection was opened with still stands. */
export async function standsStill(session: string): Promise<boolean> {
  return (await db.query(`select 1 from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.disabled_at is null and not ${LOCKED}`, [session])).length > 0;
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

/** Whether the person who opened a long-lived answer is still signed in with that session, and it is not locked. */
export async function stillSignedIn(req: FastifyRequest): Promise<boolean> {
  const session = sessionIdOf(req);
  return !!session && standsStill(session);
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
  const session = sessionIdOf(req);
  let known = false;
  if (session) {
    const rows = await db.query(
      `select u.*, ${LOCKED} as session_locked, (s.device is null or s.seen_at < now() - interval '10 minutes') as session_stale
       from sessions s join users u on u.id = s.user_id where s.id = $1 and s.expires_at > now() and u.disabled_at is null`,
      [session],
    );
    if (rows[0]?.session_locked) throw isLocked();
    if (rows[0]) {
      known = true;
      user = await toUser(rows[0]);
      if (rows[0].session_stale) {
        const { name, browser } = agentOf(req);
        void db.query("update sessions set seen_at = now(), device = coalesce(device, $2), browser = coalesce(browser, $3) where id = $1", [session, name, browser]).catch(() => {});
      }
    }
  }
  const links = verify<{ ids: string[] }>(req.cookies[LINKS_COOKIE]);
  const ctx: Ctx = { user, linkIds: links?.ids ?? [], ...(known ? { session: session! } : {}) };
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
