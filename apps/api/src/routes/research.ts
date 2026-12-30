import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { CODE_CHARS, MOST_BY_HAND, endsOf, MAX_LOOKS_KEPT, MAX_RAN_SEVERAL, MAX_SERVERS_AT_ONCE, MAX_ADDON_ROWS, MAX_ADDON_TABLES, CORRECTION_CHARS, CORRECTION_SOURCE_CHARS, MAX_BROUGHT, RESEARCH_TITLE, aboutLooks, namesSubject, withinLook, type LookBlock, pickAnswers, pickSaved, researchTitle, withoutTitles, type FileResearch, type SavedAnswer, type SavedPick, type SavedText, type MapView, type Research, type ResearchCheck, type ResearchInfo, type SavedTurn, type WebMedia } from "@gleamsuite/core";
import { addonChoice, lookMore } from "../addons";
import { getCtx, holdReply, requireAdmin, requireUser } from "../auth";
import { requireAccess } from "../access";
import { db, setSetting } from "../db";
import { SOURCE_COLUMNS, fileResearch, listResearch, ownResearch, passOnResearch, purgeResearch, requireResearchOn, researchOn, roomLeft, saveSource, toSource, type SourceRow } from "../research";
import { researchZip } from "../research-zip";
import { readAll, storage } from "../storage";
import { HttpError, contentDisposition, id, notFound, rateLimiter } from "../util";
import { fetchImage } from "../webpage";
import { signedMedia } from "../websearch";
import { filesMayGo, isLocalEndpoint, resolveConfig } from "../aiConfig";
import { Shield, withName } from "../shield";
import { labelledWord, lookOf, looseWord, referenceTexts } from "./ai";

/** One saved question and answer; an answer is some pages long at most. */
const TURN_CHARS = 1_200_000;
/** What an answer about servers can do without, rather than being lost with its way back: the longest of it first. */
function fitted(turn: SavedTurn): string {
  // Postgres refuses the null character in text.
  const json = () => JSON.stringify(turn).replaceAll("\\u0000", "");
  let text = json();
  if (text.length > TURN_CHARS && turn.ran) {
    turn.ran = turn.ran.map((r) => ({ ...r, text: endsOf(r.text, 600) }));
    text = json();
  }
  while (text.length > TURN_CHARS && turn.counts?.length) {
    turn.counts = turn.counts.slice(0, -1);
    text = json();
  }
  return text;
}
/** Answers are small, so a full storage still takes a few: losing one is worse than going a little over. */
const GRACE = 5 * 1024 * 1024;
const MAX_CHECKS = 500;
/** A new subject every couple of seconds is no person asking. */
const allowNew = rateLimiter(30, 60 * 1000);

