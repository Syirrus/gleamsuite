import { CHANGE_DAYS, driveWord, type ChangeBatch, type ChangeBy, type ChangeNow, type DriveHow, type FileChange, type FileKind } from "@gleamsuite/core";
import type { FastifyRequest } from "fastify";
import { db } from "./db";
import { id } from "./util";

/*
 * The change log: what a person changed in their files and in Drive, or had the assistant change. Changes inside a file
 * are found in the browser, which has the file; those in Drive are written down here, where they are made. Each person
 * sees only their own log, and it is kept for a month.
 */

interface LogRow {
  id: string;
  by: ChangeBy;
  ask: string | null;
  since: Date | null;
  at: Date;
  body: { items: FileChange[]; did?: string[]; more?: number };
}

const toBatch = (r: LogRow): ChangeBatch => ({
  id: r.id,
  at: new Date(r.at).toISOString(),
  by: r.by,
  ...(r.since ? { since: new Date(r.since).toISOString() } : {}),
  ...(r.ask ? { ask: r.ask } : {}),
  ...r.body,
});

/** As many as one look at a file's log brings, newest kept. */
const MAX_BATCHES = 200;

export async function fileChanges(userId: string, fileId: string): Promise<ChangeBatch[]> {
  const rows = await db.query<LogRow>(
    "select id, by, ask, since, at, body from change_log where user_id = $1 and file_id = $2 and not drive and at > now() - make_interval(days => $3) order by at desc limit $4",
    [userId, fileId, CHANGE_DAYS, MAX_BATCHES],
  );
  return rows.reverse().map(toBatch);
}

export async function writeBatch(userId: string, fileId: string, b: { by: ChangeBy; ask?: string; since?: Date | null; at?: Date | null; items: FileChange[]; did?: string[]; more?: number }, drive = false): Promise<ChangeBatch> {
  const { by, ask, since, at, ...body } = b;
  const rows = await db.query<LogRow>(
    "insert into change_log (id, user_id, file_id, drive, by, ask, since, body, at) values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, coalesce($9, now())) returning id, by, ask, since, at, body",
    [id(), userId, fileId, drive, by, ask ?? null, since ?? null, JSON.stringify(body), at ?? null],
  );
  return toBatch(rows[0]!);
}

/** The assistant in Drive says so with its requests. Anything else was done by hand. */
const byOf = (req: FastifyRequest): ChangeBy => (req.headers["x-gs-by"] === "assistant" ? "assistant" : "hand");

interface Item {
  id: string;
  name: string;
  kind: FileKind;
}

/** Writes down what someone did with an item in Drive. A log that cannot be written never stops the change itself. */
export async function noteDrive(req: FastifyRequest, userId: string, item: Item, change: { did: FileChange["did"]; how?: DriveHow; from?: string; to?: string; was?: string; is?: string }): Promise<void> {
  const { how, ...rest } = change;
  try {
    await writeBatch(userId, item.id, { by: byOf(req), items: [{ ...rest, what: driveWord(item.kind), at: { file: item.id, under: item.name, ...(how ? { part: how } : {}) } }] }, true);
  } catch (err) {
    req.log.error(err, "change log");
  }
}

/** The name of a folder as it stands in the log. */
export async function folderName(parentId: string | null): Promise<string> {
  if (!parentId) return "My Drive";
  return (await db.query<{ name: string }>("select name from files where id = $1", [parentId]))[0]?.name ?? "a folder";
}

/** What was done close together, by the same hand, is one entry with several lines. */
const TOGETHER_MS = 90_000;

/** A person's log of Drive, with whether each change still stands. */
export async function driveChanges(userId: string): Promise<ChangeBatch[]> {
  const rows = await db.query<LogRow>(
    "select id, by, ask, since, at, body from change_log where user_id = $1 and drive and at > now() - make_interval(days => $2) order by at desc limit $3",
    [userId, CHANGE_DAYS, MAX_BATCHES],
  );
  const ids = [...new Set(rows.flatMap((r) => r.body.items.map((c) => c.at.file!)))];
  const files = new Map((await db.query<{ id: string; name: string; parent_id: string | null; trashed_at: Date | null }>("select id, name, parent_id, trashed_at from files where id = any($1::text[])", [ids])).map((f) => [f.id, f]));
  const stands = (c: FileChange): ChangeNow => {
    const f = files.get(c.at.file!);
    if (c.did === "removed") return !f || f.trashed_at ? "there" : "undone";
    if (!f) return "again";
    if (c.at.part === "text") return null;
    if (c.did === "added") return f.trashed_at ? "undone" : "there";
    const value = c.did === "moved" ? (f.parent_id ?? "") : f.name;
    return value === c.is ? "there" : value === c.was ? "undone" : "again";
  };
  const out: ChangeBatch[] = [];
  for (const r of rows.reverse()) {
    const b = toBatch(r);
    b.items = b.items.map((c) => ({ ...c, now: stands(c) }));
    const last = out.at(-1);
    if (last && last.by === b.by && Date.parse(b.at) - Date.parse(last.at) < TOGETHER_MS && last.items.length < 40) {
      last.items.push(...b.items);
      last.at = b.at;
    } else out.push(b);
  }
  return out;
}

/** Clears out what is older than a month. */
export async function sweepChanges(): Promise<void> {
  await db.query("delete from change_log where at < now() - make_interval(days => $1)", [CHANGE_DAYS]);
  await db.query("delete from change_base where at < now() - make_interval(days => $1)", [CHANGE_DAYS]);
}
