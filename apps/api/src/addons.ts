import { hkdfSync } from "node:crypto";
import { z } from "zod";
import { ADDON_IDS, ADDON_USERS, CHAT_ADDONS, addonChoiceOf, chosenServers, forSeveral, MAX_SERVERS_AT_ONCE, FIND_DOCS, MAX_ADDON_ROWS, MAX_ADDON_TABLES, MUSIC, READ_SKILL, RUN_COMMAND, SAVE_COUNTS, SAVE_SKILL, SYS_ADMIN, sysAdminRules, withSource, type AddonAsk, type AddonChoice, type AddonSkill, type AIToolDef, type LooseWord, type AddonAnswer, type AddonId, type ChatAddon, type AddonInfo, type AddonLook, type AddonServer, type AddonTable, type AddonTool, type AddonUndoNow, buildName, type PartBuild, type User } from "@gleamsuite/core";
import { config } from "./config";
import { db, getSetting, setSetting } from "./db";
import { hasDocs } from "./docs";
import { skillsFor } from "./skills";
import { HttpError, id, rateLimiter, sha256 } from "./util";

/*
 * Addons on the server. Each is a container of its own that offers tools over MCP; nothing of it runs in here. This is
 * the one gate to them: an addon has to be switched on by an admin, the person has to be allowed to use it, the tools
 * must be those that were there when it was switched on, and only tools that read are run. What ran is written down.
 * See docs/design/addons.md.
 */

export interface Place {
  addon: AddonId;
  url: string;
  key: string;
}
/** The key is made from the secret, which itself is never sent. The addon makes the same one. */
const doorKey = (addon: AddonId, secret: string) => Buffer.from(hkdfSync("sha256", secret, `gleamsuite/${addon}`, "door", 32)).toString("hex");
export const placeOf = (addon: AddonId): Place | null => {
  const at = addon === SYS_ADMIN ? config.sysAdmin : config.music;
  return at && { addon, url: at.url, key: doorKey(addon, at.secret) };
};
const NAMES: Record<AddonId, Pick<AddonInfo, "name" | "about">> = {
  [SYS_ADMIN]: { name: "Sys:Admin", about: "Ask about your servers. It looks at logs, services, disks and containers, and explains what it finds." },
  [MUSIC]: { name: "Music", about: "Your own music from a folder on your server, on your phone and your computer." },
};
const SECRETS: Record<AddonId, string> = { [SYS_ADMIN]: "SYSADMIN_SECRET", [MUSIC]: "MUSIC_SECRET" };

/* ---- asking the container ---- */

const MOST_ANSWER = 4 * 1024 * 1024;
export class Away extends HttpError {
  constructor(readonly state: "away" | "refused", addon: AddonId) {
    super(502, state === "refused" ? `${NAMES[addon].name} has another secret than GleamSuite. An admin has to set the same ${SECRETS[addon]} for both.` : `${NAMES[addon].name} does not answer. Its container may not be running.`);
  }
}

export async function ask(place: Place, method: string, path: string, o: { person?: string; body?: unknown; seconds?: number; signal?: AbortSignal } = {}): Promise<{ status: number; body: any }> {
  const late = AbortSignal.timeout((o.seconds ?? 30) * 1000);
  let res: Response;
  const parts: Buffer[] = [];
  const { name } = NAMES[place.addon];
  try {
    res = await fetch(`${place.url}${path}`, {
      method,
      redirect: "error",
      signal: o.signal ? AbortSignal.any([late, o.signal]) : late,
      headers: {
        authorization: `Bearer ${place.key}`,
        accept: "application/json",
        ...(o.person ? { "x-gleam-person": o.person } : {}),
        ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    });
    let size = 0;
    for await (const part of (res.body ?? []) as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > MOST_ANSWER) throw new Error("too long");
      parts.push(Buffer.from(part));
    }
  } catch (err) {
    if (o.signal?.aborted) throw o.signal.reason;
    if (late.aborted) throw new HttpError(504, `${name} took too long to answer.`);
    if ((err as Error).message === "too long") throw new HttpError(502, `${name} answered with more than can be taken in.`);
    throw new Away("away", place.addon);
  }
  if (res.status === 401) throw new Away("refused", place.addon);
  try {
    return { status: res.status, body: parts.length ? JSON.parse(Buffer.concat(parts).toString("utf8")) : null };
  } catch {
    throw new Away("away", place.addon);
  }
}

