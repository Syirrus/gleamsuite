import { maxRole, type Role } from "@gleamsuite/core";
import { ancestry, type FileRow } from "./access";
import { usedBytes } from "./auth";
import { db, type Query } from "./db";
import { HttpError, forbidden, id, notFound } from "./util";

/** Handing files to a new owner: one item by the person who owns it, or everything of a deactivated account by an admin. */

export interface NewOwner {
  id: string;
  name: string;
  email: string;
}

async function newOwner(q: Query, email: string): Promise<NewOwner> {
  const [row] = await q<NewOwner & { disabled_at: Date | null }>("select id, name, email, disabled_at from users where email = $1", [email]);
  if (!row) throw new HttpError(404, "No account uses that email. A workspace admin can add them under Settings > People.");
  if (row.disabled_at) throw new HttpError(400, `${row.name}'s account is deactivated, so it cannot take over files`);
  return { id: row.id, name: row.name, email: row.email };
}

/** Makes `to` the owner of these items, which all belong to `from` and are not in the trash. */
async function reassign(q: Query, ids: string[], from: string, to: NewOwner): Promise<void> {
  const [size] = await q<{ bytes: number }>(
    `select (
       coalesce((select sum(size) from files where id = any($1::text[])), 0)
       + coalesce((select sum(size) from file_versions where file_id = any($1::text[])), 0)
       + coalesce((select sum(size) from media where file_id = any($1::text[])), 0)
     )::float8 as bytes`,
    [ids],
  );
  const [quota] = await q<{ quota_bytes: number }>("select quota_bytes from users where id = $1", [to.id]);
  if ((await usedBytes(to.id, q)) + Number(size!.bytes) > Number(quota!.quota_bytes)) {
    throw new HttpError(413, `${to.name} does not have enough storage left for this. A workspace admin can raise the limit under Settings > People.`);
  }
  // What was thrown away from these folders stays in the old owner's trash, and would be restored to their top level.
  await q("update files set parent_id = null where owner_id = $1 and trashed_root is not null and parent_id = any($2::text[])", [from, ids]);
  await q("update files set owner_id = $1 where id = any($2::text[])", [to.id, ids]);
  // An owner needs no grant, and one left behind would outlive a later change of owner.
  await q("delete from permissions where user_id = $1 and file_id = any($2::text[])", [to.id, ids]);
}

/**
 * Gives a file or folder to someone else. Everything of the old owner's inside a folder goes with it; what other people
 * put there stays theirs. Everyone who could open it by name still can, and links to the item itself keep working.
 */
export async function handOverItem(fileId: string, from: string, email: string, keepAccess: boolean): Promise<{ to: NewOwner; file: FileRow; items: number; moved: boolean }> {
  return db.tx(async (q) => {
    // Locked, so two of these at once cannot both think they give away the same item.
    const [locked] = await q<{ owner_id: string }>("select owner_id from files where id = $1 for update", [fileId]);
    const [file, ...above] = await ancestry(fileId, q);
    if (!locked || !file) throw notFound();
    if (locked.owner_id !== from) throw forbidden("Only the person who owns this item can give it to someone else");
    if (file.trashed_at) throw new HttpError(400, "Restore this item from the trash first");
    const to = await newOwner(q, email);
    if (to.id === from) throw new HttpError(400, "You already own this item");

    const tree = await q<{ id: string }>(
      `with recursive tree as (
         select id, owner_id, trashed_at from files where id = $1
         union all
         select f.id, f.owner_id, f.trashed_at from files f join tree t on f.parent_id = t.id
       ) select id from tree where owner_id = $2 and trashed_at is null`,
      [fileId, from],
    );
    await reassign(q, tree.map((t) => t.id), from, to);

    // Owning a folder means owning what is in it, so it cannot stay in a folder of the old owner's. In someone else's
    // folder it stays, as long as the new owner can open that folder.
    const aboveIds = above.map((f) => f.id);
    const grants = await q<{ user_id: string; role: Role }>("select user_id, role from permissions where file_id = any($1::text[])", [[fileId, ...aboveIds]]);
    const reachable = above.some((f) => f.owner_id === to.id)
      || !!(await q("select 1 from permissions where user_id = $1 and file_id = any($2::text[])", [to.id, aboveIds]))[0];
    const moved = above.length > 0 && (above.some((f) => f.owner_id === from) || !reachable);
    if (moved) {
      // Whoever had it through a folder above gets it directly instead.
      const keep = new Map<string, Role>();
      for (const g of grants) keep.set(g.user_id, maxRole(keep.get(g.user_id) ?? null, g.role)!);
      for (const f of above) keep.set(f.owner_id, "editor");
      keep.delete(to.id);
      keep.delete(from);
      await q("update files set parent_id = null where id = $1", [fileId]);
      for (const [userId, role] of keep) await grant(q, fileId, userId, role);
    }
    if (keepAccess) await grant(q, fileId, from, "editor");
    else await q("delete from permissions where file_id = $1 and user_id = $2", [fileId, from]);
    return { to, file, items: tree.length, moved };
  });
}

const grant = (q: Query, fileId: string, userId: string, role: Role) =>
  q(
    `insert into permissions (file_id, user_id, role) values ($1, $2, $3)
     on conflict (file_id, user_id) do update set role = excluded.role`,
    [fileId, userId, role],
  );

/**
 * Gives everything a deactivated person owns to someone else. What was at their top level arrives in one new folder;
 * what they kept in other people's folders stays there. Their trash stays with the account.
 */
export async function handOverAccount(fromId: string, email: string): Promise<{ from: string; to: NewOwner; items: number; folder: string | null; elsewhere: number }> {
  return db.tx(async (q) => {
    const [from] = await q<{ name: string; disabled_at: Date | null }>("select name, disabled_at from users where id = $1 for update", [fromId]);
    if (!from) throw new HttpError(404, "Not found");
    // Someone who still signs in gives their own files away; an admin does not take them.
    if (!from.disabled_at) throw new HttpError(400, `Deactivate ${from.name}'s account first`);
    const to = await newOwner(q, email);
    const items = await q<{ id: string; parent_id: string | null; parent_owner: string | null }>(
      `select f.id, f.parent_id, p.owner_id as parent_owner from files f left join files p on p.id = f.parent_id
       where f.owner_id = $1 and f.trashed_at is null`,
      [fromId],
    );
    if (items.length === 0) throw new HttpError(400, `${from.name} has no files to hand over`);
    await reassign(q, items.map((i) => i.id), fromId, to);
    const top = items.filter((i) => !i.parent_id).map((i) => i.id);
    let folder: string | null = null;
    if (top.length > 0) {
      folder = `Files from ${from.name}`.slice(0, 255);
      const folderId = id();
      await q("insert into files (id, owner_id, parent_id, name, kind) values ($1, $2, null, $3, 'folder')", [folderId, to.id, folder]);
      await q("update files set parent_id = $1 where id = any($2::text[])", [folderId, top]);
    }
    return { from: from.name, to, items: items.length, folder, elsewhere: items.filter((i) => i.parent_id && i.parent_owner !== fromId).length };
  });
}
