import { MAX_SKILLS, SYS_ADMIN, type AddonSkill, type SkillDraft, type SkillRef, type SkillText, type User } from "@gleamsuite/core";
import { serversOf } from "./addons";
import { db } from "./db";
import { isOutside } from "./docs";
import { HttpError, id, notFound } from "./util";

/*
 * What Sys:Admin has learned about a person's servers: skills that they kept. One is written down as a draft when it is
 * offered, and counts only once its person kept it. Like the documentation, a skill that was kept with a model on their
 * own network does not go to a service outside until they allow that.
 */

interface Row {
  id: string;
  place: string | null;
  skill: SkillText;
  updates: string | null;
  kept: boolean;
  active: boolean;
  outside: boolean;
  used: number;
  used_at: Date | null;
  failed_at: Date | null;
  updated_at: Date;
}
const COLUMNS = "id, place, skill, updates, kept, active, outside, used, used_at, failed_at, updated_at";
const DRAFT_DAYS = 30;
const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

/** All of a person's skills, with those that are offered and not kept yet. */
export async function skillsOf(user: Pick<User, "id" | "prefs">, servers: readonly { id: string; name: string }[]): Promise<AddonSkill[]> {
  const [rows, outside] = await Promise.all([db.query<Row>(`select ${COLUMNS} from addon_skills where user_id = $1 and addon = $2 order by lower(skill->>'name'), id`, [user.id, SYS_ADMIN]), isOutside(user)]);
  return rows.map((r) => {
    const older = r.updates ? rows.find((x) => x.id === r.updates && x.kept) : undefined;
    return {
      ...r.skill, id: r.id, server: r.place ? { id: r.place, name: servers.find((s) => s.id === r.place)?.name ?? null } : null,
      ...(r.kept ? {} : { draft: true as const }), ...(older ? { updates: { id: older.id, name: older.skill.name } } : {}),
      on: r.active, ...(outside && !r.outside ? { away: true as const } : {}), used: r.used, usedAt: iso(r.used_at), failedAt: iso(r.failed_at), at: iso(r.updated_at)!,
    };
  });
}
/** Those a request may go by: kept, switched on, for a server that is there, and allowed to go to the AI in use. */
export const skillsFor = async (user: User, servers?: readonly { id: string; name: string }[]): Promise<AddonSkill[]> => (await skillsOf(user, servers ?? (await serversOf(user)))).filter((s) => !s.draft && s.on && !s.away && (!s.server || s.server.name));

/** Writes down a skill that is offered under an answer. */
export async function offerSkill(user: User, chat: string | null, { server, updates, ...skill }: SkillDraft): Promise<SkillRef | null> {
  const place = (await serversOf(user)).find((s) => s.name === server)?.id;
  // Without a name it worked on several, so it is for any.
  if (server && !place) return null;
  await db.query("delete from addon_skills where user_id = $1 and not kept and created_at < now() - make_interval(days => $2)", [user.id, DRAFT_DAYS]);
  const [{ n }] = (await db.query<{ n: number }>("select count(*)::int as n from addon_skills where user_id = $1", [user.id])) as [{ n: number }];
  if (n >= MAX_SKILLS * 1.5) return null;
  const made = id();
  await db.query(
    `insert into addon_skills (id, user_id, addon, place, skill, updates, research_id, outside)
     values ($1, $2, $3, $4, $5::jsonb, (select id from addon_skills where id = $6 and user_id = $2 and kept), (select id from research where id = $7 and user_id = $2), $8)`,
    [made, user.id, SYS_ADMIN, place ?? null, JSON.stringify(skill), updates ?? null, chat, await isOutside(user)],
  );
  return { id: made, name: skill.name };
}

/** The person keeps one that was offered. It takes the place of the one it is a better version of. */
export async function keepSkill(user: User, skillId: string): Promise<void> {
  await db.tx(async (query) => {
    const [row] = (await query(`select ${COLUMNS} from addon_skills where id = $1 and user_id = $2 for update`, [skillId, user.id])) as unknown as Row[];
    if (!row) throw notFound();
    if (row.kept) return;
    const [{ n }] = (await query("select count(*)::int as n from addon_skills where user_id = $1 and kept", [user.id])) as unknown as [{ n: number }];
    if (n >= MAX_SKILLS && !row.updates) throw new HttpError(409, `There is room for ${MAX_SKILLS} skills. Delete one that is no longer needed.`);
    const [older] = row.updates ? ((await query("delete from addon_skills where id = $1 and user_id = $2 returning used, used_at", [row.updates, user.id])) as unknown as Pick<Row, "used" | "used_at">[]) : [];
    // It stays when its chat goes.
    await query("update addon_skills set kept = true, updates = null, research_id = null, used = $2, used_at = $3, updated_at = now() where id = $1", [skillId, older?.used ?? 0, older?.used_at ?? null]);
  });
}
export async function changeSkill(user: User, skillId: string, o: { skill?: Partial<Omit<SkillText, "from">>; on?: boolean; server?: string | null }): Promise<void> {
  if (o.server && !(await serversOf(user)).some((s) => s.id === o.server)) throw notFound();
  const rows = await db.query(
    `update addon_skills set skill = skill || $3::jsonb, active = coalesce($4, active), place = case when $5 then $6 else place end, failed_at = case when $7 then null else failed_at end, updated_at = now()
     where id = $1 and user_id = $2 returning id`,
    [skillId, user.id, JSON.stringify(o.skill ?? {}), o.on ?? null, o.server !== undefined, o.server ?? null, !!o.skill?.steps],
  );
  if (!rows.length) throw notFound();
}
export async function dropSkill(user: User, skillId: string): Promise<void> {
  await db.query("delete from addon_skills where id = $1 and user_id = $2", [skillId, user.id]);
}
/** Lets an AI outside the network read all of them, also those that were kept with one inside. */
export const letOutside = (user: User) => db.query("update addon_skills set outside = true where user_id = $1 and kept", [user.id]);

/** It was gone by: how often, when, and whether it still works. */
export const noteUse = (user: Pick<User, "id">, skillId: string, o: { first: boolean; worked: boolean }) =>
  db.query("update addon_skills set used = used + $3, used_at = now(), failed_at = case when $4 then null else now() end where id = $1 and user_id = $2 and kept", [skillId, user.id, o.first ? 1 : 0, o.worked]);
