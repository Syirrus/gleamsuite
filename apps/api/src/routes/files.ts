import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { ZipFile } from "yazl";
import * as Y from "yjs";
import { z } from "zod";
import {
  DOC_FRAGMENT,
  SHEETS_CELLS,
  SHEETS_TABS,
  SLIDES_LIST,
  TEMPLATES,
  cellKey,
  createInitialState,
  createSlide,
  extractText,
  isEditorKind,
  parseCellKey,
  rowsAdded,
  slideAdded,
  textAdded,
  type CellData,
  type FileKind,
  type FileMeta,
  type Role,
  type SheetTab,
} from "@gleamsuite/core";
import { templateState } from "@gleamsuite/core/template-state";
import { getCtx, holdReply, requireUser, usedBytes, type Ctx } from "../auth";
import { FILE_COLUMNS, requireAccess, resolveAccess, toMeta, type FileRow } from "../access";
import { config } from "../config";
import { db } from "../db";
import { docStateFromMarkdown } from "../docState";
import { folderName, noteDrive } from "../changes";
import { currentState, editDocument, markEdited, noteEditor, replaceState, saveVersion } from "../rooms";
import { fileDetails } from "../details";
import { sheetNumbers } from "../fileWork";
import { passOnResearch, purgeResearch } from "../research";
import { readAll, storage } from "../storage";
import { copyScans, dropScans } from "../scans";
import { HttpError, contentDisposition, forbidden, id, notFound, rateLimiter } from "../util";

/** Working out a spreadsheet takes a thread of its own for a moment. */
const allowNumbers = rateLimiter(60, 60 * 1000);
const PAGE_MAX_BYTES = 5 * 1024 ** 2;
const MAX_RECOVERED_BYTES = 60 * 1024 ** 2;
// Exact types only: a stored type is whatever the uploader claimed, and a list such as "text/plain, text/html" must never pass.
const INLINE_SAFE = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|text\/plain)$/;
const cleanMime = (value: string | null | undefined): string | null => {
  const base = (value ?? "").split(";")[0]!.trim().toLowerCase();
  return /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(base) ? base : null;
};
const MEDIA_TYPES = /^(image\/(png|jpeg|gif|webp|avif|svg\+xml)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|wav|webm|x-wav|aac|x-m4a))$/;
const SELECT = `select ${FILE_COLUMNS}, u.name as owner_name from files f join users u on u.id = f.owner_id`;

const hasBadChar = (v: string) => Array.from(v).some((ch) => ch === "/" || ch === "\\" || ch.charCodeAt(0) < 32);
const name = z.string().trim().min(1).max(255).refine((v) => !hasBadChar(v), "Names cannot contain slashes or control characters");

async function descendants(fileId: string): Promise<{ id: string; blob_key: string | null }[]> {
  return db.query(
    `with recursive tree as (
       select id, blob_key from files where id = $1
       union all
       select f.id, f.blob_key from files f join tree t on f.parent_id = t.id
     ) select id, blob_key from tree`,
    [fileId],
  );
}

/** Removes a file tree and every stored object that belongs to it. */
async function purge(fileId: string): Promise<void> {
  const tree = await descendants(fileId);
  const ids = tree.map((t) => t.id);
  const versions = await db.query<{ blob_key: string }>(
    "select blob_key from file_versions where file_id = any($1::text[]) and blob_key is not null",
    [ids],
  );
  const media = await db.query<{ blob_key: string }>("select blob_key from media where file_id = any($1::text[])", [ids]);
  await db.query("delete from files where id = $1", [fileId]);
  const keys = [...tree.map((t) => t.blob_key), ...versions.map((v) => v.blob_key), ...media.map((m) => m.blob_key)];
  await Promise.all(keys.filter(Boolean).map((key) => storage.delete(key!).catch(() => {})));
  await dropScans(keys.filter((k) => k !== null));
}

/** The words of a document's state, for the change log. */
function extractedFrom(state: string): string {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(Buffer.from(state, "base64")));
  const text = extractText("doc", doc, 400);
  doc.destroy();
  return text;
}

async function assertQuota(userId: string, extra: number): Promise<void> {
  const rows = await db.query<{ quota_bytes: number }>("select quota_bytes from users where id = $1", [userId]);
  const quota = Number(rows[0]?.quota_bytes ?? 0);
  if ((await usedBytes(userId)) + extra > quota) throw new HttpError(413, "Storage quota exceeded. Delete files or empty the trash to free space.");
}

/** Where an embedded picture, video or sound is kept, as documents write it. */
const MEDIA_PATH = /\/api\/files\/([\w-]{16})\/media\/([\w-]{16})/g;

interface MediaRow {
  id: string;
  file_id: string;
  mime: string;
  size: number;
  blob_key: string;
}

/** The pictures, videos and sounds in a stored document that this person may open. */
async function mediaIn(ctx: Ctx, state: Buffer): Promise<MediaRow[]> {
  const wanted = new Map([...state.toString("latin1").matchAll(MEDIA_PATH)].map((m) => [m[2]!, m[1]!]));
  if (wanted.size === 0) return [];
  const rows = await db.query<MediaRow>("select id, file_id, mime, size, blob_key from media where id = any($1::text[])", [[...wanted.keys()]]);
  const allowed = new Set<string>();
  for (const fileId of new Set(rows.map((r) => r.file_id))) {
    const access = await resolveAccess(ctx, fileId);
    if (access?.role && (!access.file.trashed_at || access.role === "owner")) allowed.add(fileId);
  }
  return rows.filter((r) => wanted.get(r.id) === r.file_id && allowed.has(r.file_id));
}

/**
 * Gives a copied document its own copies of these pictures, so they outlive the original and open for whoever has the
 * copy. Ids always have the same length, so writing the new addresses over the old ones leaves the stored document's
 * structure as it was. A picture that cannot be read keeps its old address.
 */
async function ownMedia(state: Buffer, media: MediaRow[], copyId: string): Promise<Buffer> {
  const copied = new Map<string, string>();
  for (const m of media) {
    const mediaId = id();
    const key = `media/${copyId}/${mediaId}`;
    try {
      await storage.put(key, await storage.get(m.blob_key));
    } catch {
      continue;
    }
    await db.query("insert into media (id, file_id, mime, size, blob_key) values ($1,$2,$3,$4,$5)", [mediaId, copyId, m.mime, m.size, key]);
    copied.set(`${m.file_id}/${m.id}`, mediaId);
  }
  if (copied.size === 0) return state;
  const out = state.toString("latin1").replace(MEDIA_PATH, (whole, fileId: string, mediaId: string) => {
    const own = copied.get(`${fileId}/${mediaId}`);
    return own ? `/api/files/${copyId}/media/${own}` : whole;
  });
  return Buffer.from(out, "latin1");
}

/** Removes uploads that were started more than a day ago and never finished, with the pieces they left behind. */
export async function sweepUploads(): Promise<void> {
  const stale = await db.query<{ id: string }>("delete from uploads where created_at < now() - interval '24 hours' returning id");
  for (const row of stale) await storage.deletePrefix(`tmp/${row.id}/`).catch(() => {});
}

