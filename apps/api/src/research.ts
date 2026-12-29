import { QUICK_DAYS, SOURCE_CHARS, type FileResearch, type ResearchCheck, type ResearchInfo, type ResearchSource, type ResearchSourceKind, type ChatAddon } from "@gleamsuite/core";
import { usedBytes } from "./auth";
import { db, getSetting } from "./db";
import { storage } from "./storage";
import { HttpError, id, notFound, sha256 } from "./util";

/*
 * Research kept from Re:Search. Everything here is asked for by its owner: it is private to them, and there is no way
 * to change what was saved, only to delete it.
 */

/** Whether this workspace keeps research; an admin can switch it off. */
export const researchOn = async (): Promise<boolean> => (await getSetting<boolean>("research")) !== false;

export interface ResearchRow {
  id: string;
  user_id: string;
  title: string;
  checks: unknown;
  trashed_at: Date | null;
  created_at: Date;
  updated_at: Date;
  /** The file whose assistant looked this up, when it was not asked on Re:Search. */
  file_id: string | null;
  /** A quick question, kept for a week in case it turns into research. */
  quick: boolean;
  /** Which list it is in: a chat is kept like research, but is not among it. */
  kind: "research" | "chat";
  /** The addon a chat belongs to, and the server it is about. */
  addon: ChatAddon | null;
  addon_on: string | null;
  /** Several of them, when they were ticked. */
  addon_some: string[] | null;
}

/** The person's own subject. Someone else's does not exist for them. */
export async function ownResearch(userId: string, researchId: string): Promise<ResearchRow> {
  const rows = await db.query<ResearchRow>("select * from research where id = $1 and user_id = $2", [researchId, userId]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

/** The person's research, or `only` one of it. Quick questions are in no list, chats only in the trash: they have a list of their own. */
export async function listResearch(userId: string, trashed: boolean, only?: string): Promise<ResearchInfo[]> {
  const rows = await db.query(
    `select r.id, r.title, r.quick, r.kind, r.addon, r.addon_on, r.addon_some, r.created_at, r.updated_at, r.trashed_at,
       (select count(*)::int from research_turns t where t.research_id = r.id) as questions,
       (select count(*)::int from research_sources s where s.research_id = r.id and s.kind <> 'picture' and s.deleted_at is null) as sources,
       (coalesce((select sum(size) from research_turns t where t.research_id = r.id), 0) + coalesce((select sum(size) from research_sources s where s.research_id = r.id), 0))::float8 as bytes
     from research r where r.user_id = $1 and (r.trashed_at is not null) = $2 ${only ? "and r.id = $3" : `and not r.quick ${trashed ? "" : "and r.kind = 'research'"}`} order by r.updated_at desc limit 1000`,
    only ? [userId, trashed, only] : [userId, trashed],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
    trashedAt: r.trashed_at ? new Date(r.trashed_at).toISOString() : null,
    questions: r.questions,
    sources: r.sources,
    bytes: Number(r.bytes),
    ...(r.quick ? { quick: true } : {}),
    ...(r.kind === "chat" ? { chat: true } : {}),
    ...(r.addon ? { addon: { id: r.addon, on: r.addon_on ?? null, ...(r.addon_some ? { some: r.addon_some } : {}) } } : {}),
  }));
}

/** The person's research that goes with a file. Others who can open the file see nothing of it. */
export async function fileResearch(userId: string, fileId: string): Promise<FileResearch[]> {
  const rows = await db.query<{ id: string; title: string; checks: unknown; own: boolean; written: boolean; sources: number }>(
    `select r.id, r.title, r.checks, coalesce(r.file_id = $2, false) as own, coalesce(m.written, false) as written,
       (select count(*)::int from research_sources s where s.research_id = r.id and s.kind <> 'picture' and s.deleted_at is null) as sources
     from research r left join research_made m on m.research_id = r.id and m.file_id = $2
     where r.user_id = $1 and r.trashed_at is null and (r.file_id = $2 or m.file_id is not null)
       and exists (select 1 from research_turns t where t.research_id = r.id)
     order by own, m.created_at, r.created_at limit 20`,
    [userId, fileId],
  );
  return rows.map((r) => ({ id: r.id, title: r.title, sources: r.sources, own: r.own, written: r.written || r.own, checks: (r.checks as ResearchCheck[]) ?? [] }));
}

/** A file made from another goes back to the same research. */
export const passOnResearch = (userId: string, from: string, to: string) =>
  db.query(
    `insert into research_made (research_id, file_id, written)
     select r.id, $3, coalesce(m.written, true) from research r left join research_made m on m.research_id = r.id and m.file_id = $2
     where r.user_id = $1 and (r.file_id = $2 or m.file_id is not null) on conflict do nothing`,
    [userId, from, to],
  );

