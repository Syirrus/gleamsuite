import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ADDON_IDS, ADDON_USERS, MAX_SKILL_STEPS, SKILL_LIMITS, SYS_ADMIN, mask, type AddonInfo, type AddonLogEntry, type AddonLook, type AddonOutput, type AddonRunning, type AddonServer, type AddonSkill, type AddonUndoNow, type AddonWatch, type DocsChoice, type PartBuild, type User } from "@gleamsuite/core";
import { addonsFor, buildsNow, mayUse, serverAsk, serversOf, setAddon, undoOn } from "../addons";
import { getCtx, notSure, requireAdmin, requireUser, sessionOf } from "../auth";
import { db } from "../db";
import { chooseDocs, docsChoice } from "../docs";
import { changeSkill, dropSkill, keepSkill, letOutside, skillsOf } from "../skills";
import { HttpError, notFound, rateLimiter } from "../util";
import { checkNow, dropWatch, everyOf, ignoreProblem, setWatch, watchesOf } from "../watch";

const allowTry = rateLimiter(6, 5 * 60_000);
/** About once a second, on a few screens. */
const allowWatch = rateLimiter(300, 60_000);
const running = z.object({ running: z.object({ seconds: z.number().min(0), lines: z.array(z.string().max(1_000)).max(40) }).nullable() });
const allowCheck = rateLimiter(12, 60_000);
const which = z.object({ id: z.enum(ADDON_IDS) });
const one = z.object({ server: z.string().regex(/^[\w-]{1,64}$/) });

/** What only a person does with their own hands. The assistant, whose requests come from this server too, never may. */
export async function byHand(req: FastifyRequest): Promise<User> {
  const user = await requireUser(req);
  if ((await getCtx(req)).run) throw new HttpError(403, "The assistant cannot do that.");
  return user;
}

