import type { FastifyInstance } from "fastify";
import * as Y from "yjs";
import { z } from "zod";
import { docBlockTexts, sameBlocks } from "@gleamsuite/core";
import { getCtx, requireUser, type Ctx } from "../auth";
import { requireAccess, resolveAccess } from "../access";
import { db } from "../db";
import { currentState } from "../rooms";
import { HttpError, id } from "../util";

/**
 * Linked translations of documents. A translation is an ordinary document that remembers which document it was
 * made from and what that original's paragraphs said when the translation was last brought up to date. Changes
 * flow one way, from the original to its translations.
 */
interface Row {
  file_id: string;
  source_id: string | null;
  language: string;
  source_blocks: string[] | null;
  synced_at: string | null;
}

const blocks = z.array(z.string().max(20_000)).max(5000);

async function canSee(ctx: Ctx, fileId: string): Promise<boolean> {
  const access = await resolveAccess(ctx, fileId);
  return !!access?.role;
}

export async function translationRoutes(app: FastifyInstance) {
  /** Makes a copy of a document that is linked to it as its translation. The text is translated afterwards, in the editor. */
  app.post("/files/:id/translate", async (req) => {
    const user = await requireUser(req);
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z.object({ language: z.string().trim().min(2).max(40), blocks, id: z.string().regex(/^[\w-]{16,64}$/).optional() }).parse(req.body);
    const { file } = await requireAccess(ctx, fileId, "viewer");
    if (file.kind !== "doc") throw new HttpError(400, "Only documents can be translated this way");
    // A run of the server's that was cut short finds the copy it made.
    const wanted = ctx.run ? body.id : undefined;
    const [there] = wanted ? await db.query<{ id: string; name: string }>("select f.id, f.name from files f join translations t on t.file_id = f.id where f.id = $1 and f.owner_id = $2", [wanted, user.id]) : [];
    if (there) return there;
    const own = (await db.query<Row>("select * from translations where file_id = $1", [fileId]))[0];
    if (own?.source_id) {
      // Named only for someone who can open the original.
      const visible = await resolveAccess(ctx, own.source_id).catch(() => null);
      const source = visible?.role ? { name: visible.file.name } : undefined;
      throw new HttpError(400, `This document is itself a translation. Open the original${source ? ` ("${source.name}")` : ""} and translate from there, so every language follows the same original.`);
    }
    const existing = await db.query<{ id: string }>(
      "select f.id from translations t join files f on f.id = t.file_id where t.source_id = $1 and lower(t.language) = lower($2) and f.trashed_at is null and f.owner_id = $3",
      [fileId, body.language, user.id],
    );
    if (existing[0]) throw new HttpError(409, `You already have a ${body.language} translation of this document. Open it from the Languages menu.`);
    const copyId = wanted ?? id();
    const name = `${file.name} (${body.language})`.slice(0, 255);
    const parentId = file.owner_id === user.id ? file.parent_id : null;
    const state = await currentState(fileId);
    await db.tx(async (query) => {
      await query("insert into files (id, owner_id, parent_id, name, kind, size) values ($1,$2,$3,$4,'doc',$5)", [copyId, user.id, parentId, name, file.size]);
      if (state) await query("insert into ydocs (file_id, state) values ($1, $2)", [copyId, state]);
      await query("insert into translations (file_id, source_id, language, source_blocks) values ($1,$2,$3,$4::jsonb)", [copyId, fileId, body.language, JSON.stringify(body.blocks)]);
    });
    return { id: copyId, name };
  });

  /** What a document is a translation of, and the other languages it exists in. Empty for documents with no translations. */
  app.get("/files/:id/translation", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    await requireAccess(ctx, fileId, "viewer");
    const own = (await db.query<Row>("select * from translations where file_id = $1", [fileId]))[0];
    const rootId = own?.source_id ?? fileId;
    const family = await db.query<{ id: string; name: string; language: string | null }>(
      `select f.id, f.name, null as language from files f where f.id = $1 and f.trashed_at is null
       union all
       select f.id, f.name, t.language from translations t join files f on f.id = t.file_id where t.source_id = $1 and f.trashed_at is null
       order by language nulls first`,
      [rootId],
    );
    const versions: { id: string; name: string; language: string | null; behind: boolean }[] = [];
    for (const v of family) if (v.id === fileId || (await canSee(ctx, v.id))) versions.push({ ...v, behind: false });
    // A translation is behind when the original no longer says what it said when the translation was last updated.
    if (versions.length > 1) {
      const state = await currentState(rootId);
      const doc = new Y.Doc();
      if (state?.length) Y.applyUpdate(doc, new Uint8Array(state));
      const now = docBlockTexts(doc);
      doc.destroy();
      const rows = await db.query<Row>("select * from translations where source_id = $1", [rootId]);
      for (const v of versions) {
        const row = rows.find((r) => r.file_id === v.id);
        if (row) v.behind = row.synced_at === null || !sameBlocks(row.source_blocks ?? [], now);
      }
    }
    const source = own?.source_id ? versions.find((v) => v.id === own.source_id) : undefined;
    return {
      language: own?.language ?? null,
      /** False until the copy's text has been translated. */
      translated: own ? own.synced_at !== null : true,
      source: source ? { id: source.id, name: source.name } : null,
      sourceBlocks: own && source ? own.source_blocks : null,
      versions: versions.length > 1 ? versions : [],
    };
  });

  /** Records that a translation now matches its original; `blocks` is what the original says now, when it has changed since. */
  app.put("/files/:id/translation/synced", async (req) => {
    const ctx = await getCtx(req);
    await requireUser(req);
    const { id: fileId } = req.params as { id: string };
    const body = z.object({ blocks: blocks.optional() }).parse(req.body ?? {});
    await requireAccess(ctx, fileId, "editor");
    const rows = await db.query(
      "update translations set synced_at = now(), source_blocks = coalesce($2::jsonb, source_blocks) where file_id = $1 returning file_id",
      [fileId, body.blocks ? JSON.stringify(body.blocks) : null],
    );
    if (!rows[0]) throw new HttpError(404, "This document is not a translation");
    return { ok: true };
  });
}
