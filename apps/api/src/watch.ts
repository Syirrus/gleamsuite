import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { canIgnore, ignoring, judge, nextLook, NOTHING_YET, SYS_ADMIN, WATCH_EVERY, watchWords, type AddonWatch, type User, type WatchEvery, type WatchLook, type WatchState } from "@gleamsuite/core";
import { Away, mayUse, serverAsk, serversOf } from "./addons";
import { toUser } from "./auth";
import { db } from "./db";
import { tellOf } from "./tell";
import { HttpError, id, notFound } from "./util";

/*
 * Looks at servers on a schedule, for the people who switched that on. It has a table and a clock of its own: whatever
 * goes wrong here, chats and commands know nothing of it. The addon looks, core compares, and nobody asks an AI.
 */

const CLOCK_MS = 30_000;
const AT_ONCE = 5;
/** Whoever took a look has this long for it. After that another server, or the next start, does it again. */
const LEASE = "5 minutes";
/** Sys:Admin itself was away: that says nothing about the server. */
const LATER = 10;

const name = z.string().max(300);
const found = z.object({
  disks: z.array(z.object({ at: name, percent: z.number().min(0).max(999) })).max(300).nullable(),
  pools: z.array(z.object({ name, state: name, ok: z.boolean(), percent: z.number().min(0).max(999).nullable() })).max(300).nullable(),
  failed: z.array(name).max(300).nullable(),
  containers: z.array(z.object({ name, state: z.enum(["up", "stopped", "restarting", "other"]), restarts: z.number().nullable() })).max(1_000).nullable(),
  restart: z.boolean().nullable(),
});

interface Row {
  user_id: string;
  place: string;
  every: WatchEvery;
  state: Partial<WatchState>;
  next_at: Date | null;
  checked_at: Date | null;
  claim: string | null;
}
const stateOf = (row: Pick<Row, "state">): WatchState => ({ ...NOTHING_YET, ...row.state });

async function shown(rows: Row[], userId: string): Promise<Map<string, AddonWatch>> {
  if (!rows.length) return new Map();
  const [n] = await db.query<{ n: number }>("select count(*)::int as n from push_devices p join sessions s on s.id = p.session_id where p.user_id = $1 and s.expires_at > now()", [userId]);
  return new Map(rows.map((r) => {
    const s = stateOf(r);
    return [r.place, {
      every: r.every, checkedAt: r.checked_at ? new Date(r.checked_at).toISOString() : null, nextAt: r.next_at ? new Date(r.next_at).toISOString() : null,
      problems: s.problems.map(({ key, text, since, ignored }) => ({ key, kind: key.split(":")[0]!, text, since, can: canIgnore(key), ignored: ignored !== undefined })), unseen: s.unseen, missed: s.missed === 1, refused: s.refused, devices: n!.n,
    }];
  }));
}

/** How each server of this person is watched. */
export const watchesOf = async (user: User): Promise<Map<string, AddonWatch>> => shown(await db.query<Row>("select * from addon_watches where user_id = $1 and addon = $2", [user.id, SYS_ADMIN]), user.id);
const watchOf = async (user: User, place: string) => (await watchesOf(user)).get(place) ?? null;

/** Switches it on, off, or to another time. Switched on, it looks at once, so that the person sees that it works. */
export async function setWatch(user: User, place: string, every: WatchEvery | null): Promise<AddonWatch | null> {
  if (!every) {
    if (!(await mayUse(user, SYS_ADMIN))) throw notFound();
    await dropWatch(user.id, place);
    return null;
  }
  if (!(await serversOf(user)).some((s) => s.id === place && s.ready)) throw notFound();
  // Another time does not begin anew, and one that was given up stays so until somebody says to try again.
  const [row] = await db.query<Row>(
    `insert into addon_watches (user_id, addon, place, every) values ($1, $2, $3, $4)
     on conflict (user_id, addon, place) do update set every = excluded.every, claim = null,
       next_at = case when addon_watches.next_at is null then null else least(addon_watches.next_at, now() + make_interval(mins => excluded.every)) end returning *`,
    [user.id, SYS_ADMIN, place, every]);
  // It is on, also when the first look has to wait: the clock makes it up.
  return row!.checked_at ? watchOf(user, place) : checkNow(user, place).catch(() => watchOf(user, place));
}
export const dropWatch = (userId: string, place: string) => db.query("delete from addon_watches where user_id = $1 and addon = $2 and place = $3", [userId, SYS_ADMIN, place]);