const mcpTools = z.object({
  tools: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z][a-z0-9_]{2,60}$/),
        title: z.string().max(100).optional(),
        description: z.string().max(4_000),
        inputSchema: z.record(z.string(), z.unknown()),
        annotations: z.object({ readOnlyHint: z.boolean().optional() }).passthrough().optional(),
      }),
    )
    .max(40),
});
async function rpc(place: Place, person: string, method: string, params: unknown, o: { seconds?: number; signal?: AbortSignal } = {}): Promise<unknown> {
  const { status, body } = await ask(place, "POST", "/mcp", { person, body: { jsonrpc: "2.0", id: 1, method, params }, ...o });
  if (status !== 200 || !body || body.error || !body.result) throw new HttpError(502, typeof body?.error?.message === "string" ? body.error.message.slice(0, 300) : typeof body?.error === "string" ? body.error.slice(0, 300) : `${NAMES[place.addon].name} gave no answer that can be used.`);
  return body.result;
}

/* ---- what it offers ---- */

interface Offer {
  version: string;
  /** The commit its image was built from; null when it cannot say, as those from before this. */
  build: string | null;
  can: { what: string; about: string }[];
  cannot: string;
  tools: AddonTool[];
}
const aboutIt = z.object({
  version: z.string().max(40),
  build: z.string().regex(/^[0-9a-f]{7,64}$/).nullable().catch(null),
  can: z.array(z.object({ what: z.string().max(60), about: z.string().max(400) })).max(6),
  cannot: z.string().max(400).default(""),
});
const FRESH = 60_000;
const offers = new Map<AddonId, { at: number; key: string; offer: Promise<Offer> }>();

async function offerOf(addon: AddonId, place: Place, now = false): Promise<Offer> {
  const key = `${place.url} ${place.key}`;
  const known = offers.get(addon);
  if (!now && known && known.key === key && Date.now() - known.at < FRESH) return known.offer;
  const offer = (async (): Promise<Offer> => {
    const [about, list] = await Promise.all([ask(place, "GET", "/addon", { seconds: 5 }), addon === SYS_ADMIN ? rpc(place, "gleamsuite", "tools/list", {}, { seconds: 5 }) : { tools: [] }]);
    const told = aboutIt.safeParse(about.body);
    const tools = mcpTools.safeParse(list);
    if (!told.success || !tools.success) throw new HttpError(502, `${NAMES[addon].name} gave no answer that can be used. Its version may not fit this GleamSuite.`);
    return { ...told.data, tools: tools.data.tools.map((t) => ({ name: t.name, title: t.title ?? t.name, description: t.description, parameters: t.inputSchema, reads: t.annotations?.readOnlyHint === true })) };
  })();
  offers.set(addon, { at: Date.now(), key, offer });
  // A container that was away is asked again the next time.
  offer.catch(() => offers.get(addon)?.offer === offer && offers.delete(addon));
  return offer;
}

/* ---- who may use it ---- */

export interface Setting {
  on: boolean;
  who: (typeof ADDON_USERS)[number];
  /** The admin who switched it on. */
  by: string;
  people: string[];
  /** The tools it had then, each with its description and parameters, so that another tool cannot take the place of one. */
  tools: Record<string, string>;
}
const settingKey = (addon: AddonId) => `addon:${addon}`;
export const settingOf = (addon: AddonId) => getSetting<Setting>(settingKey(addon));
const printOf = (t: AddonTool) => sha256(JSON.stringify([t.name, t.title, t.description, t.parameters, t.reads]));
const printsOf = (tools: AddonTool[]) => Object.fromEntries(tools.map((t) => [t.name, printOf(t)]));
const asApproved = (tools: AddonTool[], s: Setting) => tools.length === Object.keys(s.tools).length && tools.every((t) => s.tools[t.name] === printOf(t));

const allowed = (user: User, s: Setting | null): s is Setting =>
  !!s?.on && ((s.who === "admins" && user.isAdmin) || (s.who === "chosen" && s.people.includes(user.id)) || (s.by === user.id && user.isAdmin));

/** Whether this person may use it, without asking the container. */
export const mayUse = async (user: User, addon: AddonId): Promise<boolean> => !!placeOf(addon) && allowed(user, await settingOf(addon));

export async function gate(user: User, addon: AddonId): Promise<{ place: Place; setting: Setting }> {
  const place = placeOf(addon);
  const setting = place && (await settingOf(addon));
  if (!place || !setting?.on) throw new HttpError(404, `${NAMES[addon].name} is not switched on in this workspace.`);
  if (!allowed(user, setting)) throw new HttpError(403, `You may not use ${NAMES[addon].name}. Ask an admin of this workspace.`);
  return { place, setting };
}