export interface SourceRow {
  id: string;
  research_id: string;
  kind: ResearchSourceKind;
  title: string;
  url: string | null;
  file_id: string | null;
  date: string | null;
  pages: number | null;
  chars: number;
  blob_key: string | null;
  mime: string | null;
  size: number;
  note: string | null;
  deleted_at: Date | null;
  read_at: Date;
  /** Of a file: the person attached it, or let the AI open it. */
  given: boolean;
}
/** All but the text, which can be long. */
export const SOURCE_COLUMNS = "id, research_id, kind, title, url, file_id, date, pages, length(text) as chars, blob_key, mime, size, note, deleted_at, read_at, given";

export const toSource = (r: SourceRow): ResearchSource => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  ...(r.url ? { url: r.url } : {}),
  ...(r.file_id ? { fileId: r.file_id } : {}),
  ...(r.date ? { date: r.date } : {}),
  ...(r.pages ? { pages: r.pages } : {}),
  readAt: new Date(r.read_at).toISOString(),
  chars: r.chars,
  bytes: Number(r.size),
  file: !!r.blob_key,
  ...(r.note === "storage" || r.note === "size" ? { note: r.note } : {}),
  ...(r.deleted_at ? { deleted: true } : {}),
});

/** How much more this person may store. */
export async function roomLeft(userId: string): Promise<number> {
  const rows = await db.query<{ quota_bytes: number }>("select quota_bytes from users where id = $1", [userId]);
  return Number(rows[0]?.quota_bytes ?? 0) - (await usedBytes(userId));
}

export interface NewSource {
  kind: ResearchSourceKind;
  title: string;
  url?: string;
  fileId?: string;
  date?: string;
  pages?: number;
  text?: string;
  file?: { body: Buffer; mime: string };
  given?: boolean;
}

/**
 * Keeps a source with a subject and returns its id. The same text from the same place is kept once; when a page has
 * changed since, both are kept, because earlier answers were written from the first. Without room for a PDF its text
 * is kept, and without room for that its address.
 */
export async function saveSource(userId: string, researchId: string, source: NewSource): Promise<{ id: string; note: ResearchSource["note"] | null }> {
  const all = source.text ?? "";
  let text = all.slice(0, SOURCE_CHARS);
  const hash = sha256(`${source.kind}|${source.url ?? source.fileId ?? ""}|${text || (source.file?.body.length ?? "")}`);
  const same = await db.query<{ id: string }>("select id from research_sources where research_id = $1 and hash = $2 and deleted_at is null limit 1", [researchId, hash]);
  if (same[0]) {
    if (source.given) await db.query("update research_sources set given = true where id = $1", [same[0].id]);
    return { id: same[0].id, note: null };
  }
  const room = await roomLeft(userId);
  let note: ResearchSource["note"] | null = all.length > SOURCE_CHARS ? "size" : null;
  let bytes = Buffer.byteLength(text);
  if (bytes > room) {
    text = "";
    bytes = 0;
    note = "storage";
  }
  let file = source.file;
  if (file && bytes + file.body.length > room) {
    file = undefined;
    note = "storage";
  }
  const sourceId = id();
  const key = file ? `research/${researchId}/${sourceId}` : null;
  if (key) await storage.put(key, file!.body);
  await db.query(
    `insert into research_sources (id, research_id, kind, title, url, file_id, date, pages, text, hash, blob_key, mime, size, note, given)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    // Postgres refuses the null character in text.
    [sourceId, researchId, source.kind, source.title.slice(0, 300) || "Untitled", source.url ?? null, source.fileId ?? null, source.date ?? null, source.pages ?? null, text.replaceAll("\u0000", ""), hash, key, file?.mime ?? null, bytes + (file?.body.length ?? 0), note, !!source.given],
  );
  return { id: sourceId, note };
}

/** Deletes a subject for good, with everything in it. */
export async function purgeResearch(researchId: string): Promise<void> {
  await db.query("delete from research where id = $1", [researchId]);
  await storage.deletePrefix(`research/${researchId}/`).catch(() => {});
}

/** Quick questions nobody went on with for a week. One that a file was made from is research, and stays. */
export async function sweepQuick(): Promise<void> {
  const old = await db.query<{ id: string }>("select id from research where quick and updated_at < now() - make_interval(days => $1)", [QUICK_DAYS]);
  for (const r of old) await purgeResearch(r.id);
}

export async function requireResearchOn(): Promise<void> {
  if (!(await researchOn())) throw new HttpError(403, "Saving research is switched off for this workspace.");
}
