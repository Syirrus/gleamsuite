import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { PermissionEntry, ShareLink } from "@gleamsuite/core";
import { getCtx, grantLink } from "../auth";
import { requireAccess } from "../access";
import { db } from "../db";
import { handOverItem } from "../handover";
import { fileHref, type FileKind } from "@gleamsuite/core";
import { config } from "../config";
import { mailReady, sendMail } from "../mail";
import { HttpError, hashPassword, id, notFound, rateLimiter, verifyPassword } from "../util";

const grantRole = z.enum(["viewer", "commenter", "editor"]);
const allowUnlock = rateLimiter(10, 10 * 60 * 1000);
const allowLink = rateLimiter(30, 10 * 60 * 1000);

const toLink = (row: any): ShareLink => ({
  id: row.id,
  token: row.token,
  role: row.role,
  hasPassword: !!row.password_hash,
  expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
  createdAt: new Date(row.created_at).toISOString(),
});

export async function sharingRoutes(app: FastifyInstance) {
  app.get("/files/:id/sharing", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const { file, role } = await requireAccess(ctx, fileId, "viewer");
    const owner = (await db.query("select id, name, email from users where id = $1", [file.owner_id]))[0];
    const permissions = await db.query<PermissionEntry>(
      `select p.user_id as "userId", u.email, u.name, p.role
       from permissions p join users u on u.id = p.user_id where p.file_id = $1 order by u.name`,
      [fileId],
    );
    // Link tokens are credentials and email addresses are private: both are for the owner only.
    const links = role === "owner"
      ? (await db.query("select * from share_links where file_id = $1 order by created_at", [fileId])).map(toLink)
      : [];
    return {
      kind: file.kind,
      canManage: role === "owner",
      owner: { id: owner.id, name: owner.name, email: role === "owner" ? owner.email : "" },
      // Owning a folder gives an owner's rights over what others put in it, but not the right to give their items away.
      canTransfer: !!ctx.user && ctx.user.id === file.owner_id && !file.trashed_at,
      permissions: role === "owner" ? permissions : ctx.user ? permissions.map((p) => ({ ...p, email: "" })) : [],
      links,
    };
  });

  app.put("/files/:id/permissions", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z.object({ email: z.string().trim().toLowerCase().email(), role: grantRole, notify: z.boolean().optional() }).parse(req.body);
    const { file } = await requireAccess(ctx, fileId, "owner");
    const users = await db.query("select id, email, name from users where email = $1", [body.email]);
    if (!users[0]) throw new HttpError(404, "No account uses that email. A workspace admin can add them under Settings > People, or share a link instead.");
    if (users[0].id === file.owner_id) throw new HttpError(400, "That person already owns this file");
    await db.query(
      `insert into permissions (file_id, user_id, role) values ($1, $2, $3)
       on conflict (file_id, user_id) do update set role = excluded.role`,
      [fileId, users[0].id, body.role],
    );
    // Tell the person by email when mail is set up, unless the owner asked not to.
    if (body.notify !== false && ctx.user && (await mailReady())) {
      const what = { viewer: "view", commenter: "comment on", editor: "edit" }[body.role];
      sendMail({
        to: users[0].email,
        subject: `${ctx.user.name} shared "${file.name}" with you`,
        text: `Hello ${users[0].name},\n\n${ctx.user.name} (${ctx.user.email}) shared "${file.name}" with you. You can ${what} it.\n\nOpen it: ${config.publicWebUrl}${fileHref({ id: file.id, kind: file.kind as FileKind })}`,
        replyTo: ctx.user.email,
      }).catch((err) => req.log.error(err, "share notification failed"));
    }
    return { ok: true };
  });

  app.delete("/files/:id/permissions/:userId", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId, userId } = req.params as { id: string; userId: string };
    await requireAccess(ctx, fileId, "owner");
    await db.query("delete from permissions where file_id = $1 and user_id = $2", [fileId, userId]);
    return { ok: true };
  });

  /** Gives the item to someone else, who then owns it. Only they can give it back. */
  app.post("/files/:id/owner", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z.object({ email: z.string().trim().toLowerCase().email(), keepAccess: z.boolean().default(true) }).parse(req.body);
    await requireAccess(ctx, fileId, "owner");
    if (!ctx.user) throw notFound();
    const done = await handOverItem(fileId, ctx.user.id, body.email, body.keepAccess);
    if (await mailReady()) {
      sendMail({
        to: done.to.email,
        subject: `${ctx.user.name} made you the owner of "${done.file.name}"`,
        text: `Hello ${done.to.name},\n\n${ctx.user.name} (${ctx.user.email}) gave you "${done.file.name}". You own it now, and it counts towards your storage.\n\nOpen it: ${config.publicWebUrl}${fileHref({ id: done.file.id, kind: done.file.kind as FileKind })}`,
        replyTo: ctx.user.email,
      }).catch((err) => req.log.error(err, "ownership notification failed"));
    }
    return { owner: { id: done.to.id, name: done.to.name }, items: done.items, moved: done.moved };
  });

  app.post("/files/:id/links", async (req) => {
    const ctx = await getCtx(req);
    const { id: fileId } = req.params as { id: string };
    const body = z
      .object({
        role: grantRole,
        password: z.string().min(4, "Use at least 4 characters").max(200).optional(),
        expiresAt: z.string().datetime().optional(),
      })
      .parse(req.body);
    await requireAccess(ctx, fileId, "owner");
    if (body.expiresAt && Date.parse(body.expiresAt) <= Date.now()) throw new HttpError(400, "Expiry must be in the future");
    const linkId = id();
    await db.query("insert into share_links (id, file_id, token, role, password_hash, expires_at, created_by) values ($1,$2,$3,$4,$5,$6,$7)", [
      linkId, fileId, id(24), body.role, body.password ? await hashPassword(body.password) : null, body.expiresAt ?? null, ctx.user?.id ?? null,
    ]);
    return { link: toLink((await db.query("select * from share_links where id = $1", [linkId]))[0]) };
  });

  app.delete("/links/:id", async (req) => {
    const ctx = await getCtx(req);
    const { id: linkId } = req.params as { id: string };
    const rows = await db.query("select file_id from share_links where id = $1", [linkId]);
    if (!rows[0]) throw notFound();
    await requireAccess(ctx, rows[0].file_id, "owner");
    await db.query("delete from share_links where id = $1", [linkId]);
    return { ok: true };
  });

  /** What a visitor may know about a link before unlocking it. */
  app.get("/links/:token", async (req) => {
    const { token } = req.params as { token: string };
    const rows = await db.query(
      `select l.password_hash, l.expires_at, f.trashed_at from share_links l join files f on f.id = l.file_id where l.token = $1`,
      [token],
    );
    const link = rows[0];
    if (!link || link.trashed_at || (link.expires_at && new Date(link.expires_at) < new Date())) {
      throw new HttpError(404, "This link does not exist or has expired");
    }
    return { needsPassword: !!link.password_hash };
  });

  /** Unlocks a link for this browser and says where to go. */
  app.post("/links/:token/access", async (req, reply) => {
    const { token } = req.params as { token: string };
    const body = z.object({ password: z.string().max(200).optional() }).parse(req.body ?? {});
    const rows = await db.query(
      `select l.id, l.password_hash, l.expires_at, f.id as file_id, f.kind, f.trashed_at
       from share_links l join files f on f.id = l.file_id where l.token = $1`,
      [token],
    );
    const link = rows[0];
    if (!link || link.trashed_at || (link.expires_at && new Date(link.expires_at) < new Date())) {
      throw new HttpError(404, "This link does not exist or has expired");
    }
    if (link.password_hash) {
      // The second limit is per link whatever the caller's address, which a caller can make up.
      if (!allowUnlock(`${req.ip}:${link.id}`) || !allowLink(link.id)) throw new HttpError(429, "Too many attempts. Try again later.");
      if (!(await verifyPassword(body.password ?? "", link.password_hash))) throw new HttpError(401, "Wrong password");
    }
    grantLink(req, reply, link.id);
    return { file: { id: link.file_id, kind: link.kind } };
  });
}