/** Folder a new item goes into, with a check that the caller may add to it. */
async function resolveParent(ctx: Ctx, parentId: string | null | undefined): Promise<FileRow | null> {
  if (!parentId) return null;
  const { file } = await requireAccess(ctx, parentId, "editor");
  if (file.kind !== "folder") throw new HttpError(400, "Parent is not a folder");
  if (file.trashed_at) throw new HttpError(400, "That folder is in the trash");
  return file;
}

/** Exported copies waiting for a zip download: per person and export, which files have a copy and in which format. */
const staged = new Map<string, { at: number; files: Map<string, string> }>();

/** The id a run of the assistant has set aside for a file it makes, so that after a break it is not made twice. */
const madeId = z.string().regex(/^[\w-]{16,64}$/).optional();
/** The file under such an id, when it was made before the break. One that was only half made goes, to be made again. */
async function alreadyMade(ctx: Ctx, fileId: string | undefined): Promise<FileMeta | null> {
  if (!ctx.run || !ctx.user || !fileId) return null;
  const [row] = await db.query<FileRow & { whole: boolean }>(`${SELECT.replace(/^select /i, "select exists(select 1 from ydocs y where y.file_id = f.id) as whole, ")} where f.id = $1`, [fileId]);
  if (!row) return null;
  if (row.owner_id !== ctx.user.id) throw new HttpError(409, "That file cannot be made");
  if (row.whole || !isEditorKind(row.kind)) return toMeta(row, "owner");
  await db.query("delete from files where id = $1", [fileId]);
  return null;
}