/** Keeps quiet about one problem, or speaks of it again. A look that is under way does not count then: it knew nothing of this. */
export async function ignoreProblem(user: User, place: string, key: string, on: boolean): Promise<AddonWatch | null> {
  if (!(await mayUse(user, SYS_ADMIN))) throw notFound();
  for (let tries = 0; tries < 5; tries++) {
    const [row] = await db.query<Row>("select * from addon_watches where user_id = $1 and addon = $2 and place = $3", [user.id, SYS_ADMIN, place]);
    const state = row && ignoring(stateOf(row), key, on);
    if (!state) throw new HttpError(404, "This is over already.");
    const done = await db.query("update addon_watches set state = $4::jsonb, claim = null where user_id = $1 and addon = $2 and place = $3 and state = $5::jsonb returning 1", [user.id, SYS_ADMIN, place, JSON.stringify(state), JSON.stringify(row.state)]);
    if (done.length) return watchOf(user, place);
  }
  throw new HttpError(409, "The checks were just at it. Try again.");
}

/** One look, as the person whose server it is. Undefined when it says nothing about the server. */
async function lookAt(user: User, place: string): Promise<WatchLook | undefined> {
  try {
    const said = z.object({ found }).safeParse(await serverAsk(user, "GET", `/${place}/check`, undefined, 110));
    return said.success ? { found: said.data.found } : undefined;
  } catch (err) {
    if (err instanceof Away || !(err instanceof HttpError)) return undefined;
    if (err.status === 502) return { silent: true };
    if (err.status === 422 || err.status === 409) return { refused: err.message };
    return undefined;
  }
}

/**
 * Writes down what came of a look, unless somebody else looked or changed something meanwhile. What has to be told is
 * told first: after a crash in between it comes twice rather than never.
 */
async function settle(row: Row, look: WatchLook | undefined, watching: boolean, tell?: (came: ReturnType<typeof judge>) => Promise<void>): Promise<void> {
  const minutes = (n: number | null) => (n === null ? "null" : `now() + make_interval(mins => ${Math.round(n)})`);
  const where = "where user_id = $1 and addon = $2 and place = $3 and claim = $4";
  const mine = [row.user_id, SYS_ADMIN, row.place, row.claim];
  if (!look) {
    await db.query(`update addon_watches set claim = null, next_at = ${minutes(LATER)} ${where}`, mine);
    return;
  }
  const came = judge(stateOf(row), look, new Date(), watching);
  if (tell && (came.fresh.length || came.over.length) && (await db.query(`select 1 from addon_watches ${where}`, mine)).length) await tell(came);
  await db.query(`update addon_watches set claim = null, state = $5::jsonb, checked_at = now(), next_at = ${minutes(nextLook(came.state, row.every))} ${where}`, [...mine, JSON.stringify(came.state)]);
}

/** By hand: the person sees what comes of it, so nothing is sent to their phone. */
export async function checkNow(user: User, place: string): Promise<AddonWatch | null> {
  const [row] = await db.query<Row>(`update addon_watches set claim = $4, next_at = now() + interval '${LEASE}' where user_id = $1 and addon = $2 and place = $3 returning *`, [user.id, SYS_ADMIN, place, id()]);
  if (!row) throw notFound();
  const look = await lookAt(user, place);
  await settle(row, look, true);
  if (!look) throw new HttpError(502, "Sys:Admin does not answer. Its container may not be running.");
  return watchOf(user, place);
}

async function due(app: FastifyInstance, row: Row): Promise<void> {
  const [found] = await db.query("select * from users where id = $1 and disabled_at is null", [row.user_id]);
  const user = found && (await toUser(found));
  // Switched off, or not for this person any more: nobody looks, and nothing is lost if it comes back.
  const look = user && (await mayUse(user, SYS_ADMIN)) ? await lookAt(user, row.place) : undefined;
  await settle(row, look, false, async (came) => {
    const server = (await serversOf(user!).catch(() => [])).find((s) => s.id === row.place)?.name ?? "Your server";
    await tellOf(app, user!.id, { about: `watch:${row.place}`, url: `/m/sys-admin/${row.place}`, words: (detail) => watchWords(server, came.fresh, came.over, came.state.problems.filter((p) => p.ignored === undefined).length, detail) });
  });
}

/** Everything that is due. A row belongs to whoever moved its time on, so two servers never look twice. */
export async function sweepWatches(app: FastifyInstance): Promise<number> {
  const rows = await db.query<Row>(
    `update addon_watches w set claim = $1 || md5(w.place || w.user_id), next_at = now() + interval '${LEASE}'
     where (w.user_id, w.addon, w.place) in (select user_id, addon, place from addon_watches where addon = $2 and next_at <= now() order by next_at limit ${AT_ONCE} for update skip locked) returning *`,
    [id(), SYS_ADMIN]);
  await Promise.all(rows.map((row) => due(app, row).catch((err: unknown) => app.log.warn({ err }, "a server could not be checked"))));
  return rows.length;
}

/** Returns how to stop. */
export function startWatching(app: FastifyInstance): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void sweepWatches(app)
      .catch((err: unknown) => app.log.warn({ err }, "servers could not be checked"))
      .finally(() => (busy = false));
  }, CLOCK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

export const everyOf = z.union(WATCH_EVERY.map((n) => z.literal(n)) as [z.ZodLiteral<60>, z.ZodLiteral<360>, z.ZodLiteral<1440>]).nullable();
