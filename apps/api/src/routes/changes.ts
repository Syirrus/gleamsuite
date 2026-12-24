import type { FastifyInstance } from "fastify";
import { isEditorKind, MAX_CHANGES, type ChangeBatch } from "@gleamsuite/core";
import { z } from "zod";
import { getCtx, requireUser } from "../auth";
import { requireAccess } from "../access";
import { driveChanges, fileChanges, writeBatch } from "../changes";
import { db } from "../db";
import { editedSince } from "../rooms";
import { HttpError } from "../util";

/** A file's words and values as they were, for comparing. A larger one is not kept, so only the assistant's changes are logged. */
const MAX_SHAPE = 4 * 1024 * 1024;

const words = z.string().max(2000).optional();
const change = z.object({
  did: z.enum(["changed", "added", "removed", "moved"]),
  what: z.string().max(200),
  from: words,
  to: words,
  was: z.string().max(40).optional(),
  is: z.string().max(40).optional(),
  count: z.number().int().optional(),
  at: z.object({
    slide: z.string().max(60).optional(),
    part: z.string().max(200).optional(),
    n: z.number().int().optional(),
    under: z.string().max(300).optional(),
    tab: z.string().max(60).optional(),
    tabName: z.string().max(300).optional(),
    cell: z.string().max(40).optional(),
    row: z.string().max(100).optional(),
    col: z.string().max(100).optional(),
  }),
});

export function changeRoutes(app: FastifyInstance): void {
  /** What this person changed in a file lately, and how it was at the last look. */
  app.get("/files/:id/changes", async (req) => {
    const user = await requireUser(req);
    const { id: fileId } = req.params as { id: string };
    const { file } = await requireAccess(await getCtx(req), fileId, "viewer");
    if (!isEditorKind(file.kind)) throw new HttpError(400, "This file has no change log");
    const [base] = await db.query<{ shape: string; at: Date; since: Date }>("select shape, at, since from change_base where user_id = $1 and file_id = $2", [user.id, fileId]);
    const batches: ChangeBatch[] = await fileChanges(user.id, fileId);
    return {
      batches,
      base: base ? { at: new Date(base.at).toISOString(), shape: JSON.parse(base.shape) as unknown } : null,
      since: base ? new Date(base.since).toISOString() : null,
    };
  });

  /**
   * Writes changes down, and how the file is now, which the next look is compared with. `seen` is the last look the
   * changes were compared with: when another window was quicker, the comparison has to be made again.
   */
  app.post("/files/:id/changes", { bodyLimit: MAX_SHAPE * 2 }, async (req) => {
    const user = await requireUser(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({
        seen: z.string().nullable(),
        shape: z.unknown(),
        batch: z
          .object({ by: z.enum(["assistant", "hand"]), ask: z.string().max(4000).optional(), did: z.array(z.string().max(1000)).max(200).optional(), items: z.array(change).max(MAX_CHANGES), more: z.number().int().min(0).optional() })
          .optional(),
      })
      .parse(req.body);
    const { file } = await requireAccess(await getCtx(req), fileId, "viewer");
    if (!isEditorKind(file.kind)) throw new HttpError(400, "This file has no change log");
    const [base] = await db.query<{ at: Date }>("select at from change_base where user_id = $1 and file_id = $2", [user.id, fileId]);
    if ((base ? new Date(base.at).toISOString() : null) !== body.seen) throw new HttpError(409, "The change log was written from another window");
    let batch: ChangeBatch | null = null;
    if (body.batch && (body.batch.items.length || body.batch.did?.length)) {
      const { by, ask, ...rest } = body.batch;
      if (by === "assistant") batch = await writeBatch(user.id, fileId, { by, ask: ask?.slice(0, 500), ...rest });
      else {
        const who = base ? await editedSince(fileId, user.id, new Date(base.at)) : { me: true, others: false, last: null };
        batch = await writeBatch(user.id, fileId, { by: !who.others ? "hand" : who.me ? "both" : "others", since: base ? new Date(base.at) : null, at: who.last, ...rest });
      }
    }
    const shape = JSON.stringify(body.shape ?? null);
    if (shape.length > MAX_SHAPE) {
      await db.query("delete from change_base where user_id = $1 and file_id = $2", [user.id, fileId]);
      return { batch, at: null };
    }
    // Kept to the millisecond, as the browser gives it back.
    const [now] = await db.query<{ at: Date }>(
      `insert into change_base (user_id, file_id, shape, at) values ($1, $2, $3, date_trunc('milliseconds', now()))
       on conflict (user_id, file_id) do update set shape = excluded.shape, at = excluded.at returning at`,
      [user.id, fileId, shape],
    );
    return { batch, at: new Date(now!.at).toISOString() };
  });

  /** What this person did in Drive lately, by hand or through the assistant. */
  app.get("/drive/changes", async (req) => {
    const user = await requireUser(req);
    return { batches: await driveChanges(user.id) };
  });
}