export async function addonsFor(user: User, admin: boolean): Promise<AddonInfo[]> {
  const out: AddonInfo[] = [];
  for (const addon of ADDON_IDS) {
    const place = placeOf(addon);
    const setting = await settingOf(addon);
    const mine = !!place && allowed(user, setting);
    if (!admin) {
      if (mine) out.push({ id: addon, ...NAMES[addon], mine });
      continue;
    }
    let state: NonNullable<AddonInfo["admin"]>["state"] = "missing";
    let offer: Offer | null = null;
    if (place) {
      try {
        offer = await offerOf(addon, place, true);
        state = setting?.on && !asApproved(offer.tools, setting) ? "changed" : "ready";
      } catch (err) {
        state = err instanceof Away ? err.state : "away";
      }
    }
    out.push({
      id: addon, ...NAMES[addon], mine,
      admin: {
        on: !!setting?.on, who: setting?.who ?? "me", people: setting?.people ?? [], state, version: offer?.version ?? null, can: offer?.can ?? [], cannot: offer?.cannot ?? "",
        tools: (offer?.tools ?? []).map((t) => ({ title: t.title, reads: t.reads, ...(state === "changed" && setting!.tools[t.name] !== printOf(t) ? { fresh: true } : {}) })),
      },
    });
  }
  return out;
}

/** What an admin sets. Switching on, and saying yes to other tools, takes the tools as they are now. */
export async function setAddon(user: User, addon: AddonId, o: { on?: boolean; who?: Setting["who"]; people?: string[]; agree?: boolean }): Promise<void> {
  const place = placeOf(addon);
  const before = await settingOf(addon);
  const s: Setting = before ?? { on: false, who: "me", by: user.id, people: [], tools: {} };
  if ((o.on && !s.on) || o.agree) {
    if (!place) throw new HttpError(409, `${NAMES[addon].name} is not installed yet.`);
    s.tools = printsOf((await offerOf(addon, place, true)).tools);
  }
  // "Only me" is whoever says so.
  if ((o.on && !s.on) || o.who === "me") s.by = user.id;
  if (o.on !== undefined) s.on = o.on;
  if (o.who) s.who = o.who;
  if (o.people) s.people = (await db.query<{ id: string }>("select id from users where id = any($1::text[]) and disabled_at is null", [o.people])).map((r) => r.id);
  await setSetting(settingKey(addon), s);
}

/** Which build every part is, so that an admin sees whether an update took all of them. */
export async function buildsNow(): Promise<PartBuild[]> {
  const parts: PartBuild[] = [{ name: "Server", build: buildName(process.env.GLEAMSUITE_BUILD) }];
  for (const addon of ADDON_IDS) {
    const place = placeOf(addon);
    if (!place) continue;
    const offer = await offerOf(addon, place, true).catch(() => null);
    parts.push({ name: NAMES[addon].name, build: buildName(offer?.build), ...(offer ? {} : { away: true }) });
  }
  return parts;
}

/* ---- its tools, for the assistant ---- */

/** Many looks in a row are normal; a model that goes round in circles is stopped. */
const allowCall = rateLimiter(90, 60 * 1000);

/** The tools the assistant may use, while they are still the ones an admin said yes to: those that read, and the one that waits for a yes each time. */
export async function addonTools(user: User, addon: ChatAddon): Promise<AddonTool[]> {
  const { place, setting } = await gate(user, addon);
  const { tools } = await offerOf(addon, place);
  if (!asApproved(tools, setting)) throw new HttpError(409, `${NAMES[addon].name} offers other tools than when it was switched on. An admin has to look at them in Settings, under Addons, before it goes on.`);
  return tools.filter((t) => t.reads || t.name === RUN_COMMAND);
}