export async function fileRoutes(app: FastifyInstance) {
  /** List: a folder (`parent`), a view (`view=shared|recent|starred|trash`) or a search (`q`). */
  app.get("/files", async (req) => {
    const ctx = await getCtx(req);
    const query = z
      .object({
        parent: z.string().optional(),
        view: z.enum(["shared", "recent", "starred", "trash"]).optional(),
        q: z.string().trim().max(200).optional(),
        kind: z.enum(["folder", "doc", "sheet", "slides", "blob"]).optional(),
        owner: z.enum(["me", "others"]).optional(),
        modifiedAfter: z.string().optional(),
      })
      .parse(req.query);

    let rows: FileRow[];
    let role: Role | undefined;
    let folder: FileMeta | null = null;
    const breadcrumbs: { id: string; name: string }[] = [];
    let order = "";

    if (query.parent && query.parent !== "root") {
      const access = await requireAccess(ctx, query.parent, "viewer");
      role = access.role;
      folder = toMeta(access.file, access.role);
      // Only show the part of the path the caller can actually reach.
      const chain = access.chain.slice().reverse();
      for (const f of chain) {
        const a = f.id === access.file.id ? access : await resolveAccess(ctx, f.id);
        if (a?.role) breadcrumbs.push({ id: f.id, name: f.name });
      }
      rows = await db.query(`${SELECT} where f.parent_id = $1 and f.trashed_at is null`, [query.parent]);
    } else {
      const user = await requireUser(req);
      const filters: string[] = [];
      const params: unknown[] = [user.id];
      const accessible = `(f.owner_id = $1 or f.id in (select id from acc))`;
      // Shared with the caller, or theirs, and everything inside: what others put in the caller's folders counts too.
      const cte = `with recursive acc(id) as (
        select file_id from permissions where user_id = $1
        union
        select id from files where owner_id = $1 and kind = 'folder'
        union
        select c.id from files c join acc on c.parent_id = acc.id
      ) `;

      if (query.q) {
        const terms = (query.q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8);
        params.push(terms.map((t) => `${t}:*`).join(" & ") || "''", `%${query.q.replace(/[%_\\]/g, "\\$&")}%`);
        filters.push(accessible, "f.trashed_at is null", `(f.tsv @@ to_tsquery('simple', $2) or f.name ilike $3)`);
        order = " order by f.updated_at desc limit 200";
      } else if (query.view === "shared") {
        filters.push("f.id in (select file_id from permissions where user_id = $1)", "f.trashed_at is null");
      } else if (query.view === "recent") {
        filters.push(accessible, "f.trashed_at is null", "f.kind <> 'folder'");
        order = " order by f.updated_at desc limit 60";
      } else if (query.view === "starred") {
        filters.push(accessible, "f.trashed_at is null", "f.id in (select file_id from stars where user_id = $1)");
      } else if (query.view === "trash") {
        filters.push("f.owner_id = $1", "f.trashed_root = f.id");
      } else {
        filters.push("f.owner_id = $1", "f.parent_id is null", "f.trashed_at is null");
      }
      if (query.kind) {
        params.push(query.kind);
        filters.push(`f.kind = $${params.length}`);
      }
      if (query.owner) filters.push(query.owner === "me" ? "f.owner_id = $1" : "f.owner_id <> $1");
      if (query.modifiedAfter && !Number.isNaN(Date.parse(query.modifiedAfter))) {
        params.push(new Date(query.modifiedAfter).toISOString());
        filters.push(`f.updated_at >= $${params.length}::timestamptz`);
      }
      rows = await db.query(`${cte}${SELECT} where ${filters.join(" and ")}${order}`, params);
    }

    const shared = rows.length
      ? new Set(
          (
            await db.query<{ file_id: string }>(
              `select file_id from permissions where file_id = any($1::text[])
               union select file_id from share_links where file_id = any($1::text[])`,
              [rows.map((r) => r.id)],
            )
          ).map((r) => r.file_id),
        )
      : new Set<string>();

    const starred =
      rows.length && ctx.user
        ? new Set(
            (
              await db.query<{ file_id: string }>("select file_id from stars where user_id = $1 and file_id = any($2::text[])", [
                ctx.user.id,
                rows.map((r) => r.id),
              ])
            ).map((r) => r.file_id),
          )
        : new Set<string>();

    // Linked translations: what each listed translation is in, and which languages each listed original was translated
    // into. Only the user's own translations are named, so an original does not reveal copies that others made.
    const translation = new Map<string, NonNullable<FileMeta["translation"]>>();
    const docs = rows.filter((r) => r.kind === "doc").map((r) => r.id);
    if (docs.length) {
      const own = await db.query<{ file_id: string; language: string }>("select file_id, language from translations where file_id = any($1::text[])", [docs]);
      for (const t of own) translation.set(t.file_id, { language: t.language });
      if (ctx.user) {
        const made = await db.query<{ source_id: string; language: string }>(
          `select t.source_id, t.language from translations t join files f on f.id = t.file_id
           where t.source_id = any($1::text[]) and f.trashed_at is null and f.owner_id = $2 order by t.language`,
          [docs, ctx.user.id],
        );
        for (const t of made) {
          if (translation.has(t.source_id) && "language" in translation.get(t.source_id)!) continue;
          const entry = translation.get(t.source_id) as { languages: string[] } | undefined;
          if (entry) entry.languages.push(t.language);
          else translation.set(t.source_id, { languages: [t.language] });
        }
      }
    }

    const files = rows.map((r) =>
      toMeta(r, role ?? (ctx.user && r.owner_id === ctx.user.id ? "owner" : undefined), {
        shared: shared.has(r.id),
        ...(starred.has(r.id) ? { starred: true } : {}),
        ...(translation.has(r.id) ? { translation: translation.get(r.id) } : {}),
      }),
    );
    if (!order) files.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name));
    return { files, folder, breadcrumbs };
  });

  app.post("/files", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const body = z
      .object({
        name,
        kind: z.enum(["folder", "doc", "sheet", "slides"]),
        parentId: z.string().nullable().optional(),
        // A new document or spreadsheet can start with content: its saved state, base64, as the app builds it.
        state: z.string().max(900_000).optional(),
        // Or as one of the templates has it.
        template: z.string().max(64).optional(),
        id: madeId,
      })
      .parse(req.body);
    const there = await alreadyMade(ctx, body.id);
    if (there) return { file: there };
    if (body.state !== undefined && body.kind !== "doc" && body.kind !== "sheet") throw new HttpError(400, "Only a new document or spreadsheet can start with content");
    const template = body.template === undefined ? null : TEMPLATES.find((t) => t.id === body.template && t.kind === body.kind);
    if (template === undefined || (template && body.state !== undefined)) throw new HttpError(400, "There is no such template");
    const parent = await resolveParent(ctx, body.parentId);
    let state: Buffer | null = null;
    let searchText = "";
    if (template) {
      state = Buffer.from(templateState(template) ?? Buffer.from(await docStateFromMarkdown(template.doc ?? ""), "base64"));
      const doc = new Y.Doc();
      Y.applyUpdate(doc, state);
      searchText = extractText(template.kind, doc);
      doc.destroy();
      await assertQuota(user.id, state.length);
    }
    if (body.state !== undefined) {
      // The state is read here and saved afresh, so only a well-formed file with something in it is stored.
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, Buffer.from(body.state, "base64"));
      } catch {
        throw new HttpError(400, "The document content could not be read");
      }
      if (body.kind === "sheet" ? !doc.getArray(SHEETS_TABS).length || !doc.getMap(SHEETS_CELLS).size : !doc.getXmlFragment(DOC_FRAGMENT).length) throw new HttpError(400, "The document content is empty");
      state = Buffer.from(Y.encodeStateAsUpdate(doc));
      searchText = extractText(body.kind as FileKind, doc);
      doc.destroy();
      await assertQuota(user.id, state.length);
    }
    const fileId = (ctx.run && body.id) || id();
    await db.query("insert into files (id, owner_id, parent_id, name, kind, size, search_text) values ($1, $2, $3, $4, $5, $6, $7)", [
      fileId,
      user.id,
      parent?.id ?? null,
      body.name,
      body.kind,
      state?.length ?? 0,
      searchText,
    ]);
    const initial = state ?? createInitialState(body.kind as FileKind);
    if (initial) await db.query("insert into ydocs (file_id, state) values ($1, $2)", [fileId, Buffer.from(initial)]);
    await noteDrive(req, user.id, { id: fileId, name: body.name, kind: body.kind }, { did: "added", how: "made", to: parent?.name ?? "My Drive" });
    const rows = await db.query<FileRow>(`${SELECT} where f.id = $1`, [fileId]);
    return { file: toMeta(rows[0]!, "owner") };
  });

  /**
   * A person's edits that can no longer go into their file, because an older version was restored meanwhile or they
   * may not edit it any more, kept as a file of their own. The body is the document as they had it.
   */
  app.post("/files/recovered", { bodyLimit: MAX_RECOVERED_BYTES }, async (req) => {
    const user = await requireUser(req);
    const query = z.object({ name, kind: z.enum(["doc", "sheet", "slides"]), from: z.string().max(64).optional() }).parse(req.query);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "There are no edits to save");
    await assertQuota(user.id, req.body.length);
    // Read here and saved afresh, so only a well-formed document is stored.
    const doc = new Y.Doc();
    let state: Buffer;
    let searchText: string;
    try {
      Y.applyUpdate(doc, new Uint8Array(req.body));
      state = Buffer.from(Y.encodeStateAsUpdate(doc));
      searchText = extractText(query.kind, doc);
    } catch {
      throw new HttpError(400, "The edits could not be read");
    } finally {
      doc.destroy();
    }
    // Next to the original when that is theirs and its folder is not in the trash, else at their top level.
    const [folder] = query.from
      ? await db.query<{ id: string }>(
          "select p.id from files f join files p on p.id = f.parent_id where f.id = $1 and f.owner_id = $2 and p.owner_id = $2 and p.trashed_at is null",
          [query.from, user.id],
        )
      : [];
    const fileId = id();
    await db.query("insert into files (id, owner_id, parent_id, name, kind, size, search_text) values ($1, $2, $3, $4, $5, $6, $7)", [
      fileId, user.id, folder?.id ?? null, query.name, query.kind, state.length, searchText,
    ]);
    await db.query("insert into ydocs (file_id, state) values ($1, $2)", [fileId, state]);
    const rows = await db.query<FileRow>(`${SELECT} where f.id = $1`, [fileId]);
    return { file: toMeta(rows[0]!, "owner") };
  });

  app.get("/files/:id", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file, role } = await requireAccess(ctx, fileId, "viewer");
    const owner = await db.query<{ name: string }>("select name from users where id = $1", [file.owner_id]);
    return { file: { ...toMeta(file, role), ownerName: owner[0]?.name } };
  });

  /**
   * Details for the Details panel and dialog: what Drive knows about the file, what the file itself records, and
   * where it is kept. The same facts the Drive assistant reads, shown to the user directly.
   */
  app.get("/files/:id/details", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file, role } = await requireAccess(ctx, fileId, "viewer");
    const text = await fileDetails(file, { inside: true, location: true });
    const rows: { label: string; value: string }[] = [];
    const notes: string[] = [];
    for (const line of text.split("\n")) {
      const m = /^([^:()]{1,40}): (.+)$/.exec(line);
      if (m) rows.push({ label: m[1]!, value: m[2]! });
      else if (line.trim()) notes.push(line.replace(/^\((.*)\)$/, "$1"));
    }
    // Where it is kept, as the owner sees it; for anyone else, folders above it are the owner's business.
    let location = "Shared with you";
    if (role === "owner") {
      const names: string[] = [];
      let parent = file.parent_id;
      for (let i = 0; parent && i < 30; i++) {
        const [up] = await db.query<{ name: string; parent_id: string | null }>("select name, parent_id from files where id = $1", [parent]);
        if (!up) break;
        names.unshift(up.name);
        parent = up.parent_id;
      }
      location = ["My Drive", ...names].join(" / ");
    }
    return { name: file.name, kind: file.kind, location, rows, notes };
  });

  /** Rename, move, trash or restore. */
  app.patch("/files/:id", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({ name: name.optional(), parentId: z.string().nullable().optional(), trashed: z.boolean().optional() })
      .parse(req.body);
    const { file, role } = await requireAccess(ctx, fileId, "editor");

    /** For the change log of whoever does it. */
    const note = async (change: Parameters<typeof noteDrive>[3]) => {
      if (ctx.user) await noteDrive(req, ctx.user.id, { id: fileId, name: body.name ?? file.name, kind: file.kind }, change);
    };
    if (body.name !== undefined) await db.query("update files set name = $2, updated_at = now() where id = $1", [fileId, body.name]);
    if (body.name !== undefined && body.name !== file.name) await note({ did: "changed", from: file.name, to: body.name, was: file.name, is: body.name });

    if (body.parentId !== undefined && body.parentId !== file.parent_id) {
      if (role !== "owner") throw forbidden("Only the owner can move this item");
      if (body.parentId) {
        const target = await resolveParent(ctx, body.parentId);
        const tree = await descendants(fileId);
        if (tree.some((t) => t.id === target!.id)) throw new HttpError(400, "A folder cannot be moved into itself");
      }
      await db.query("update files set parent_id = $2, updated_at = now() where id = $1", [fileId, body.parentId]);
      await note({ did: "moved", from: await folderName(file.parent_id), to: await folderName(body.parentId), was: file.parent_id ?? "", is: body.parentId ?? "" });
    }

    if (body.trashed !== undefined) {
      if (role !== "owner") throw forbidden("Only the owner can move this item to the trash");
      const ids = (await descendants(fileId)).map((t) => t.id);
      if (body.trashed) {
        await db.query("update files set trashed_at = now(), trashed_root = $2 where id = any($1::text[]) and trashed_at is null", [ids, fileId]);
      } else {
        await db.query("update files set trashed_at = null, trashed_root = null where trashed_root = $1", [fileId]);
        // If the original folder is gone or still trashed, restore to the top level.
        const parent = file.parent_id ? await db.query("select trashed_at from files where id = $1", [file.parent_id]) : [];
        if (file.parent_id && (!parent[0] || parent[0].trashed_at)) {
          await db.query("update files set parent_id = null where id = $1", [fileId]);
        }
      }
      if (body.trashed !== !!file.trashed_at) await note(body.trashed ? { did: "removed", how: "trash" } : { did: "added", how: "restored" });
    }
    const rows = await db.query<FileRow>(`${SELECT} where f.id = $1`, [fileId]);
    return { file: toMeta(rows[0]!, role) };
  });

  /** Star or unstar an item for the signed-in person. Anyone who can open it may star it. */
  app.put("/files/:id/star", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { starred } = z.object({ starred: z.boolean() }).parse(req.body);
    await requireAccess(ctx, fileId, "viewer");
    if (starred) await db.query("insert into stars (user_id, file_id) values ($1, $2) on conflict do nothing", [user.id, fileId]);
    else await db.query("delete from stars where user_id = $1 and file_id = $2", [user.id, fileId]);
    return { starred };
  });

  /** Permanently delete. Only items already in the trash. */
  app.delete("/files/:id", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file, role } = await requireAccess(ctx, fileId, "owner");
    if (role !== "owner") throw forbidden();
    if (!file.trashed_at) throw new HttpError(400, "Move the item to the trash first");
    await purge(fileId);
    if (ctx.user) await noteDrive(req, ctx.user.id, file, { did: "removed", how: "gone" });
    return { ok: true };
  });

  app.delete("/trash", async (req) => {
    const user = await requireUser(req);
    const roots = await db.query<FileRow>(`select ${FILE_COLUMNS} from files f where f.owner_id = $1 and f.trashed_root = f.id`, [user.id]);
    for (const r of roots) {
      await purge(r.id);
      await noteDrive(req, user.id, r, { did: "removed", how: "gone" });
    }
    const research = await db.query<{ id: string }>("select id from research where user_id = $1 and trashed_at is not null", [user.id]);
    for (const r of research) await purgeResearch(r.id);
    return { deleted: roots.length + research.length };
  });

  app.post("/files/:id/copy", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind === "folder") throw new HttpError(400, "Folders cannot be copied yet");
    const wanted = z.object({ id: madeId }).parse(req.body ?? {}).id;
    const there = await alreadyMade(ctx, wanted);
    if (there) return { file: there };
    const copyId = (ctx.run && wanted) || id();
    const original = isEditorKind(file.kind) ? await currentState(fileId) : null;
    const media = original ? await mediaIn(ctx, original) : [];
    await assertQuota(user.id, media.reduce((sum, m) => sum + Number(m.size), Number(file.size)));
    let blobKey: string | null = null;
    if (file.blob_key) {
      blobKey = `blobs/${copyId}/${id(6)}`;
      await storage.put(blobKey, await storage.get(file.blob_key));
    }
    // Copies land next to the original when the caller owns that folder, else at their top level.
    const parentId = file.owner_id === user.id ? file.parent_id : null;
    await db.query("insert into files (id, owner_id, parent_id, name, kind, mime, size, blob_key) values ($1,$2,$3,$4,$5,$6,$7,$8)", [
      copyId, user.id, parentId, `Copy of ${file.name}`.slice(0, 255), file.kind, file.mime, file.size, blobKey,
    ]);
    if (file.blob_key && blobKey) await copyScans(file.blob_key, blobKey);
    if (original) await db.query("insert into ydocs (file_id, state) values ($1, $2)", [copyId, await ownMedia(original, media, copyId)]);
    await passOnResearch(user.id, fileId, copyId);
    await noteDrive(req, user.id, { id: copyId, name: `Copy of ${file.name}`.slice(0, 255), kind: file.kind }, { did: "added", how: "copied", to: await folderName(parentId) });
    const rows = await db.query<FileRow>(`${SELECT} where f.id = $1`, [copyId]);
    return { file: toMeta(rows[0]!, "owner") };
  });

  app.get("/files/:id/download", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { inline } = req.query as { inline?: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind !== "blob" || !file.blob_key) throw new HttpError(400, "Open this file in its editor and export it from there");
    const mime = cleanMime(file.mime) ?? "application/octet-stream";
    const showInline = inline === "1" && INLINE_SAFE.test(mime);
    // Whatever the file turns out to hold, it gets no scripts and no access to this site. (A PDF viewer does not open under a sandbox.)
    if (mime !== "application/pdf") reply.header("content-security-policy", "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
    reply
      .header("content-type", showInline ? (mime === "text/plain" ? "text/plain; charset=utf-8" : mime) : "application/octet-stream")
      .header("content-length", Number(file.size))
      .header("content-disposition", contentDisposition(file.name, showInline))
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, no-cache");
    return reply.send(await storage.get(file.blob_key));
  });

  /** The user's own items under a folder (or the whole Drive), all levels, for the organising assistant. Names and kinds only. */
  app.get("/drive/tree", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { folder } = z.object({ folder: z.string().max(64).optional() }).parse(req.query);
    let name = "My Drive";
    if (folder) {
      const { file, role } = await requireAccess(ctx, folder, "editor");
      if (file.kind !== "folder" || role !== "owner") throw forbidden("Only your own folders can be organised");
      name = file.name;
    }
    const LIMIT = 400;
    const rows = await db.query<{ id: string; name: string; kind: string; parent_id: string | null; starred: boolean }>(
      `with recursive tree as (
         select id, name, kind, parent_id, 1 as depth from files
           where owner_id = $1 and trashed_at is null and parent_id is not distinct from $2
         union all
         select f.id, f.name, f.kind, f.parent_id, t.depth + 1 from files f join tree t on f.parent_id = t.id
           where f.owner_id = $1 and f.trashed_at is null and t.depth < 6
       ) select id, name, kind, parent_id, exists(select 1 from stars s where s.user_id = $1 and s.file_id = tree.id) as starred
         from tree order by depth, name limit ${LIMIT + 1}`,
      [user.id, folder ?? null],
    );
    return {
      name,
      truncated: rows.length > LIMIT,
      items: rows.slice(0, LIMIT).map((r) => ({ id: r.id, name: r.name, kind: r.kind, parentId: r.parent_id, ...(r.starred ? { starred: true } : {}) })),
    };
  });

  /** Whether "Download as PDF" is available: it needs the optional converter. */
  // Signed-in people only, as the conversion itself is: a guest on a share link is not offered what would be refused.
  app.get("/convert/status", async (req) => ({ pdf: !!config.convertUrl && !!(await getCtx(req)).user }));

  /** Turns a Word, Excel or PowerPoint file the editor just built into a PDF. Nothing is stored. */
  app.post("/convert/pdf", { bodyLimit: 60 * 1024 * 1024 }, async (req, reply) => {
    await requireUser(req);
    const { from } = z.object({ from: z.enum(["docx", "xlsx", "pptx"]) }).parse(req.query);
    if (!config.convertUrl) throw new HttpError(501, "Download as PDF needs the optional converter, which is not switched on for this workspace. Use Print or save as PDF instead.");
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, "No file was sent");
    let res: Response;
    try {
      res = await fetch(`${config.convertUrl}/convert?from=${from}&to=pdf`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(req.body),
        signal: AbortSignal.timeout(150_000),
      });
    } catch {
      throw new HttpError(502, "The converter could not be reached");
    }
    if (!res.ok) throw new HttpError(502, "The PDF could not be made. Use Print or save as PDF instead.");
    const out = Buffer.from(await res.arrayBuffer());
    reply.header("content-type", "application/pdf").header("content-length", out.length).header("cache-control", "private, no-store");
    return reply.send(out);
  });

  /** An old Office or OpenDocument upload, converted to the modern format the editors can import. Needs the optional converter. */
  app.get("/files/:id/converted", async (req, reply) => {
    const ctx = await getCtx(req);
    await requireUser(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind !== "blob" || !file.blob_key) throw new HttpError(400, "This file does not need converting");
    const from = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
    const to = ({ doc: "docx", odt: "docx", rtf: "docx", xls: "xlsx", ods: "xlsx", ppt: "pptx", odp: "pptx" } as Record<string, string>)[from];
    if (!to) throw new HttpError(400, "This kind of file cannot be converted");
    if (!config.convertUrl) {
      throw new HttpError(
        501,
        `Opening .${from} files needs the optional converter, which is not switched on for this workspace. Save the file as .${to} and upload that, or ask your admin to switch the converter on.`,
      );
    }
    if (Number(file.size) > 100 * 1024 ** 2) throw new HttpError(413, "This file is too large to convert");
    let res: Response;
    try {
      res = await fetch(`${config.convertUrl}/convert?from=${from}&to=${to}`, {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: new Uint8Array(await readAll(file.blob_key)),
        signal: AbortSignal.timeout(150_000),
      });
    } catch {
      throw new HttpError(502, "The converter could not be reached");
    }
    if (!res.ok) throw new HttpError(502, "The file could not be converted. It may be damaged or protected by a password.");
    const out = Buffer.from(await res.arrayBuffer());
    reply.header("content-type", "application/octet-stream").header("content-length", out.length).header("cache-control", "private, no-store");
    return reply.send(out);
  });

  /**
   * An uploaded HTML file, served so it can run as a page inside the viewer's frame without being able to reach
   * anything. The policy below is the whole safety story, so it is spelt out:
   * - `sandbox allow-scripts` gives the page an origin of its own, even when this address is opened directly, so
   *   its scripts cannot read the viewer's session, cookies or files, or call the GleamSuite API as them.
   * - Nothing loads from, or is sent to, any other server: no connections, no forms, no frames. Scripts may be the
   *   page's own or the kit GleamSuite ships (/kit/); pictures, fonts and media must be embedded in the file.
   */
  app.get("/files/:id/page", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind !== "blob" || !file.blob_key || !/\.html?$/i.test(file.name)) throw new HttpError(400, "This file is not an HTML page");
    if (Number(file.size) > PAGE_MAX_BYTES) throw new HttpError(413, "This page is too large to show here. Pages can be up to 5 MB.");
    let html = (await readAll(file.blob_key)).toString("utf8");
    // Errors in the page are passed to the viewer, which shows them: otherwise a broken page is just blank.
    const reporter = `<script>(function(){function s(m){try{parent.postMessage({gsPageError:String(m).slice(0,500)},"*")}catch(e){}}addEventListener("error",function(e){s(e.message||(e.target&&e.target.src?"Could not load "+e.target.src:"Error"))},true);addEventListener("unhandledrejection",function(e){s(e.reason&&e.reason.message||e.reason)});addEventListener("securitypolicyviolation",function(e){s("Blocked: "+(e.blockedURI||e.violatedDirective)+" (pages cannot load from or send to other servers)")})})()</script>`;
    if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, (m) => m + reporter);
    else if (/^\s*<!doctype[^>]*>/i.test(html)) html = html.replace(/^\s*<!doctype[^>]*>/i, (m) => m + reporter);
    else html = `<!doctype html>${reporter}${html}`;
    // The kit is allowed at the address this visitor reached GleamSuite by, which may not be the configured one.
    const host = String(req.headers["x-forwarded-host"] ?? "");
    const proto = String(req.headers["x-forwarded-proto"] ?? "http") === "https" ? "https" : "http";
    const kit = /^[a-z0-9.\-[\]]+(:\d+)?$/i.test(host) ? `${proto}://${host}/kit/` : `${config.publicWebUrl.replace(/\/$/, "")}/kit/`;
    reply
      .header("content-type", "text/html; charset=utf-8")
      .header(
        "content-security-policy",
        [
          "sandbox allow-scripts",
          "default-src 'none'",
          `script-src 'unsafe-inline' 'self' ${kit}`,
          "style-src 'unsafe-inline'",
          "img-src data: blob:",
          "font-src data:",
          "media-src data: blob:",
          "connect-src 'none'",
          "form-action 'none'",
          "frame-src 'none'",
          "base-uri 'none'",
        ].join("; "),
      )
      .header("x-content-type-options", "nosniff")
      .header("referrer-policy", "no-referrer")
      .header("cache-control", "private, no-store");
    return reply.send(html);
  });

  /** The saved state of a document, spreadsheet or presentation, for exporting it without opening the editor. */
  app.get("/files/:id/state", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (!isEditorKind(file.kind as FileKind)) throw new HttpError(400, "This file has no editor state");
    const state = (await currentState(fileId)) ?? Buffer.alloc(0);
    reply.header("content-type", "application/octet-stream").header("content-length", state.length).header("cache-control", "private, no-store");
    return reply.send(state);
  });

  /** What a spreadsheet has for a chart on a slide: its tables, its charts, and the numbers in one of them, worked out. */
  app.get("/files/:id/numbers", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind !== "sheet") throw new HttpError(400, "Only a spreadsheet has numbers for a chart");
    const word = z.string().max(200).optional();
    const { whole, ...ask } = z.object({ sheet: word, range: word, chart: word, whole: z.literal("1").optional() }).parse(req.query);
    if (!allowNumbers(ctx.user?.id ?? `guest:${req.ip}`)) throw new HttpError(429, "Too many requests at once. Wait a minute and try again.");
    return sheetNumbers(file.name, await currentState(fileId), { ...ask, whole: !!whole });
  });

  /**
   * Holds an exported copy (.docx, .xlsx, .pptx) of an online file for the next zip download. The browser makes
   * the copies, because that is where the exporters run; the zip route then puts them at the right place.
   */
  app.put("/drive/zip/staged/:exportId/:fileId", { bodyLimit: 60 * 1024 * 1024 }, async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { exportId, fileId } = req.params as { exportId: string; fileId: string };
    const { ext } = z.object({ ext: z.enum(["docx", "xlsx", "pptx"]) }).parse(req.query);
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(exportId)) throw new HttpError(400, "Bad export id");
    await requireAccess(ctx, fileId, "viewer");
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, "The copy is empty");
    const key = `${user.id}:${exportId}`;
    let entry = staged.get(key);
    if (!entry) {
      // One export at a time per person keeps leftovers from piling up.
      for (const [k, old] of staged) {
        if (k.startsWith(`${user.id}:`) || Date.now() - old.at > 60 * 60 * 1000) {
          staged.delete(k);
          await storage.deletePrefix(`tmp/zip/${k.replace(":", "/")}/`).catch(() => {});
        }
      }
      staged.set(key, (entry = { at: Date.now(), files: new Map() }));
    }
    if (entry.files.size >= 2000) throw new HttpError(400, "Too many files in one export");
    await storage.put(`tmp/zip/${user.id}/${exportId}/${fileId}`, req.body);
    entry.files.set(fileId, ext);
    return { ok: true };
  });

  /** What a zip download would hold: every item under a folder (or the whole Drive), so the browser can export the online files first. */
  app.get("/drive/zip/list", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { folder } = z.object({ folder: z.string().max(64).optional() }).parse(req.query);
    if (folder) await requireAccess(ctx, folder, "viewer");
    const rows = folder
      ? await db.query<{ id: string; name: string; kind: string }>(
          `with recursive tree as (
             select id, name, kind from files where parent_id = $1 and trashed_at is null
             union all
             select f.id, f.name, f.kind from files f join tree t on f.parent_id = t.id where f.trashed_at is null
           ) select * from tree`,
          [folder],
        )
      : await db.query<{ id: string; name: string; kind: string }>("select id, name, kind from files where owner_id = $1 and trashed_at is null", [user.id]);
    return { online: rows.filter((r) => isEditorKind(r.kind as FileKind)).map((r) => ({ id: r.id, name: r.name, kind: r.kind })), uploads: rows.filter((r) => r.kind === "blob").length };
  });

  /**
   * Downloads everything as one zip, folders kept: a whole Drive (no `folder`) or one folder and what is under it.
   * Uploads go in as they are. Docs, Sheets and Slides go in as the Word, Excel and PowerPoint copies the browser
   * staged just before (`staged`); any without a copy are listed in a note inside the zip.
   */
  app.get("/drive/zip", async (req, reply) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { folder, staged: exportId } = z.object({ folder: z.string().max(64).optional(), staged: z.string().max(40).optional() }).parse(req.query);
    const copies = exportId ? staged.get(`${user.id}:${exportId}`) : undefined;
    type Row = { id: string; parent_id: string | null; name: string; kind: string; blob_key: string | null; size: number };
    let rows: Row[];
    let label = "My Drive";
    if (folder) {
      const { file } = await requireAccess(ctx, folder, "viewer");
      if (file.kind !== "folder") throw new HttpError(400, "That is not a folder");
      label = file.name;
      rows = await db.query<Row>(
        `with recursive tree as (
           select id, parent_id, name, kind, blob_key, size from files where parent_id = $1 and trashed_at is null
           union all
           select f.id, f.parent_id, f.name, f.kind, f.blob_key, f.size from files f join tree t on f.parent_id = t.id where f.trashed_at is null
         ) select * from tree`,
        [folder],
      );
    } else {
      rows = await db.query<Row>("select id, parent_id, name, kind, blob_key, size from files where owner_id = $1 and trashed_at is null", [user.id]);
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    const clean = (n: string) =>
      Array.from(n, (ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? "_" : ch))
        .join("")
        .replace(/^\.+$/, "_") || "_";
    const pathOf = (row: Row): string => {
      const parts = [clean(row.name)];
      for (let p = row.parent_id ? byId.get(row.parent_id) : undefined, depth = 0; p && depth < 64; p = p.parent_id ? byId.get(p.parent_id) : undefined, depth++) {
        parts.unshift(clean(p.name));
      }
      return parts.join("/");
    };
    const zip = new ZipFile();
    const used = new Set<string>();
    const unique = (path: string) => {
      let out = path;
      for (let n = 2; used.has(out.toLowerCase()); n++) out = path.replace(/(\.[^./]*)?$/, ` (${n})$1`);
      used.add(out.toLowerCase());
      return out;
    };
    const skipped: string[] = [];
    const entries: { key: string; path: string; id: string }[] = [];
    for (const row of rows) {
      if (row.kind === "folder") zip.addEmptyDirectory(pathOf(row));
      else if (row.kind === "blob") {
        if (row.blob_key) entries.push({ key: row.blob_key, path: pathOf(row), id: row.id });
      } else {
        const ext = copies?.files.get(row.id);
        if (ext) entries.push({ key: `tmp/zip/${user.id}/${exportId}/${row.id}`, path: `${pathOf(row)}.${ext}`, id: row.id });
        else skipped.push(pathOf(row));
      }
    }
    if (skipped.length) {
      zip.addBuffer(
        Buffer.from(
          `These documents, spreadsheets and presentations are not in this zip, because a copy of them could not be made.\nOpen each one and use File > Download to export it.\n\n${skipped.sort().join("\n")}\n`,
        ),
        "Not included - read me.txt",
      );
    }
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "application/zip",
      "content-disposition": contentDisposition(`${label}.zip`),
      "cache-control": "private, no-store",
    });
    holdReply(req, reply);
    zip.outputStream.pipe(reply.raw);
    // One file at a time, so a large Drive never holds more than one open stream.
    void (async () => {
      for (const entry of entries) {
        if (reply.raw.destroyed) break;
        try {
          const stream = await storage.get(entry.key);
          const done = new Promise<void>((resolve) => stream.once("end", resolve).once("error", resolve).once("close", resolve));
          zip.addReadStream(stream, unique(entry.path), { compress: false });
          await done;
        } catch (err) {
          req.log.warn({ err, file: entry.id }, "A file could not be added to the zip");
        }
      }
      zip.end();
      if (copies && exportId) {
        staged.delete(`${user.id}:${exportId}`);
        await storage.deletePrefix(`tmp/zip/${user.id}/${exportId}/`).catch(() => {});
      }
    })();
  });

  /* ------------------------------ Versions ------------------------------ */

  app.get("/files/:id/versions", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    await requireAccess(ctx, fileId, "viewer");
    const rows = await db.query(
      `select v.id, v.file_id, v.label, v.size, v.created_at, u.name as created_by_name
       from file_versions v left join users u on u.id = v.created_by
       where v.file_id = $1 order by v.created_at desc limit 200`,
      [fileId],
    );
    return {
      versions: rows.map((v) => ({
        id: v.id,
        fileId: v.file_id,
        label: v.label,
        size: Number(v.size),
        createdAt: new Date(v.created_at).toISOString(),
        createdByName: v.created_by_name,
      })),
    };
  });

  app.post("/files/:id/versions", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z.object({ label: z.string().trim().max(120).optional() }).parse(req.body ?? {});
    const { file } = await requireAccess(ctx, fileId, "editor");
    if (!isEditorKind(file.kind)) throw new HttpError(400, "Upload a new copy to add a version of this file");
    const state = await currentState(fileId);
    if (!state) throw new HttpError(400, "This file has no content yet");
    await saveVersion(fileId, state, body.label || `Saved ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, ctx.user?.id ?? null);
    return { ok: true };
  });

  /**
   * Adds to the end of a document, spreadsheet or presentation and never changes what is there: text after the last
   * paragraph, rows below the last filled row, or a slide after the last one. People who have the file open see it
   * arrive. A version of the file as it was is saved first, and its id returned, so the addition can be taken back.
   */
  app.post("/files/:id/append", { bodyLimit: 2 * 1024 * 1024 }, async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({
        /** Documents: what to add, as an encoded document whose content goes after the last paragraph. */
        state: z.string().max(900_000).optional(),
        /** Spreadsheets: rows of cell values, and the tab they go on (the first tab when not named). */
        rows: z.array(z.array(z.string().max(5_000)).max(50)).min(1).max(1_000).optional(),
        sheet: z.string().max(200).optional(),
        /** Presentations: the new slide's title, body text and speaker notes. */
        slide: z.object({ title: z.string().max(300), body: z.string().max(5_000).optional(), notes: z.string().max(10_000).optional() }).optional(),
      })
      .parse(req.body);
    const { file } = await requireAccess(ctx, fileId, "editor");
    if (file.trashed_at) throw new HttpError(400, "This file is in the trash");
    let added: number;
    let versionId: string;
    if (file.kind === "doc") {
      if (!body.state) throw new HttpError(400, "Send the text to add");
      const extra = new Y.Doc();
      try {
        Y.applyUpdate(extra, new Uint8Array(Buffer.from(body.state, "base64")));
      } catch {
        throw new HttpError(400, "The text to add could not be read");
      }
      const blocks = extra.getXmlFragment(DOC_FRAGMENT).toArray();
      if (!blocks.length) throw new HttpError(400, "The text to add is empty");
      await assertQuota(user.id, body.state.length);
      versionId = await editDocument(fileId, user.id, () => textAdded(extra), (doc) => {
        const content = doc.getXmlFragment(DOC_FRAGMENT);
        content.insert(content.length, blocks.map((b) => b.clone() as Y.XmlElement | Y.XmlText));
      });
      added = blocks.length;
    } else if (file.kind === "sheet") {
      if (!body.rows) throw new HttpError(400, "Send the rows to add");
      await assertQuota(user.id, JSON.stringify(body.rows).length);
      const { rows, sheet } = body;
      /** The tab they go on, and its name when there are others. */
      const target = (doc: Y.Doc) => {
        const tabs = doc.getArray<SheetTab>(SHEETS_TABS).toArray();
        const wanted = sheet?.trim().toLowerCase();
        const tab = wanted ? tabs.find((t) => t.name.toLowerCase() === wanted) : tabs[0];
        if (!tab) throw new HttpError(400, sheet ? `There is no tab named "${sheet}"` : "The spreadsheet has no tabs");
        return { tab, named: tabs.length > 1 ? tab.name : null };
      };
      versionId = await editDocument(fileId, user.id, (doc) => rowsAdded(rows, target(doc).named), (doc) => {
        const { tab } = target(doc);
        const cells = doc.getMap<CellData>(SHEETS_CELLS);
        let last = -1;
        for (const [key, cell] of cells) {
          const at = parseCellKey(key);
          if (at?.sheetId === tab.id && cell.v !== undefined && cell.v !== "") last = Math.max(last, at.row);
        }
        rows.forEach((row, r) =>
          row.forEach((v, c) => {
            if (v !== "") cells.set(cellKey(tab.id, last + 1 + r, c), { v });
          }),
        );
      });
      added = rows.length;
    } else if (file.kind === "slides") {
      if (!body.slide) throw new HttpError(400, "Send the slide to add");
      const { title, body: text, notes } = body.slide;
      versionId = await editDocument(fileId, user.id, () => slideAdded(title), (doc) => {
        doc.getArray(SLIDES_LIST).push([createSlide(text ? "title-content" : "section", { title, body: text ?? "", notes: notes ?? "" })]);
      });
      added = 1;
    } else {
      throw new HttpError(400, "Only documents, spreadsheets and presentations can be added to");
    }
    const what = body.state ? extractedFrom(body.state) : body.rows ? body.rows.slice(0, 4).map((r) => r.join(" | ")).join(" / ") : (body.slide?.title ?? "");
    await noteDrive(req, user.id, file, { did: "changed", how: "text", to: what.replace(/\s+/g, " ").slice(0, 200) });
    return { ok: true, versionId, added };
  });

  app.post("/files/:id/versions/:versionId/restore", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId, versionId } = req.params as { id: string; versionId: string };
    const { file } = await requireAccess(ctx, fileId, "editor");
    const rows = await db.query("select * from file_versions where id = $1 and file_id = $2", [versionId, fileId]);
    const version = rows[0];
    if (!version) throw notFound();

    if (version.snapshot) {
      const before = await currentState(fileId);
      if (before) await saveVersion(fileId, before, "Before restore", ctx.user?.id ?? null);
      await replaceState(fileId, Buffer.from(version.snapshot));
      await markEdited(fileId, ctx.user?.id ?? null);
    } else if (version.blob_key && file.blob_key) {
      // Swap: the current upload becomes a version, the chosen version becomes current.
      await db.query("insert into file_versions (id, file_id, label, size, blob_key, created_by) values ($1,$2,$3,$4,$5,$6)", [
        id(), fileId, "Before restore", file.size, file.blob_key, ctx.user?.id ?? null,
      ]);
      await db.query("update files set blob_key = $2, size = $3, updated_at = now() where id = $1", [fileId, version.blob_key, version.size]);
      await db.query("delete from file_versions where id = $1", [versionId]);
    } else {
      throw new HttpError(400, "This version cannot be restored");
    }
    return { ok: true };
  });

  /**
   * What a document, spreadsheet or presentation held in an earlier version, for looking at it before restoring.
   * For editors only: an old version can hold text that was taken out before the file was shared.
   */
  app.get("/files/:id/versions/:versionId/state", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId, versionId } = req.params as { id: string; versionId: string };
    await requireAccess(ctx, fileId, "editor");
    const rows = await db.query<{ snapshot: Uint8Array | null }>("select snapshot from file_versions where id = $1 and file_id = $2", [versionId, fileId]);
    if (!rows[0]?.snapshot) throw notFound();
    const state = Buffer.from(rows[0].snapshot);
    reply.header("content-type", "application/octet-stream").header("content-length", state.length).header("cache-control", "private, no-store");
    return reply.send(state);
  });

  app.get("/files/:id/versions/:versionId/download", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId, versionId } = req.params as { id: string; versionId: string };
    const { file } = await requireAccess(ctx, fileId, "viewer");
    const rows = await db.query("select blob_key, size from file_versions where id = $1 and file_id = $2", [versionId, fileId]);
    if (!rows[0]?.blob_key) throw notFound();
    reply
      .header("content-type", "application/octet-stream")
      .header("content-length", Number(rows[0].size))
      .header("content-disposition", contentDisposition(file.name))
      .header("content-security-policy", "sandbox; default-src 'none'")
      .header("x-content-type-options", "nosniff");
    return reply.send(await storage.get(rows[0].blob_key));
  });

  /* ------------------------------ Chunked uploads ------------------------------ */

  app.post("/uploads", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const body = z
      .object({
        name,
        size: z.number().int().min(0).max(50 * 1024 ** 3),
        mime: z.string().max(200).optional(),
        parentId: z.string().nullable().optional(),
      })
      .parse(req.body);
    const parent = await resolveParent(ctx, body.parentId);
    // Uploads that were started and not finished hold their space too, so starting many cannot go past the quota.
    const pending = await db.query<{ n: number; bytes: number }>(
      "select count(*)::int as n, coalesce(sum(size), 0)::float8 as bytes from uploads where user_id = $1 and created_at > now() - interval '24 hours'",
      [user.id],
    );
    if ((pending[0]?.n ?? 0) >= 200) throw new HttpError(429, "Too many uploads in progress. Wait for some to finish.");
    await assertQuota(user.id, body.size + Number(pending[0]?.bytes ?? 0));
    const uploadId = id();
    const chunks = Math.max(1, Math.ceil(body.size / config.chunkBytes));
    await db.query("insert into uploads (id, user_id, parent_id, name, mime, size, chunks) values ($1,$2,$3,$4,$5,$6,$7)", [
      uploadId, user.id, parent?.id ?? null, body.name, cleanMime(body.mime), body.size, chunks,
    ]);
    return { uploadId, chunkSize: config.chunkBytes, chunks };
  });

  app.put("/uploads/:id/chunks/:index", { bodyLimit: config.chunkBytes + 1024 }, async (req) => {
    const user = await requireUser(req);
    const { id: uploadId, index } = req.params as { id: string; index: string };
    const n = Number(index);
    const rows = await db.query("select chunks from uploads where id = $1 and user_id = $2", [uploadId, user.id]);
    if (!rows[0]) throw notFound();
    if (!Number.isInteger(n) || n < 0 || n >= rows[0].chunks) throw new HttpError(400, "Invalid chunk index");
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, "Send the chunk as application/octet-stream");
    await storage.put(`tmp/${uploadId}/${n}`, req.body);
    return { ok: true };
  });

  app.post("/uploads/:id/complete", async (req) => {
    const user = await requireUser(req);
    const { id: uploadId } = req.params as { id: string };
    const rows = await db.query("select * from uploads where id = $1 and user_id = $2", [uploadId, user.id]);
    const upload = rows[0];
    if (!upload) throw notFound();
    await assertQuota(user.id, Number(upload.size));

    // Uploading a file with the same name into the same folder adds a version instead of a duplicate.
    const existing = await db.query<FileRow>(
      `select ${FILE_COLUMNS} from files f
       where f.kind = 'blob' and f.name = $1 and f.trashed_at is null and f.owner_id = $3
         and f.parent_id is not distinct from $2`,
      [upload.name, upload.parent_id, user.id],
    );
    const fileId = existing[0]?.id ?? id();
    const blobKey = `blobs/${fileId}/${id(6)}`;

    let written = 0;
    async function* parts() {
      for (let i = 0; i < upload.chunks; i++) {
        let stream: Readable;
        try {
          stream = await storage.get(`tmp/${uploadId}/${i}`);
        } catch {
          throw new HttpError(400, `Chunk ${i} is missing`);
        }
        for await (const chunk of stream) {
          written += (chunk as Buffer).length;
          yield chunk as Buffer;
        }
      }
    }
    try {
      if (Number(upload.size) === 0) await storage.put(blobKey, Buffer.alloc(0));
      else await storage.put(blobKey, Readable.from(parts()));
      if (written !== Number(upload.size)) throw new HttpError(400, "Upload is incomplete. Try again.");
    } catch (err) {
      await storage.delete(blobKey).catch(() => {});
      throw (err as any)?.code === "ENOENT" ? new HttpError(400, "Upload is incomplete. Try again.") : err;
    } finally {
      await storage.deletePrefix(`tmp/${uploadId}/`).catch(() => {});
      await db.query("delete from uploads where id = $1", [uploadId]);
    }

    if (existing[0]) {
      await db.query("insert into file_versions (id, file_id, label, size, blob_key, created_by) values ($1,$2,$3,$4,$5,$6)", [
        id(), fileId, null, existing[0].size, existing[0].blob_key, user.id,
      ]);
      await db.query("update files set blob_key = $2, size = $3, mime = $4, updated_at = now() where id = $1", [
        fileId, blobKey, upload.size, upload.mime,
      ]);
    } else {
      await db.query("insert into files (id, owner_id, parent_id, name, kind, mime, size, blob_key) values ($1,$2,$3,$4,'blob',$5,$6,$7)", [
        fileId, user.id, upload.parent_id, upload.name, upload.mime, upload.size, blobKey,
      ]);
      await noteDrive(req, user.id, { id: fileId, name: upload.name, kind: "blob" }, { did: "added", how: "uploaded", to: await folderName(upload.parent_id) });
    }
    const out = await db.query<FileRow>(`${SELECT} where f.id = $1`, [fileId]);
    return { file: toMeta(out[0]!, "owner"), newVersion: !!existing[0] };
  });

  /* ------------------------------ Embedded media ------------------------------ */

  app.post("/files/:id/media", { bodyLimit: config.maxMediaBytes }, async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(ctx, fileId, "editor");
    const mime = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    if (!MEDIA_TYPES.test(mime)) throw new HttpError(415, "Only images, video and audio can be embedded");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "Empty upload");
    await assertQuota(file.owner_id, req.body.length);
    const mediaId = id();
    const blobKey = `media/${fileId}/${mediaId}`;
    await storage.put(blobKey, req.body);
    await db.query("insert into media (id, file_id, mime, size, blob_key) values ($1,$2,$3,$4,$5)", [mediaId, fileId, mime, req.body.length, blobKey]);
    noteEditor(fileId, ctx.user?.id ?? null);
    return { url: `/api/files/${fileId}/media/${mediaId}` };
  });

  app.get("/files/:id/media/:mediaId", async (req, reply) => {
    const ctx = await getCtx(req);
    const { id: fileId, mediaId } = req.params as { id: string; mediaId: string };
    await requireAccess(ctx, fileId, "viewer");
    const rows = await db.query("select mime, size, blob_key from media where id = $1 and file_id = $2", [mediaId, fileId]);
    if (!rows[0]) throw notFound();
    reply
      .header("content-type", rows[0].mime)
      .header("content-length", Number(rows[0].size))
      .header("x-content-type-options", "nosniff")
      // SVG can carry scripts; the sandbox keeps it inert even when opened directly.
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
      .header("cache-control", "private, max-age=31536000, immutable");
    return reply.send(await storage.get(rows[0].blob_key));
  });
}