export async function addonRoutes(app: FastifyInstance) {
  /** The addons this person may use; with `all`, for an admin, every one there is and how it stands. */
  app.get("/addons", async (req): Promise<{ addons: AddonInfo[] }> => {
    const { all } = z.object({ all: z.literal("1").optional() }).parse(req.query);
    if (all) return { addons: await addonsFor(await requireAdmin(req), true) };
    return { addons: await addonsFor(await requireUser(req), false) };
  });

  /** Which build each part runs, for the bottom of Settings. */
  app.get("/builds", async (req): Promise<{ parts: PartBuild[] }> => {
    await requireAdmin(req);
    return { parts: await buildsNow() };
  });

  app.put("/addons/:id", async (req): Promise<{ addons: AddonInfo[] }> => {
    await byHand(req);
    const user = await requireAdmin(req);
    const { id } = which.parse(req.params);
    await setAddon(user, id, z.object({ on: z.boolean().optional(), who: z.enum(ADDON_USERS).optional(), people: z.array(z.string().max(64)).max(500).optional(), agree: z.boolean().optional() }).strict().parse(req.body));
    return { addons: await addonsFor(user, true) };
  });

  // The tools have no address of their own: only a request that this server works on uses them, from inside.

  /* ---- Sys:Admin: a person's own servers ---- */

  const base = `/addons/${SYS_ADMIN}/servers`;
  app.get(base, async (req): Promise<{ servers: AddonServer[] }> => {
    const user = await byHand(req);
    const [servers, watches] = await Promise.all([serversOf(user), watchesOf(user)]);
    return { servers: servers.map((s) => ({ ...s, watch: watches.get(s.id) ?? null })) };
  });
  app.post(base, async (req) => serverAsk(await byHand(req), "POST", "", z.record(z.string(), z.unknown()).parse(req.body)));
  app.patch(`${base}/:server`, async (req) => serverAsk(await byHand(req), "PATCH", `/${one.parse(req.params).server}`, z.record(z.string(), z.unknown()).parse(req.body)));
  app.delete(`${base}/:server`, async (req) => {
    const user = await byHand(req);
    const { server } = one.parse(req.params);
    await serverAsk(user, "DELETE", `/${server}`);
    await dropWatch(user.id, server);
    await db.query("delete from addon_log where user_id = $1 and addon = $2 and place = $3", [user.id, SYS_ADMIN, server]);
    await db.query("update research set addon_on = null where user_id = $1 and addon = $2 and addon_on = $3", [user.id, SYS_ADMIN, server]);
    await db.query("update research set addon_some = addon_some - $3::text where user_id = $1 and addon = $2 and addon_some is not null", [user.id, SYS_ADMIN, server]);
    return { ok: true };
  });
  /** The password for sudo. It goes to the addon and is written down nowhere, and no run ever holds it. */
  app.post(`${base}/:server/unlock`, async (req) => {
    const user = await byHand(req);
    if (!allowTry(user.id)) throw new HttpError(429, "Too many tries. Wait a few minutes: servers lock an account after several wrong passwords.");
    const { server } = one.parse(req.params);
    await serverAsk(user, "POST", `/${server}/unlock`, z.object({ password: z.string().min(1).max(1_000) }).strict().parse(req.body));
    // Only wrong ones count: a command may be for eight servers.
    allowTry.back(user.id);
    return { ok: true };
  });
  for (const step of ["connect", "confirm", "refresh"] as const) {
    app.post(`${base}/:server/${step}`, async (req) => serverAsk(await byHand(req), "POST", `/${one.parse(req.params).server}/${step}`, z.record(z.string(), z.unknown()).parse(req.body ?? {})));
  }

  /** What a command wrote so far, for the screen alone: it is written down nowhere, and the assistant gets the whole of it at the end. */
  app.get(`${base}/:server/running/:ask`, async (req): Promise<{ running: AddonRunning | null }> => {
    const user = await byHand(req);
    if (!allowWatch(user.id)) throw new HttpError(429, "Too often.");
    const { server, ask } = one.extend({ ask: z.string().regex(/^[\w-]{1,64}$/) }).parse(req.params);
    return running.parse(await serverAsk(user, "GET", `/${server}/running/${ask}`, undefined, 5));
  });

  /** Watching it on a schedule: how often, or null for not any more; and one look now. */
  app.put(`${base}/:server/watch`, async (req): Promise<{ watch: AddonWatch | null }> => {
    const user = await byHand(req);
    if (!allowCheck(user.id)) throw new HttpError(429, "That was often. Wait a minute.");
    return { watch: await setWatch(user, one.parse(req.params).server, z.object({ every: everyOf }).strict().parse(req.body).every) };
  });
  app.post(`${base}/:server/watch/check`, async (req): Promise<{ watch: AddonWatch | null }> => {
    const user = await byHand(req);
    if (!allowCheck(user.id)) throw new HttpError(429, "That was often. Wait a minute.");
    return { watch: await checkNow(user, one.parse(req.params).server) };
  });
  app.put(`${base}/:server/watch/ignore`, async (req): Promise<{ watch: AddonWatch | null }> => {
    const user = await byHand(req);
    if (!allowWatch(user.id)) throw new HttpError(429, "Too often.");
    const { key, on } = z.object({ key: z.string().min(1).max(400), on: z.boolean() }).strict().parse(req.body);
    return { watch: await ignoreProblem(user, one.parse(req.params).server, key, on) };
  });

  /** What can be taken back there. Only by hand: the assistant may neither see it nor do it. */
  const undos = async (user: User, server: string) => (await serverAsk(user, "GET", `/${server}/undos`)).undos as (AddonUndoNow & { sure: boolean })[];
  app.get(`${base}/:server/undos`, async (req): Promise<{ undos: AddonUndoNow[] }> => ({ undos: await undos(await byHand(req), one.parse(req.params).server) }));
  app.post(`${base}/:server/undo`, async (req) => {
    const user = await byHand(req);
    const { server } = one.parse(req.params);
    const { undo, anyway } = z.object({ undo: z.string().regex(/^[\w-]{1,64}$/), anyway: z.boolean().default(false) }).strict().parse(req.body);
    // What it took to change the way in, it takes to change it back.
    if ((await undos(user, server)).find((u) => u.id === undo)?.sure && !(await sessionOf(req))?.sure) throw notSure();
    return undoOn(user, server, undo, anyway);
  });

  /** What it goes by: a folder of documentation and saved topics. */
  const docs = `/addons/${SYS_ADMIN}/docs`;
  const mine = async (req: FastifyRequest) => {
    if (!(await mayUse(await byHand(req), SYS_ADMIN))) throw notFound();
    // Only as the person themselves, not by way of a link that somebody gave them.
    return { ...(await getCtx(req)), linkIds: [] };
  };
  app.get(docs, async (req): Promise<DocsChoice> => docsChoice(await mine(req)));
  app.put(docs, async (req): Promise<DocsChoice> => {
    const ctx = await mine(req);
    await chooseDocs(ctx, z.object({ folder: z.string().max(64).nullable().optional(), topics: z.boolean().optional() }).strict().parse(req.body));
    return docsChoice(ctx);
  });

  /** What it has learned: skills, each kept by hand. */
  const skills = `/addons/${SYS_ADMIN}/skills`;
  const all = async (user: User) => ({ skills: await skillsOf(user, await serversOf(user)) });
  const own = async (req: FastifyRequest) => (await mine(req)).user!;
  const skill = z.object({ skill: z.string().regex(/^[\w-]{1,64}$/) });
  const words = (most: number) => z.string().transform((s) => mask(s).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, most));
  app.get(skills, async (req): Promise<{ skills: AddonSkill[] }> => all(await own(req)));
  app.post(`${skills}/outside`, async (req): Promise<{ skills: AddonSkill[] }> => {
    const user = await own(req);
    await letOutside(user);
    return all(user);
  });
  app.post(`${skills}/:skill/keep`, async (req): Promise<{ skills: AddonSkill[] }> => {
    const user = await own(req);
    await keepSkill(user, skill.parse(req.params).skill);
    return all(user);
  });
  app.patch(`${skills}/:skill`, async (req): Promise<{ skills: AddonSkill[] }> => {
    const user = await own(req);
    const { on, server, ...text } = z
      .object({
        name: words(SKILL_LIMITS.name).refine(Boolean, "A skill needs a name.").optional(), when: words(SKILL_LIMITS.when).optional(), finished: words(SKILL_LIMITS.finished).optional(), mind: words(SKILL_LIMITS.mind).optional(),
        steps: z.array(z.object({ command: z.string().trim().min(1).max(SKILL_LIMITS.command).transform((s) => mask(s)), admin: z.literal(true).optional() })).min(1).max(MAX_SKILL_STEPS).optional(),
        on: z.boolean().optional(), server: z.string().max(64).nullable().optional(),
      })
      .strict()
      .parse(req.body);
    await changeSkill(user, skill.parse(req.params).skill, { skill: text, on, server });
    return all(user);
  });
  app.delete(`${skills}/:skill`, async (req): Promise<{ skills: AddonSkill[] }> => {
    const user = await own(req);
    await dropSkill(user, skill.parse(req.params).skill);
    return all(user);
  });

  /** What the commands of one call wrote, for the person whose servers they are. */
  app.get("/addons/sys-admin/output/:id", async (req): Promise<{ outputs: (AddonOutput & { n: number })[] }> => {
    const user = await byHand(req);
    if (!(await mayUse(user, SYS_ADMIN))) throw notFound();
    const { id } = z.object({ id: z.string().max(64) }).parse(req.params);
    const rows = await db.query<{ n: number; text: string; cut: boolean; ended: { code: number | null } | null }>(
      "select o.n, o.text, o.cut, o.ended from addon_output o join addon_log l on l.id = o.log_id where l.id = $1 and l.user_id = $2 and l.addon = $3 order by o.n", [id, user.id, SYS_ADMIN]);
    if (!rows.length) throw new HttpError(404, "This is not kept any more. It goes after 90 days, and with its chat.");
    return { outputs: rows.map(({ n, text, cut, ended }) => ({ n, text, cut, ...(ended ? { code: ended.code } : {}) })) };
  });

  /** What ran on one server, newest first. */
  app.get(`${base}/:server/ran`, async (req): Promise<{ ran: AddonLogEntry[] }> => {
    const user = await byHand(req);
    const { server } = one.parse(req.params);
    if (!(await serversOf(user)).some((s) => s.id === server)) throw notFound();
    const rows = await db.query<{ id: string; at: Date; looks: AddonLook[]; ok: boolean; chat: string | null; title: string | null }>(
      `select l.id, l.at, l.looks, l.ok, r.id as chat, r.title from addon_log l left join research r on r.id = l.research_id and r.trashed_at is null
       where l.user_id = $1 and l.addon = $2 and l.place = $3 order by l.at desc, l.id limit 60`,
      [user.id, SYS_ADMIN, server],
    );
    return { ran: rows.map((r) => ({ id: r.id, at: new Date(r.at).toISOString(), looks: r.looks, ok: r.ok, chat: r.chat ? { id: r.chat, title: r.title ?? "" } : null })) };
  });
}