const text = (most: number) => z.string().transform((s) => s.slice(0, most));
const cell = z.union([z.number(), text(300)]);
const undoFiles = z.array(z.object({ path: text(900), how: z.enum(["changed", "removed", "made"]) })).max(40);
/** What more there is to a command that changed something. */
export const lookMore = {
  wrote: z.object({ id: z.string().max(64), n: z.number().int().min(0).max(100) }).optional(),
  undo: z.object({ id: z.string().max(64), on: z.string().max(100), files: undoFiles }).optional(),
  shut: z.object({ why: text(400), back: z.boolean() }).optional(),
  open: z.object({ ask: z.string().max(64), on: z.string().max(100) }).optional(),
};
const answered = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: text(60_000) })).max(20),
  isError: z.boolean().optional(),
  structuredContent: z
    .object({
      server: text(100),
      serverId: text(100),
      ran: z
        .array(
          z.object({
            title: text(100), command: text(2_000), unseen: text(200).optional(), shut: lookMore.shut,
            undo: z.object({ id: z.string().max(64), files: undoFiles }).optional(),
            wrote: z.object({ text: text(110_000), cut: z.boolean().default(false), code: z.number().int().nullable().optional() }).optional(),
          }),
        )
        .max(20),
      asks: z
        .object({
          id: z.string().max(64), server: text(100), serverId: text(100), user: text(100), command: z.string().min(1).max(2_000), admin: z.boolean(), password: z.boolean(), why: text(300),
          warnings: z.array(text(300)).max(20),
          // An addon from before there was this does not say it: then it is asked, rather than not.
          sure: z.boolean().default(true), copies: z.array(text(300)).max(20).default([]), guarded: z.boolean().default(false),
        })
        .optional(),
      counted: text(80).optional(),
      tables: z
        .array(
          z.object({
            id: text(40), title: text(80), columns: z.array(text(60)).min(1).max(12), rows: z.array(z.array(cell).max(12)).transform((r) => r.slice(0, MAX_ADDON_ROWS)),
            chart: z.object({ kind: z.enum(["line", "column", "bar"]), values: z.array(z.number().int().min(1).max(11)).min(1).max(6), title: text(100) }).optional(),
          }),
        )
        .transform((t) => t.slice(0, MAX_ADDON_TABLES))
        .optional(),
    })
    .optional(),
});

const KEPT_DAYS = 90;
let cleared = 0;

/** Runs one tool, and writes down what ran. */
export async function callAddon(user: User, addon: ChatAddon, name: string, args: Record<string, unknown>, o: { chat?: string | null; signal?: AbortSignal; approved?: AddonAsk; next?: readonly AddonAsk[] } = {}): Promise<AddonAnswer> {
  const { place } = await gate(user, addon);
  const tool = (await addonTools(user, addon)).find((t) => t.name === name);
  if (!tool) throw new HttpError(404, `There is no tool called ${name.slice(0, 60)} that may be used.`);
  // What the person said yes to is no model going round in circles.
  if (!o.approved && !allowCall(user.id)) throw new HttpError(429, "Too many looks at once. Wait a minute.");
  o.signal?.throwIfAborted();
  const begun = Date.now();
  // One that changes something stands in the list before it runs: whatever happens then, it is known that it was sent.
  const sent: AddonLook[] = o.approved ? [{ server: o.approved.server, title: o.approved.admin ? "Command, as administrator" : "Command", command: o.approved.command, agreed: true, open: { ask: o.approved.id, on: o.approved.serverId } }] : [];
  let server: string | null = o.approved?.serverId ?? null;
  let looks: AddonLook[] = sent;
  let ok = false;
  let waits = false;
  const row = id();
  const write = () => db.query(
    `insert into addon_log (id, user_id, addon, place, tool, looks, ok, ms, research_id) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, (select id from research where id = $9 and user_id = $2))
     on conflict (id) do update set place = excluded.place, looks = excluded.looks, ok = excluded.ok, ms = excluded.ms`,
    [row, user.id, addon, server, name, JSON.stringify(looks), ok, Date.now() - begun, o.chat ?? null]);
  let wrote: { n: number; text: string; cut: boolean; ended: { code: number | null } | null }[] = [];
  // It belongs to the chat, and is not kept for one that was deleted meanwhile.
  const keep = () => db.query(
    `insert into addon_output (log_id, n, research_id, text, cut, ended)
     select $1, w.n, r.id, w.text, w.cut, w.ended from jsonb_to_recordset($2::jsonb) as w(n int, text text, cut boolean, ended jsonb) left join research r on r.id = $3 and r.user_id = $4
     where $3::text is null or r.id is not null`,
    [row, JSON.stringify(wrote).replaceAll("\\u0000", ""), o.chat ?? null, user.id]);
  if (o.approved) await write();
  try {
    const got = answered.safeParse(await rpc(place, user.id, "tools/call", { name, arguments: args, ...(o.approved ? { _meta: { approved: o.approved.id, next: o.next?.map((a) => a.id) ?? [] } } : {}) }, { seconds: o.approved ? 1_000 : 180, signal: o.signal }));
    if (!got.success) throw new HttpError(502, "Sys:Admin gave no answer that can be used.");
    const { content, structuredContent: more, isError } = got.data;
    // It never ran then: the addon says why.
    if (!more) looks = [];
    server = more?.serverId ?? server;
    // One that can change something has to come back with its question first.
    if (!tool.reads && !o.approved && !isError && !more?.asks) throw new HttpError(502, "Sys:Admin did something without asking. Its version may not fit this GleamSuite.");
    if (more?.asks && !o.approved) {
      waits = true;
      return { server: more.server, text: "", bad: false, looks: [], tables: [], asks: more.asks };
    }
    looks = (more?.ran ?? []).map((r, n) => ({ server: more!.server, title: r.title, command: r.command, ...(r.unseen ? { unseen: r.unseen } : {}), ...(o.approved ? { agreed: true } : {}), ...(r.undo ? { undo: { ...r.undo, on: more!.serverId } } : {}), ...(r.shut ? { shut: r.shut } : {}), ...(r.wrote ? { wrote: { id: row, n } } : {}) }));
    wrote = (more?.ran ?? []).flatMap(({ wrote: w }, n) => (w ? [{ n, text: w.text, cut: w.cut, ended: w.code === undefined ? null : { code: w.code } }] : []));
    ok = !isError;
    return { server: more?.server ?? null, text: content.map((c) => c.text).join("\n"), bad: !!isError, looks, counted: more?.counted, tables: (more?.tables ?? []) as AddonTable[] };
  } catch (err) {
    const unheard = o.signal?.aborted || (err instanceof HttpError && err.status === 504) || (err instanceof Away && err.state === "away");
    if (!o.approved || !unheard) {
      if (o.approved) looks = [];
      throw err;
    }
    // It was on its way, and nobody heard how it ended.
    return { server: o.approved.server, text: `${o.signal?.aborted ? "The user stopped this while it ran" : "Nothing came back about this"}, so nobody knows how far it got. A part of it may be done. Look before you say or do anything about it.`, bad: true, looks, tables: [] };
  } finally {
    if (!waits) await write();
    // Without it only the button leads nowhere: that is no reason to lose the answer.
    if (wrote.length) await keep().catch(() => {});
    if (Date.now() - cleared > 24 * 3600_000) {
      cleared = Date.now();
      await db.query("delete from addon_log where at < now() - make_interval(days => $1)", [KEPT_DAYS]);
    }
  }
}