const line = z.string().max(2_000);
const link = z.string().max(4_000);
const cell = z.union([z.number(), z.string().max(300)]);
/** Numbers that a program counted, as charts and spreadsheets are made of them. */
export const addonCount = z.object({
  title: z.string().max(240),
  server: z.string().max(100),
  tables: z
    .array(
      z.object({
        id: z.string().max(40), title: z.string().max(80), columns: z.array(z.string().max(60)).min(1).max(12), rows: z.array(z.array(cell).max(12)).max(MAX_ADDON_ROWS),
        chart: z.object({ kind: z.enum(["line", "column", "bar"]), values: z.array(z.number().int().min(1).max(11)).min(1).max(6), title: z.string().max(100) }).optional(),
      }),
    )
    .max(MAX_ADDON_TABLES),
});
/** What a person made of a program by hand: see code.ts in core. */
const handMade = z.array(z.object({ text: z.string().max(CODE_CHARS), of: z.string().max(80).optional() })).max(MOST_BY_HAND);
const savedTurn = z.object({
  ask: z.string().max(60_000),
  said: z.string().max(200_000),
  proposed: z.array(line).max(200).default([]),
  mine: handMade.optional(),
  on: z.string().max(80).optional(),
  outcome: z.enum(["applied", "discarded", "pending", "none"]),
  added: z.array(z.string().max(40_000)).max(20).optional(),
  question: z.string().max(4_000).optional(),
  offered: z.array(line).max(10).optional(),
  sources: z.array(z.object({ title: line, url: link, discovered: z.boolean().optional() })).max(60).optional(),
  media: z
    .array(
      z.object({
        kind: z.enum(["photo", "video"]), title: line, page: link, thumb: link, full: link.optional(),
        length: z.string().max(20).optional(), author: z.string().max(300).optional(), lead: z.boolean().optional(),
      }),
    )
    .max(40)
    .optional(),
  map: z.custom<MapView>((v) => typeof v === "object" && v !== null && Array.isArray((v as MapView).places)).optional(),
  from: z.array(z.string().max(64)).max(60).optional(),
  seen: z.array(z.object({ title: line, url: link, snippet: line, date: z.string().max(40).optional() })).max(60).optional(),
  bare: z.enum(["none", "nothing"]).optional(),
  with: z.array(z.object({ id: z.string().max(64), title: line })).max(MAX_BROUGHT).optional(),
  back: z.array(z.string().max(64)).max(500).optional(),
  open: z.boolean().optional(),
  loose: z.array(looseWord).max(400).optional(),
  looks: z.array(z.object({ server: z.string().max(100), title: z.string().max(100), command: z.string().max(2_000), unseen: z.string().max(200).optional(), missed: z.string().max(2_000).optional(), agreed: z.boolean().optional(), ...lookMore })).max(MAX_LOOKS_KEPT).optional(),
  ran: z
    .array(
      z.object({
        id: z.string().max(200), at: z.string().max(40), when: z.string().max(60), tool: z.string().max(100), args: z.record(z.string().max(60), z.unknown()), server: z.string().max(100), text: z.string().max(5_000), unseen: z.string().max(600).optional(),
        end: z.enum(["ok", "failed", "no", "none"]),
      }),
    )
    .max(MAX_RAN_SEVERAL)
    .optional(),
  by: z.array(z.object({ id: z.string().max(64), name: z.string().max(100) })).max(6).optional(),
  skill: z.object({ id: z.string().max(64), name: z.string().max(100) }).optional(),
  doubt: z.object({ unlooked: z.boolean().optional(), left: z.array(z.string().max(100)).max(MAX_SERVERS_AT_ONCE).optional(), names: z.array(z.string().max(120)).max(12).optional(), written: z.array(z.string().max(120)).max(12).optional() }).optional(),
  docs: z.array(z.object({ title: z.string().max(500), fileId: z.string().max(64).optional(), kind: z.string().max(20).optional(), url: z.string().max(2_000).optional(), at: z.string().max(200).optional(), used: z.literal(true).optional() })).max(12).optional(),
  counts: z.array(addonCount).max(MAX_SERVERS_AT_ONCE).optional(),
  hid: z.array(labelledWord).max(200).optional(),
  labelled: z.boolean().optional(),
});

/** Where someone was is never kept, nor a way that starts there: its line would show the place. */
function withoutMe(map: MapView): MapView {
  if (!map.from?.me) return map;
  const { from: _from, route: _route, ...rest } = map;
  return rest;
}

/** The web address behind a picture this server passed on, if it did. */
function pictureOf(thumb: string): string | null {
  const q = /^\/api\/ai\/media\?(.+)$/.exec(thumb)?.[1];
  if (!q) return null;
  const params = new URLSearchParams(q);
  const url = params.get("u") ?? "";
  return url && signedMedia(url, params.get("s") ?? "") ? url : null;
}

/** Keeps the small pictures shown with an answer, so they are still there when their sites are not. */
async function savePictures(userId: string, researchId: string, key: string, media: WebMedia[]): Promise<void> {
  let changed = false;
  const kept: WebMedia[] = [];
  for (const m of media) {
    const url = pictureOf(m.thumb);
    let thumb = m.thumb;
    if (url) {
      try {
        const picture = await fetchImage(url);
        const saved = await saveSource(userId, researchId, { kind: "picture", title: m.title, url: m.page, file: { body: picture.body, mime: picture.type } });
        if (!saved.note) {
          thumb = `/api/research/${researchId}/sources/${saved.id}/file`;
          changed = true;
        }
      } catch {
        /* The picture could not be fetched: its address stays. */
      }
    }
    kept.push({ ...m, thumb });
  }
  if (changed) await db.query("update research_turns set turn = jsonb_set(turn, '{media}', $3::jsonb) where research_id = $1 and key = $2", [researchId, key, JSON.stringify(kept)]);
}

