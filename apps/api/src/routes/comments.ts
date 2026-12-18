import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { roleAtLeast, type Comment } from "@gleamsuite/core";
import { getCtx } from "../auth";
import { requireAccess } from "../access";
import { db } from "../db";
import { HttpError, forbidden, id, notFound } from "../util";

const toComment = (row: any): Comment => ({
  id: row.id,
  fileId: row.file_id,
  parentId: row.parent_id,
  authorId: row.author_id,
  authorName: row.author_name,
  anchor: row.anchor,
  quote: row.quote,
  body: row.body,
  resolved: row.resolved,
  createdAt: new Date(row.created_at).toISOString(),
});

export async function commentRoutes(app: FastifyInstance) {
  app.get("/files/:id/comments", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    await requireAccess(ctx, fileId, "viewer");
    const rows = await db.query("select * from comments where file_id = $1 order by created_at limit 2000", [fileId]);
    return { comments: rows.map(toComment) };
  });

  app.post("/files/:id/comments", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({
        body: z.string().trim().min(1).max(5000),
        anchor: z.string().max(200).nullable().optional(),
        quote: z.string().max(500).nullable().optional(),
        parentId: z.string().nullable().optional(),
      })
      .parse(req.body);
    await requireAccess(ctx, fileId, "commenter");
    if (body.parentId) {
      const parent = await db.query("select 1 from comments where id = $1 and file_id = $2 and parent_id is null", [body.parentId, fileId]);
      if (!parent[0]) throw new HttpError(400, "That thread no longer exists");
    }
    const commentId = id();
    await db.query(
      "insert into comments (id, file_id, parent_id, author_id, author_name, anchor, quote, body) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [commentId, fileId, body.parentId ?? null, ctx.user?.id ?? null, ctx.user?.name ?? "Guest", body.anchor ?? null, body.quote?.slice(0, 500) ?? null, body.body],
    );
    return { comment: toComment((await db.query("select * from comments where id = $1", [commentId]))[0]) };
  });

  const load = async (req: any) => {
    const ctx = await getCtx(req);
    const { id: commentId } = req.params as { id: string };
    const rows = await db.query("select * from comments where id = $1", [commentId]);
    if (!rows[0]) throw notFound();
    const { role } = await requireAccess(ctx, rows[0].file_id, "commenter");
    // Authors manage their own comments; editors can moderate any.
    const own = !!ctx.user && rows[0].author_id === ctx.user.id;
    if (!own && !roleAtLeast(role, "editor")) throw forbidden();
    return rows[0];
  };

  app.patch("/comments/:id", async (req) => {
    const row = await load(req);
    const body = z.object({ resolved: z.boolean() }).parse(req.body);
    await db.query("update comments set resolved = $2 where id = $1", [row.id, body.resolved]);
    return { ok: true };
  });

  app.delete("/comments/:id", async (req) => {
    const row = await load(req);
    await db.query("delete from comments where id = $1", [row.id]);
    return { ok: true };
  });
}