/* ---- a person's servers ---- */

/** One request about a person's own servers, passed on as it is. The addon checks everything in it. */
export async function serverAsk(user: User, method: string, path: string, body?: unknown, seconds = 60): Promise<any> {
  const { place } = await gate(user, SYS_ADMIN);
  const { status, body: said } = await ask(place, method, `/servers${path}`, { person: user.id, body, seconds });
  if (status >= 400) throw new HttpError(status, typeof said?.error === "string" ? said.error.slice(0, 500) : "Sys:Admin could not do that.");
  return said;
}

/** Puts back what a command changed. Written down like what ran, with the chat it was asked in. */
export async function undoOn(user: User, server: string, undo: string, anyway: boolean): Promise<{ undone: true } | { others: string[] }> {
  const begun = Date.now();
  const all = (await serverAsk(user, "GET", `/${server}/undos`)).undos as AddonUndoNow[];
  const files = all.find((u) => u.id === undo)?.files ?? [];
  let ok = false;
  try {
    const said = z.union([z.object({ undone: z.literal(true) }), z.object({ others: z.array(text(900)).max(40) })]).parse(await serverAsk(user, "POST", `/${server}/undo`, { undo, anyway }, 400));
    ok = "undone" in said;
    return said;
  } finally {
    if (ok) {
      const name = (await serversOf(user).catch(() => [])).find((s) => s.id === server)?.name ?? "";
      const [was] = await db.query<{ research_id: string | null; at: Date }>("select research_id, at from addon_log where user_id = $1 and place = $2 and (looks @> $3::jsonb or looks @> $4::jsonb) order by at limit 1", [user.id, server, JSON.stringify([{ undo: { id: undo } }]), JSON.stringify([{ open: { ask: all.find((u) => u.id === undo)?.ask ?? "-" } }])]);
      const looks: AddonLook[] = [{ server: name, title: "Undone", command: files.map((f) => `${f.how === "made" ? "Taken away" : "Put back"}: ${f.path}`).join("\n").slice(0, 2_000) }];
      await db.query("insert into addon_log (id, user_id, addon, place, tool, looks, ok, ms, research_id) values ($1, $2, $3, $4, 'undo', $5::jsonb, true, $6, $7)", [id(), user.id, SYS_ADMIN, server, JSON.stringify(looks), Date.now() - begun, was?.research_id ?? null]);
    }
  }
}