export async function researchRoutes(app: FastifyInstance) {
  /** Everything kept, newest first; with `trash`, what is waiting in the trash. */
  app.get("/research", async (req): Promise<{ on: boolean; research: ResearchInfo[] }> => {
    const user = await requireUser(req);
    const { trash } = z.object({ trash: z.string().optional() }).parse(req.query);
    // A subject whose first question never got an answer has nothing in it to show.
    const all = await listResearch(user.id, !!trash);
    return { on: await researchOn(), research: all.filter((r) => r.questions > 0) };
  });

  /**
   * A new subject, named after its first question. What the assistant of a file looks up belongs to the file: that is
   * one subject with the file's name, however often it is asked.
   */
  app.post("/research", async (req): Promise<{ id: string; title: string }> => {
    const user = await requireUser(req);
    await requireResearchOn();
    const body = z.object({ ask: z.string().max(60_000), fileId: z.string().max(64).optional(), quick: z.boolean().default(false), chat: z.boolean().default(false), addon: addonChoice.optional() }).parse(req.body);
    const file = body.fileId ? (await requireAccess(await getCtx(req), body.fileId, "viewer")).file : null;
    if (file) {
      const [has] = await db.query<{ id: string; title: string }>("select id, title from research where user_id = $1 and file_id = $2 and trashed_at is null order by created_at limit 1", [user.id, file.id]);
      if (has) return has;
    }
    if (!allowNew(user.id)) throw new HttpError(429, "Too many new subjects. Wait a minute and try again.");
    // Those that were begun and never answered are cleared away here.
    const empty = await db.query<{ id: string }>(
      "select id from research r where user_id = $1 and created_at < now() - interval '1 day' and not exists (select 1 from research_turns t where t.research_id = r.id)",
      [user.id],
    );
    for (const r of empty) await purgeResearch(r.id);
    const researchId = id();
    const title = (file?.name || researchTitle(body.ask)).slice(0, RESEARCH_TITLE);
    const addon = body.chat && !file ? body.addon : undefined;
    await db.query("insert into research (id, user_id, title, file_id, quick, kind, addon, addon_on, addon_some) values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)", [researchId, user.id, title, file?.id ?? null, body.quick && !body.chat && !file, body.chat && !file ? "chat" : "research", addon?.id ?? null, addon?.on ?? null, addon?.some ? JSON.stringify(addon.some) : null]);
    if (file) await db.query("insert into research_made (research_id, file_id, written) values ($1, $2, true) on conflict do nothing", [researchId, file.id]);
    return { id: researchId, title };
  });

  app.get("/research/:id", async (req): Promise<Research> => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const [info, turns, sources, made] = await Promise.all([
      listResearch(user.id, !!row.trashed_at, row.id),
      db.query<{ key: string; n: number; turn: SavedTurn; created_at: Date }>("select key, n, turn, created_at from research_turns where research_id = $1 order by n", [row.id]),
      db.query<SourceRow>(`select ${SOURCE_COLUMNS} from research_sources where research_id = $1 order by read_at, id`, [row.id]),
      db.query<{ id: string; name: string; kind: string; created_at: Date; trashed_at: Date | null }>(
        "select f.id, f.name, f.kind, m.created_at, f.trashed_at from research_made m join files f on f.id = m.file_id where m.research_id = $1 and m.written and f.owner_id = $2 order by m.created_at",
        [row.id, user.id],
      ),
    ]);
    return {
      info: info[0]!,
      turns: turns.map((t) => ({ key: t.key, n: t.n, at: new Date(t.created_at).toISOString(), turn: t.turn })),
      sources: sources.map(toSource),
      checks: (row.checks as ResearchCheck[]) ?? [],
      made: made.map((m) => ({ id: m.id, name: m.name, kind: m.kind, at: new Date(m.created_at).toISOString(), trashed: !!m.trashed_at })),
    };
  });

  /** Its name, to the trash or back, and from a quick question or a chat to research. Nothing else about it can change. */
  app.patch("/research/:id", async (req) => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const body = z.object({ title: z.string().trim().min(1).max(RESEARCH_TITLE).optional(), trashed: z.boolean().optional(), quick: z.literal(false).optional() }).parse(req.body);
    if (body.quick === false && (row.quick || row.kind === "chat")) {
      await requireResearchOn();
      await db.query("update research set quick = false, kind = 'research', updated_at = now() where id = $1", [row.id]);
    }
    if (body.title !== undefined) await db.query("update research set title = $2 where id = $1", [row.id, body.title]);
    if (body.trashed !== undefined) await db.query("update research set trashed_at = case when $2 then coalesce(trashed_at, now()) end where id = $1", [row.id, body.trashed]);
    return { ok: true };
  });

  /** For good. Only from the trash, so one wrong click loses nothing; a subject nobody saw an answer in may go at once. */
  app.delete("/research/:id", async (req) => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    if (!row.trashed_at) {
      const [has] = await db.query<{ n: number }>("select count(*)::int as n from research_turns where research_id = $1", [row.id]);
      if (has?.n) throw new HttpError(400, "Move it to the trash first");
    }
    await purgeResearch(row.id);
    return { ok: true };
  });

  /**
   * Keeps one question and its answer. Sent again under the same key, only what came of it is taken over (changes
   * applied or not, and what was offered next): what was asked and answered stays as it was first saved.
   */
  app.put("/research/:id/turns/:key", { bodyLimit: 2 * 1024 * 1024 }, async (req): Promise<{ n: number }> => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const params = z.object({ id: z.string().max(64), key: z.string().min(6).max(64) }).parse(req.params);
    const row = await ownResearch(user.id, params.id);
    // `given` are the files, or folders of them, that the person attached or let the AI open.
    // `at` is for searches that a browser kept from before, which keep their day.
    const body = z.object({ turn: savedTurn, files: z.array(z.string().max(64)).max(24).optional(), given: z.array(z.string().max(64)).max(2_000).optional(), at: z.string().datetime().optional() }).parse(req.body);
    const at = body.at && Date.parse(body.at) < Date.now() ? new Date(body.at) : new Date();
    const before = await db.query<{ n: number }>(
      `update research_turns set turn = turn || $3::jsonb where research_id = $1 and key = $2 returning n`,
      [row.id, params.key, JSON.stringify({ outcome: body.turn.outcome, ...(body.turn.offered ? { offered: body.turn.offered } : {}), ...(body.turn.skill ? { skill: body.turn.skill } : {}) })],
    );
    if (before[0]) return { n: before[0].n };
    await requireResearchOn();
    if (row.trashed_at) throw new HttpError(409, "This research is in the trash. Restore it to go on with it.");
    if ((await roomLeft(user.id)) < -GRACE) throw new HttpError(413, "Your storage is full, so this answer is not saved. Delete files or old research to make room.");
    const turn: SavedTurn = { ...body.turn, ...(body.turn.map ? { map: withoutMe(body.turn.map) } : {}) };
    // Files of their own that were read may change later, so the text is kept as it was for this answer. The server
    // reads it itself: what is kept here never comes from the browser.
    if (body.files?.length) {
      const texts = await referenceTexts(ctx, body.files);
      const given = new Set(body.given ?? []);
      const ids: string[] = [];
      for (const t of texts) ids.push((await saveSource(user.id, row.id, { kind: "file", title: t.name, fileId: t.id, text: t.text, given: given.has(t.id) || given.has(t.attached) })).id);
      if (ids.length) turn.from = [...new Set([...(turn.from ?? []), ...ids])];
    }
    const json = fitted(turn);
    if (json.length > TURN_CHARS) throw new HttpError(413, "This answer is too long to save");
    const saved = await db.query<{ n: number }>(
      `insert into research_turns (id, research_id, key, n, turn, size, created_at)
       select $1, $2, $3, coalesce(max(n), 0) + 1, $4::jsonb, $5, $6::timestamptz from research_turns where research_id = $2
       on conflict (research_id, key) do update set key = excluded.key returning n`,
      [id(), row.id, params.key, json, Buffer.byteLength(json), at.toISOString()],
    );
    await db.query("update research set updated_at = $2, created_at = least(created_at, $2::timestamptz) where id = $1", [row.id, at.toISOString()]);
    if (turn.media?.length) void savePictures(user.id, row.id, params.key, turn.media).catch((err) => req.log.warn({ err }, "Pictures of a research answer could not be kept"));
    return { n: saved[0]!.n };
  });

  /** Keeps what a person made of a program by hand, with the answer it came with. All of it at once, so it can be sent again. */
  app.put("/research/:id/turns/:key/code", { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const user = await requireUser(req);
    const params = z.object({ id: z.string().max(64), key: z.string().min(6).max(64) }).parse(req.params);
    const row = await ownResearch(user.id, params.id);
    const { mine } = z.object({ mine: handMade }).parse(req.body);
    if (row.trashed_at) throw new HttpError(409, "This research is in the trash. Restore it to go on with it.");
    const json = JSON.stringify({ mine }).replaceAll("\\u0000", "");
    if (json.length > TURN_CHARS) throw new HttpError(413, "These changes are too long to keep. Save the program to your Drive instead.");
    if ((await roomLeft(user.id)) < -GRACE) throw new HttpError(413, "Your storage is full, so this change is not saved. Delete files or old research to make room.");
    const saved = await db.query(
      "update research_turns set turn = turn || $3::jsonb, size = octet_length((turn || $3::jsonb)::text) where research_id = $1 and key = $2 returning n",
      [row.id, params.key, json],
    );
    if (!saved[0]) throw new HttpError(404, "That answer is gone");
    await db.query("update research set updated_at = now() where id = $1", [row.id]);
    return { ok: true };
  });

  /**
   * Goes on from one question in a subject of its own: that question and its answer, with the sources it was answered
   * from or with all of them. They are copies, so nothing is missing where they came from. With `move` the question
   * leaves the old subject, for one that was never about it; sources only it had read go with it.
   */
  app.post("/research/:id/branch", async (req): Promise<{ id: string; title: string }> => {
    const user = await requireUser(req);
    await requireResearchOn();
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const body = z.object({ key: z.string().max(64), sources: z.enum(["own", "all"]).default("own"), move: z.boolean().default(false) }).parse(req.body);
    const turns = await db.query<{ key: string; turn: SavedTurn; size: number; created_at: Date }>("select key, turn, size, created_at from research_turns where research_id = $1 order by n", [row.id]);
    const one = turns.find((t) => t.key === body.key);
    if (!one) throw notFound();
    const move = body.move && turns.length > 1;
    if (!allowNew(user.id)) throw new HttpError(429, "Too many new subjects. Wait a minute and try again.");
    if ((await roomLeft(user.id)) < -GRACE) throw new HttpError(413, "Your storage is full. Delete files or old research to make room.");
    const picture = new RegExp(`^/api/research/${row.id}/sources/([^/]+)/file$`);
    const picturesOf = (t: SavedTurn) => (t.media ?? []).flatMap((m) => picture.exec(m.thumb)?.[1] ?? []);
    const read = new Set([...(one.turn.from ?? []), ...picturesOf(one.turn)]);
    const all = await db.query<SourceRow & { text: string }>(`select ${SOURCE_COLUMNS}, text from research_sources where research_id = $1 and deleted_at is null order by read_at, id`, [row.id]);
    const title = researchTitle(one.turn.ask.split("<handoff_material>")[0]!).slice(0, RESEARCH_TITLE);
    const to = id();
    // Only what was decided about sentences of this answer is about it.
    const plain = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const said = plain(one.turn.said);
    const checks = ((row.checks as ResearchCheck[]) ?? []).filter((c) => said.includes(plain(c.text)));
    await db.query("insert into research (id, user_id, title, checks, quick, kind, addon, addon_on, addon_some) values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9::jsonb)", [to, user.id, title, JSON.stringify(checks), row.quick, row.kind, row.addon, row.addon_on, row.addon_some ? JSON.stringify(row.addon_some) : null]);
    try {
      const now = new Map<string, string>();
      for (const s of all) {
        if (!read.has(s.id) && (body.sources === "own" || s.kind === "picture")) continue;
        const file = s.blob_key ? await readAll(s.blob_key).catch(() => null) : null;
        const saved = await saveSource(user.id, to, {
          kind: s.kind, title: s.title, text: s.text,
          ...(s.url ? { url: s.url } : {}), ...(s.file_id ? { fileId: s.file_id } : {}), ...(s.date ? { date: s.date } : {}), ...(s.pages ? { pages: s.pages } : {}), given: s.given,
          ...(file ? { file: { body: file, mime: s.mime ?? "application/octet-stream" } } : {}),
        });
        // It was read when it was read, not when it was copied.
        await db.query("update research_sources set read_at = $2, note = coalesce(note, $3) where id = $1", [saved.id, s.read_at, s.note]);
        now.set(s.id, saved.id);
      }
      const turn: SavedTurn = {
        ...one.turn,
        ...(one.turn.from ? { from: one.turn.from.flatMap((f) => now.get(f) ?? []) } : {}),
        ...(one.turn.media ? { media: one.turn.media.map((m) => { const p = picture.exec(m.thumb)?.[1]; return p && now.has(p) ? { ...m, thumb: `/api/research/${to}/sources/${now.get(p)}/file` } : m; }) } : {}),
      };
      const json = JSON.stringify(turn);
      await db.query("insert into research_turns (id, research_id, key, n, turn, size, created_at) values ($1, $2, $3, 1, $4::jsonb, $5, $6)", [id(), to, one.key, json, Buffer.byteLength(json), one.created_at]);
    } catch (err) {
      await purgeResearch(to);
      throw err;
    }
    if (move) {
      await db.query("delete from research_turns where research_id = $1 and key = $2", [row.id, one.key]);
      const needed = new Set(turns.filter((t) => t !== one).flatMap((t) => [...(t.turn.from ?? []), ...picturesOf(t.turn)]));
      for (const s of all) {
        if (!read.has(s.id) || needed.has(s.id)) continue;
        await db.query("delete from research_sources where id = $1", [s.id]);
        if (s.blob_key) await storage.delete(s.blob_key).catch(() => {});
      }
    }
    return { id: to, title };
  });

  /** What the person decided about a sentence; null takes it back. */
  app.put("/research/:id/checks", async (req) => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const body = z.object({ text: z.string().min(1).max(4_000), verdict: z.enum(["checked", "wrong", "corrected"]).nullable(), note: z.string().trim().min(1).max(CORRECTION_CHARS).optional(), source: z.string().trim().max(CORRECTION_SOURCE_CHARS).optional(), sent: z.boolean().optional() })
      .refine((b) => b.verdict !== "corrected" || !!b.note, "A correction needs a text.")
      .parse(req.body);
    const words = body.verdict === "corrected" ? { note: body.note, ...(body.source ? { source: body.source } : {}), ...(body.sent ? { sent: true } : {}) } : {};
    const said = body.verdict ? [{ text: body.text, verdict: body.verdict, ...words, at: new Date().toISOString() }] : [];
    // In one statement: several may come at the same time, and none may undo another.
    const [now] = await db.query<{ checks: ResearchCheck[] }>(
      `update research set checks = (
         select coalesce(jsonb_agg(c order by i), '[]'::jsonb) from (
           select c, i from jsonb_array_elements(coalesce(checks, '[]'::jsonb)) with ordinality as e(c, i) where c->>'text' <> $2 order by i desc limit ${MAX_CHECKS - 1}
         ) as others
       ) || $3::jsonb where id = $1 returning checks`,
      [row.id, body.text, JSON.stringify(said)],
    );
    return { checks: now?.checks ?? [] };
  });

  /**
   * A file that goes with it: its assistant has the research at hand from then on. `written` once something from it is
   * in the file, which is when the research lists it. The file stays where it is; this is only the way back and forth.
   */
  app.post("/research/:id/made", async (req) => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const { fileId, written } = z.object({ fileId: z.string().max(64), written: z.boolean().default(false) }).parse(req.body);
    await requireAccess(await getCtx(req), fileId, "editor");
    await db.query("insert into research_made (research_id, file_id, written) values ($1, $2, $3) on conflict (research_id, file_id) do update set written = research_made.written or excluded.written", [row.id, fileId, written]);
    // What a file came from has to stay, to check the file against.
    if (written && row.quick) await db.query("update research set quick = false where id = $1", [row.id]);
    return { ok: true };
  });

  /** The research that goes with a file, for this person only. */
  app.get("/files/:id/research", async (req): Promise<{ research: FileResearch[] }> => {
    const user = await requireUser(req);
    const { file } = await requireAccess(await getCtx(req), (req.params as { id: string }).id, "viewer");
    return { research: await fileResearch(user.id, file.id) };
  });

  /** A file made from another one goes back to the same research. */
  app.post("/files/:id/research", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { from } = z.object({ from: z.string().max(64) }).parse(req.body);
    const { file } = await requireAccess(ctx, (req.params as { id: string }).id, "editor");
    const source = await requireAccess(ctx, from, "viewer");
    await passOnResearch(user.id, source.file.id, file.id);
    return { ok: true };
  });

  /** The full texts of some of its sources, for checking an answer against. */
  app.get("/research/:id/texts", async (req): Promise<{ texts: { id: string; text: string }[] }> => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    const { ids } = z.object({ ids: z.string().max(4_000) }).parse(req.query);
    const texts = await db.query<{ id: string; text: string }>("select id, text from research_sources where research_id = $1 and id = any($2::text[]) and deleted_at is null and text <> ''", [row.id, ids.split(",").slice(0, 60)]);
    return { texts };
  });

  /**
   * What fits a question from what was kept, for the assistant: passages of the sources of its own conversation (`own`)
   * and of research the person brought in (`with`), whose answers go along as well. `before` and `answer` are what was
   * said last, for a question that only makes sense after it.
   */
  app.post("/research/passages", async (req): Promise<SavedPick> => {
    const user = await requireUser(req);
    const body = z
      .object({
        own: z.string().max(64).optional(),
        with: z.array(z.string().max(64)).max(MAX_BROUGHT).default([]),
        ask: z.string().max(60_000),
        before: z.array(z.string().max(60_000)).max(4).optional(),
        answer: z.string().max(60_000).optional(),
        chars: z.number().int().min(500).max(80_000),
        /** The request is about all of what was brought in, unless it says what it is about: "Make a report of it". */
        whole: z.boolean().default(false),
        /** Only passages: the answers were given before. */
        looking: z.boolean().optional(),
        /** Part of a title or an address, to look in that source only. */
        source: z.string().max(500).optional(),
        /** Files that go along with the request in full already. */
        skip: z.array(z.string().max(64)).max(200).optional(),
        /** Files that the person attached or let the AI open by now. */
        given: z.array(z.string().max(64)).max(2_000).optional(),
      })
      .parse(req.body);
    const own = body.own ? await ownResearch(user.id, body.own) : null;
    const asked = [...new Set(body.with)].filter((r) => r !== own?.id);
    const brought = (asked.length ? await db.query<{ id: string; title: string; checks: ResearchCheck[] }>("select id, title, checks from research where id = any($1::text[]) and user_id = $2 and trashed_at is null", [asked, user.id]) : [])
      .sort((a, b) => asked.indexOf(a.id) - asked.indexOf(b.id));
    const gone = asked.filter((r) => !brought.some((b) => b.id === r));
    const rest = gone.length ? { gone } : {};
    const from = [...(own ? [own.id] : []), ...brought.map((b) => b.id)];
    if (!from.length) return { found: [], others: [], fits: false, ...rest };
    // The newest first: when a page was read twice, or there is more than can be looked through, those count.
    const rows = await db.query<SourceRow & { text: string }>(
      `select ${SOURCE_COLUMNS}, text from research_sources where research_id = any($1::text[]) and kind <> 'picture' and deleted_at is null and text <> '' order by read_at desc, id limit 200`,
      [from],
    );
    const mayGo = await filesMayGo(user);
    // With the anonymizer on, of a file goes only what its person looked through, also when it was read before that.
    const { config } = await resolveConfig(user);
    const shield = mayGo ? await Shield.of(user, config) : null;
    // What a model on this network read by itself goes to one outside only once the person said so.
    const outside = !!config && !isLocalEndpoint(config);
    const given = (r: SourceRow) => !outside || r.given || (!!r.file_id && !!body.given?.includes(r.file_id));
    const ctx = await getCtx(req);
    const looks = new Map<string, Promise<LookBlock[] | null>>();
    const looked = (fileId: string) => {
      const known = looks.get(fileId);
      if (known) return known;
      const look = (async () => {
        const { file } = await requireAccess(ctx, fileId, "viewer");
        const found = file.kind === "folder" ? null : await lookOf(file);
        return found && !(await shield!.holds(file, found.blocks)) ? withName(file.name, [...found.blocks, ...(found.typed?.() ?? [])]) : null;
      })().catch((err: unknown) => {
        if (err instanceof HttpError && err.status < 500) return null;
        throw err;
      });
      looks.set(fileId, look);
      return look;
    };
    const fileMayGo = async (r: { file_id: string | null; text: string }) => {
      if (!mayGo || !shield) return mayGo;
      const blocks = r.file_id ? await looked(r.file_id) : null;
      return !!blocks && withinLook(r.text, blocks);
    };
    const seen = new Set<string>();
    let sources: SavedText[] = [];
    for (const r of rows) {
      const place = r.url ?? r.file_id ?? r.id;
      if (seen.has(place) || (r.kind === "file" && ((r.file_id && body.skip?.includes(r.file_id)) || !given(r) || !(await fileMayGo(r))))) continue;
      seen.add(place);
      sources.push({ id: r.id, kind: r.kind, title: r.title, text: r.text, ...(r.url ? { url: r.url } : {}), ...(r.file_id ? { fileId: r.file_id } : {}), ...(r.date ? { date: r.date } : {}), readAt: new Date(r.read_at).toISOString(), ...(r.research_id === own?.id ? {} : { brought: true }) });
    }
    const named = body.source?.trim().toLowerCase();
    if (named) {
      const only = sources.filter((s) => s.title.toLowerCase().includes(named) || s.url?.toLowerCase().includes(named));
      if (only.length) sources = only;
    }
    const titles = brought.map((b) => b.title);
    const ask = withoutTitles(body.ask, titles);
    // "Make the title bigger" is about no source at all.
    if ((brought.length || own?.file_id) && !body.whole && !body.looking && aboutLooks(ask)) return { found: [], others: sources.map(({ text: _text, ...s }) => s), fits: false, ...rest };
    if (!body.whole && ![ask, ...(body.before ?? [])].some((t) => namesSubject(t))) return { found: [], others: sources.map(({ text: _text, ...s }) => s), fits: false, ...rest };
    let talk: SavedAnswer[] = [];
    if (brought.length && !body.looking) {
      const turns = await db.query<{ research_id: string; n: number; turn: SavedTurn; created_at: Date }>("select research_id, n, turn, created_at from research_turns where research_id = any($1::text[]) order by n", [brought.map((b) => b.id)]);
      // An answer may be based on the person's own files, which an admin may want to keep on this network.
      const onFiles = new Set<string>();
      if (!mayGo || shield) for (const r of await db.query<{ id: string; file_id: string | null; text: string }>("select id, file_id, text from research_sources where research_id = any($1::text[]) and kind = 'file'", [brought.map((b) => b.id)])) if (!(await fileMayGo(r))) onFiles.add(r.id);
      talk = brought.flatMap((b) =>
        turns
          .filter((t) => t.research_id === b.id && !(shield && t.turn.open) && !(t.turn.from ?? []).some((f) => onFiles.has(f)))
          .map((t): SavedAnswer => ({ research: b.title, n: t.n, at: new Date(t.created_at).toISOString(), ask: t.turn.ask.split("<handoff_material>")[0]!.trim(), said: t.turn.said, ...(t.turn.bare ? { bare: true } : {}) })),
      );
    }
    /** What goes along: for all of what was brought in, or for what the request is about. */
    const gather = (whole: boolean): SavedPick => {
      const subject = whole ? "" : ([ask, ...[...(body.before ?? [])].reverse()].find((t) => namesSubject(t)) ?? "");
      const answers = whole || subject ? pickAnswers(talk, subject, Math.round(body.chars * 0.5)) : [];
      const chars = Math.max(500, body.chars - answers.reduce((n, a) => n + a.ask.length + a.said.length + 60, 0));
      const pick = whole
        ? pickSaved(sources, [...titles, ...talk.map((a) => a.ask)].join("\n").slice(0, 20_000), { chars, answer: talk.map((a) => a.said).join("\n").slice(0, 60_000) })
        : pickSaved(sources, ask, { chars, before: body.before, answer: body.answer, files: !body.looking });
      return { ...pick, ...(answers.length ? { answers } : {}) };
    };
    const all = body.whole && brought.length > 0;
    let pick = gather(all && !namesSubject(ask, titles));
    // What it names is nowhere in the sources, so it was how to write it: "in a friendly tone, for my mother".
    if (all && !pick.fits) pick = gather(true);
    const wrong = body.looking ? [] : brought.flatMap((b) => (b.checks ?? []).filter((c) => c.verdict === "wrong").map((c) => c.text.slice(0, 300))).slice(-10);
    const corrected = body.looking ? [] : brought.flatMap((b) => (b.checks ?? []).flatMap((c) => (c.verdict === "corrected" && c.note ? [{ text: c.text.slice(0, 300), note: c.note, ...(c.source ? { source: c.source } : {}) }] : []))).slice(-10);
    return { ...pick, ...(wrong.length ? { wrong } : {}), ...(corrected.length ? { corrected } : {}), ...rest };
  });

  const ownSource = async (userId: string, researchId: string, sourceId: string): Promise<SourceRow> => {
    const row = await ownResearch(userId, researchId);
    const rows = await db.query<SourceRow>(`select ${SOURCE_COLUMNS} from research_sources where id = $1 and research_id = $2`, [sourceId, row.id]);
    if (!rows[0]) throw notFound();
    return rows[0];
  };

  /** The PDF or picture itself, as it was when it was read. */
  app.get("/research/:id/sources/:source/file", async (req, reply) => {
    const user = await requireUser(req);
    const p = req.params as { id: string; source: string };
    const source = await ownSource(user.id, p.id, p.source);
    if (!source.blob_key || source.deleted_at) throw notFound();
    const pdf = source.mime === "application/pdf";
    // Someone else's file from the web may run nothing here. (A PDF viewer does not open under a sandbox.)
    if (!pdf) reply.header("content-security-policy", "default-src 'none'; sandbox");
    return reply
      .header("content-type", source.mime ?? "application/octet-stream")
      .header("content-disposition", contentDisposition(pdf ? `${source.title.replace(/\.pdf$/i, "")}.pdf` : source.title, true))
      .header("cache-control", "private, no-store")
      .header("x-content-type-options", "nosniff")
      .send(await storage.get(source.blob_key).catch(() => Promise.reject(notFound())));
  });

  /** Deletes one source for good. Its name and address stay, so answers that point to it can say what is gone. */
  app.delete("/research/:id/sources/:source", async (req) => {
    const user = await requireUser(req);
    const p = req.params as { id: string; source: string };
    const source = await ownSource(user.id, p.id, p.source);
    await db.query("update research_sources set text = '', blob_key = null, size = 0, note = null, deleted_at = now() where id = $1", [source.id]);
    if (source.blob_key) await storage.delete(source.blob_key).catch(() => {});
    return { ok: true };
  });

  const sendZip = (req: FastifyRequest, reply: FastifyReply, name: string, ids: string[], warn: (err: unknown) => void) => {
    reply.hijack();
    holdReply(req, reply);
    reply.raw.writeHead(200, { "content-type": "application/zip", "content-disposition": contentDisposition(`${name}.zip`), "cache-control": "private, no-store" });
    void researchZip(reply.raw, ids, ids.length > 1 || name === "Research").catch(warn);
  };

  /** One subject as a zip that opens without GleamSuite. */
  app.get("/research/:id/zip", async (req, reply) => {
    const user = await requireUser(req);
    const row = await ownResearch(user.id, (req.params as { id: string }).id);
    sendZip(req, reply, row.title, [row.id], (err) => req.log.warn({ err }, "A research download failed"));
  });

  /** The whole Research folder as a zip. */
  app.get("/research/zip", async (req, reply) => {
    const user = await requireUser(req);
    const all = (await listResearch(user.id, false)).filter((r) => r.questions > 0);
    if (!all.length) throw new HttpError(404, "There is no research to download yet");
    sendZip(req, reply, "Research", all.map((r) => r.id), (err) => req.log.warn({ err }, "A research download failed"));
  });

  /** Whether this workspace keeps research at all. What was kept stays until its owner deletes it. */
  app.put("/settings/research", async (req) => {
    await requireAdmin(req);
    const { on } = z.object({ on: z.boolean() }).parse(req.body);
    await setSetting("research", on);
    return { on };
  });
}
