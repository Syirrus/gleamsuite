import { maxRole, roleAtLeast, type FileKind, type FileMeta, type Role } from "@gleamsuite/core";
import type { Ctx } from "./auth";
import { db, type Query } from "./db";
import { forbidden, notFound } from "./util";

export interface FileRow {
  id: string;
  owner_id: string;
  owner_name?: string;
  parent_id: string | null;
  name: string;
  kind: FileKind;
  mime: string | null;
  size: number;
  blob_key: string | null;
  trashed_at: Date | null;
  trashed_root: string | null;
  created_at: Date;
  updated_at: Date;
}

export const FILE_COLUMNS =
  "f.id, f.owner_id, f.parent_id, f.name, f.kind, f.mime, f.size, f.blob_key, f.trashed_at, f.trashed_root, f.created_at, f.updated_at";

export function toMeta(row: FileRow, role?: Role | null, extra: Partial<FileMeta> = {}): FileMeta {
  return {
    id: row.id,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    parentId: row.parent_id,
    name: row.name,
    kind: row.kind,
    mime: row.mime,
    size: Number(row.size),
    trashedAt: row.trashed_at ? new Date(row.trashed_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    ...(role ? { role } : {}),
    ...extra,
  };
}

/** The file followed by its ancestors, nearest first. */
export async function ancestry(fileId: string, query: Query = db.query): Promise<FileRow[]> {
  return query<FileRow>(
    `with recursive chain as (
       select f.*, 0 as depth from files f where f.id = $1
       union all
       select p.*, c.depth + 1 from files p join chain c on p.id = c.parent_id where c.depth < 64
     )
     select id, owner_id, parent_id, name, kind, mime, size, blob_key, trashed_at, trashed_root, created_at, updated_at
     from chain order by depth`,
    [fileId],
  );
}

/**
 * Effective role on a file: ownership of the file or any ancestor folder, the
 * strongest explicit grant on the file or an ancestor, or an unlocked share link.
 */
export async function resolveAccess(ctx: Ctx, fileId: string): Promise<{ file: FileRow; role: Role | null; chain: FileRow[] } | null> {
  const chain = await ancestry(fileId);
  const file = chain[0];
  if (!file) return null;
  const ids = chain.map((f) => f.id);
  let role: Role | null = null;

  if (ctx.user) {
    if (chain.some((f) => f.owner_id === ctx.user!.id)) return { file, role: "owner", chain };
    const grants = await db.query<{ role: Role }>(
      "select role from permissions where user_id = $1 and file_id = any($2::text[])",
      [ctx.user.id, ids],
    );
    for (const g of grants) role = maxRole(role, g.role);
  }
  if (ctx.linkIds.length > 0) {
    const links = await db.query<{ role: Role }>(
      `select role from share_links
       where id = any($1::text[]) and file_id = any($2::text[]) and (expires_at is null or expires_at > now())`,
      [ctx.linkIds, ids],
    );
    for (const l of links) role = maxRole(role, l.role);
  }
  return { file, role, chain };
}

/** Loads a file and checks the caller has at least `needed`. Hides existence from strangers. */
export async function requireAccess(ctx: Ctx, fileId: string, needed: Role) {
  const access = await resolveAccess(ctx, fileId);
  if (!access || !access.role) throw notFound();
  // Trashing a file withdraws it from everyone it was shared with; only owners still reach it, to restore or delete it.
  if (access.file.trashed_at && access.role !== "owner") throw notFound();
  if (!roleAtLeast(access.role, needed)) throw forbidden();
  return access as { file: FileRow; role: Role; chain: FileRow[] };
}

/**
 * The role a person or a set of unlocked share links has on a file right now, or null: when access was removed,
 * the link expired or was deleted, the file was trashed or deleted, or the account was deactivated.
 */
export async function liveRole(userId: string | null, linkIds: string[], fileId: string): Promise<Role | null> {
  if (userId && !(await db.query("select 1 from users where id = $1 and disabled_at is null", [userId]))[0]) return null;
  const access = await resolveAccess({ user: userId ? ({ id: userId } as Ctx["user"]) : null, linkIds }, fileId);
  if (!access || !access.role || access.file.trashed_at) return null;
  return access.role;
}