/** What the person took back lately: the model read that it was done, and would go by that. No names of files, which this chat may not know. */
async function takenBack(user: User, servers: AddonServer[]): Promise<string> {
  const rows = await db.query<{ place: string; mins: number }>(
    "select place, floor(extract(epoch from now() - at) / 60)::int as mins from addon_log where user_id = $1 and addon = $2 and tool = 'undo' and at > now() - interval '1 day' order by at desc limit 5", [user.id, SYS_ADMIN]);
  const lines = rows.flatMap((r) => {
    const name = servers.find((s) => s.id === r.place)?.name;
    return name ? [`"${name}", ${r.mins < 1 ? "just now" : r.mins < 90 ? `${r.mins} minutes ago` : `${Math.round(r.mins / 60)} hours ago`}`] : [];
  });
  return lines.length ? `\n\nThe user tapped Undo on: ${lines.join("; ")}. The app put the files back that a command before that had changed. So look at how they are now, and do not take that change to be in place.` : "";
}
/** What a chat is about, as a screen says it. */
export const addonChoice = z
  .object({ id: z.enum(CHAT_ADDONS), on: z.string().max(64).nullable(), some: z.array(z.string().max(64)).max(MAX_SERVERS_AT_ONCE).optional() })
  .transform(({ id, on, some }): AddonChoice => (some?.length ? addonChoiceOf(id, some) : { id, on }));
export const serversOf = async (user: User): Promise<AddonServer[]> => (await serverAsk(user, "GET", "")).servers as AddonServer[];

/** What a step of the model is given in a chat of Sys:Admin: the tools, the rules with the list of servers, and what of the servers has to be hidden. */
export async function addonStep(user: User, choice: AddonChoice, o: { model?: string | null; web: boolean }): Promise<{ tools: AIToolDef[]; rules: string; words: LooseWord[]; skills: AddonSkill[]; chosen: { id: string; name: string }[] }> {
  const [tools, servers, own] = await Promise.all([addonTools(user, choice.id), serversOf(user), hasDocs(user, o.model)]);
  // A skill is made of commands, so there are none where no command can run.
  const runs = tools.some((t) => t.name === RUN_COMMAND);
  const [skills, undone] = runs ? await Promise.all([skillsFor(user, servers), takenBack(user, servers)]) : [[], ""];
  const chosen = chosenServers(servers, choice);
  return {
    chosen: chosen.map(({ id, name }) => ({ id, name })),
    tools: [
      ...tools.map(({ name, description, parameters }) => forSeveral({ name, description, parameters } as AIToolDef, chosen.length)).map((t) => (t.name === RUN_COMMAND && (own || o.web) ? withSource(t) : t)),
      ...(own ? [FIND_DOCS] : []), ...(skills.length ? [READ_SKILL] : []), ...(runs ? [SAVE_SKILL] : []), SAVE_COUNTS,
    ],
    rules: sysAdminRules(servers, chosen.map((s) => s.id), tools.map((t) => t.name), { own, web: o.web }, skills) + undone,
    words: servers.flatMap(wordsOf),
    skills,
  };
}

const COMMON_LOGIN = /^(?:root|admin|administrator|ubuntu|debian|centos|fedora|rocky|almalinux|ec2-user|opc|user|deploy|pi)$/i;
/** What gives a server away to an AI service outside. The name a person gave it goes along, unless it is an address too. */
function wordsOf(s: AddonServer): LooseWord[] {
  // “This machine itself” is called the same on every machine.
  const isAddress = (w: string) => /[.:]/.test(w) && w.length > 3 && !/^127\./.test(w);
  const above = /[a-z]/i.test(s.host) ? s.host.split(".").slice(1).join(".") : "";
  return [
    ...[s.host, ...(above.split(".").length > 1 && !/^(?:co|com|org|net|ac|gov)\.[a-z]{2}$/i.test(above) ? [above] : []), s.name].filter(isAddress).map((text) => ({ text, kind: "host" as const })),
    ...(COMMON_LOGIN.test(s.user) || s.user.length < 3 ? [] : [{ text: s.user, kind: "account" as const }]),
  ];
}
