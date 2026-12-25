import { randomBytes } from "node:crypto";
import { extractText, type FileKind } from "@gleamsuite/core";
import { CLOSE_RELOAD, Room } from "@gleamsuite/core/sync";
import type * as Y from "yjs";
import { config } from "./config";
import { db } from "./db";
import { HttpError, id } from "./util";

const PERSIST_DEBOUNCE_MS = 1500;
/** After a failed save, how long until the next try. */
const PERSIST_RETRY_MS = 5000;
/** How often a save can be asked for ahead of its turn. */
const HURRY_MS = 300;
const AUTO_VERSION_MS = 10 * 60 * 1000;
const MAX_AUTO_VERSIONS = 40;

interface Entry {
  room: Room;
  kind: FileKind;
  epoch: number;
  dirty: boolean;
  timer: NodeJS.Timeout | null;
  /** When a save was last asked for ahead of its turn. */
  hurried: number;
  /** The save under way, if any. */
  saving: Promise<void> | null;
  lastVersionAt: number;
  lastEditor: string | null;
  /** Counts the edits, so it can be seen whether a message was one. */
  edits: number;
  /** Who edited since the last save, and when last. People without an account are "". */
  editors: Map<string, Date>;
}

const rooms = new Map<string, Entry>();
const loading = new Map<string, Promise<Entry | null>>();

/* ---------- Optional Redis fan-out between API replicas ---------- */

const instance = randomBytes(8);
const UPDATE = 1;
const AWARENESS = 2;
const RELOAD = 3;
/** An update that the assistant made for someone, whose id is in front of it. */
const FOR_SOMEONE = 4;
let pub: import("ioredis").Redis | null = null;
let sub: import("ioredis").Redis | null = null;
const channel = (fileId: string) => `gs:room:${fileId}`;

export async function initRooms(): Promise<void> {
  if (!config.redisUrl) return;
  const { Redis } = await import("ioredis");
  pub = new Redis(config.redisUrl);
  sub = new Redis(config.redisUrl);
  sub.on("messageBuffer", (ch: Buffer, message: Buffer) => {
    if (message.subarray(1, 9).equals(instance)) return;
    const fileId = ch.toString().slice("gs:room:".length);
    const entry = rooms.get(fileId);
    if (!entry) return;
    const payload = new Uint8Array(message.subarray(9));
    const type = message[0];
    try {
      if (type === UPDATE) entry.room.applyRemoteUpdate(payload);
      else if (type === AWARENESS) entry.room.applyRemoteAwareness(payload);
      else if (type === RELOAD) dropRoom(fileId, entry);
      else if (type === FOR_SOMEONE) entry.room.applyFor(theirs(Buffer.from(payload.subarray(1, 1 + payload[0]!)).toString()), payload.subarray(1 + payload[0]!), true);
    } catch (err) {
      console.error(`[rooms] ignored a bad message for ${fileId}:`, err);
    }
  });
}

function publish(fileId: string, type: number, payload: Uint8Array = new Uint8Array()) {
  if (!pub) return;
  pub.publish(channel(fileId), Buffer.concat([Buffer.from([type]), instance, payload])).catch(() => {});
}

/* ------------------------------ Rooms ------------------------------ */

async function load(fileId: string): Promise<Entry | null> {
  const rows = await db.query<{ kind: FileKind; state: Uint8Array | null; epoch: number | null; versioned_at: string | Date }>(
    `select f.kind, y.state, y.epoch,
       coalesce((select v.created_at from file_versions v where v.file_id = f.id order by v.created_at desc limit 1), f.created_at) as versioned_at
     from files f left join ydocs y on y.file_id = f.id where f.id = $1`,
    [fileId],
  );
  const row = rows[0];
  if (!row) return null;
  const entry: Entry = {
    kind: row.kind,
    epoch: row.epoch ?? 0,
    dirty: false,
    timer: null,
    hurried: 0,
    saving: null,
    // Counted from the last version, not from now: a file edited in many short sessions gets its versions too.
    lastVersionAt: new Date(row.versioned_at).getTime(),
    lastEditor: null,
    edits: 0,
    editors: new Map(),
    room: null as unknown as Room,
  };
  entry.room = new Room(fileId, row.state ? new Uint8Array(row.state) : null, {
    onLocalUpdate: (update) => publish(fileId, UPDATE, update),
    onLocalAwareness: (update) => publish(fileId, AWARENESS, update),
    onChange: () => {
      entry.dirty = true;
      entry.edits++;
      entry.timer ??= setTimeout(() => void persist(fileId, entry), PERSIST_DEBOUNCE_MS);
    },
    // With nothing left to store, what the client sent is stored already; otherwise the next save answers.
    onMark: (soon) => {
      if (!entry.dirty && !entry.saving) return entry.room.confirm(entry.room.takeMarks());
      if (!soon || Date.now() - entry.hurried < HURRY_MS) return;
      entry.hurried = Date.now();
      void persist(fileId, entry);
    },
    onEmpty: () => retire(fileId, entry),
  });
  rooms.set(fileId, entry);
  if (sub) await sub.subscribe(channel(fileId));
  return entry;
}

/** Saves a document no one has open any more and lets it go from memory. */
function retire(fileId: string, entry: Entry): void {
  void persist(fileId, entry).then(() => {
    // Saving failed: keep the document in memory and try again, instead of dropping the edits.
    if (entry.dirty) {
      entry.timer ??= setTimeout(() => {
        entry.timer = null;
        if (entry.room.size === 0) retire(fileId, entry);
      }, 15_000);
      return;
    }
    if (entry.room.size === 0 && rooms.get(fileId) === entry) {
      rooms.delete(fileId);
      sub?.unsubscribe(channel(fileId)).catch(() => {});
      entry.room.destroy();
    }
  });
}

/**
 * Changes a document on the server, as one more editor would: people who have it open see the change arrive and keep
 * their own edits. A version of the document as it was is saved first, so the change can be taken back; its id is
 * returned. `label` names that version from the document as it is; when it throws, nothing is saved or changed.
 */
export async function editDocument(fileId: string, userId: string, label: (doc: Y.Doc) => string, change: (doc: Y.Doc) => void): Promise<string> {
  const entry = await getRoom(fileId);
  if (!entry) throw new Error("The document was not found");
  let name: string;
  try {
    name = label(entry.room.doc);
  } catch (err) {
    if (entry.room.size === 0) retire(fileId, entry);
    throw err;
  }
  await persist(fileId, entry);
  const versionId = await saveVersion(fileId, Buffer.from(entry.room.encodeState()), name, userId);
  entry.room.doc.transact(() => change(entry.room.doc));
  entry.lastEditor = userId;
  entry.editors.set(userId, new Date());
  await persist(fileId, entry);
  if (entry.room.size === 0) retire(fileId, entry);
  return versionId;
}

const theirs = (userId: string) => (user: unknown) => (user as { id?: string | null } | undefined)?.id === userId;

/** A document as it is this moment, with what people are still changing in it, and which edition of it that is. */
export async function documentNow(fileId: string): Promise<{ state: Buffer; epoch: number }> {
  const live = rooms.get(fileId);
  if (live) return { state: Buffer.from(live.room.encodeState()), epoch: live.epoch };
  const [row] = await db.query<{ state: Uint8Array; epoch: number }>("select state, epoch from ydocs where file_id = $1", [fileId]);
  return row ? { state: Buffer.from(row.state), epoch: row.epoch } : { state: Buffer.alloc(0), epoch: 0 };
}

/** A change to a document that was worked out on a copy of it. */
export interface MadeEdit {
  /** The edition of the document it was made for. */
  epoch: number;
  /** The id of the version that is saved before it. */
  version: string;
  label: string;
  update: Uint8Array;
}

/** So many of the versions from before the assistant's changes are kept for one file. */
const MAX_BEFORE_VERSIONS = 40;
export const BEFORE_ASSISTANT = "Before the assistant";

/**
 * Puts a change that the assistant worked out for someone into a document, once: done again after a break, nothing is
 * changed or saved twice. A version of the document as it was is saved first. False when the document has been replaced
 * by an earlier version since, which the change was not made for.
 */
export async function mergeEdit(fileId: string, userId: string, edit: MadeEdit): Promise<boolean> {
  const entry = await getRoom(fileId);
  if (!entry) throw new HttpError(404, "The file is gone");
  try {
    if (entry.epoch !== edit.epoch) return false;
    await persist(fileId, entry);
    if (!(await db.query("select 1 from file_versions where id = $1", [edit.version])).length) {
      await saveVersion(fileId, Buffer.from(entry.room.encodeState()), edit.label, userId, edit.version);
      await db.query(
        `delete from file_versions where id in (select id from file_versions where file_id = $1 and label like '${BEFORE_ASSISTANT}%' order by created_at desc offset $2)`,
        [fileId, MAX_BEFORE_VERSIONS],
      );
    }
    // Replaced while the version was saved.
    if (rooms.get(fileId) !== entry) return false;
    const who = Buffer.from(userId);
    publish(fileId, FOR_SOMEONE, Buffer.concat([Buffer.from([who.length]), who, edit.update]));
    entry.room.applyFor(theirs(userId), edit.update);
    entry.lastEditor = userId;
    entry.editors.set(userId, new Date());
    await persist(fileId, entry);
    return true;
  } finally {
    if (entry.room.size === 0) retire(fileId, entry);
  }
}

export async function getRoom(fileId: string): Promise<Entry | null> {
  const existing = rooms.get(fileId);
  if (existing) return existing;
  let pending = loading.get(fileId);
  if (!pending) {
    pending = load(fileId).finally(() => loading.delete(fileId));
    loading.set(fileId, pending);
  }
  return pending;
}

/** Current document epoch; bumps whenever a version is restored. */
export async function currentEpoch(fileId: string): Promise<number> {
  const live = rooms.get(fileId);
  if (live) return live.epoch;
  const rows = await db.query<{ epoch: number }>("select epoch from ydocs where file_id = $1", [fileId]);
  return rows[0]?.epoch ?? 0;
}

export function noteEditor(fileId: string, userId: string | null): void {
  const entry = rooms.get(fileId);
  if (entry && userId) entry.lastEditor = userId;
}

/** Hands a message from someone's editor to the document, and notes whether they changed anything with it. */
export function receive(entry: Entry, conn: Parameters<Room["receive"]>[0], message: Uint8Array, userId: string | null): void {
  const before = entry.edits;
  entry.room.receive(conn, message);
  if (entry.edits !== before) entry.editors.set(userId ?? "", new Date());
}

/** Notes that someone changed a document in another way than typing in it, such as going back to a version. */
export async function markEdited(fileId: string, userId: string | null, at = new Date()): Promise<void> {
  await db.query("insert into file_editors (file_id, user_id, at) values ($1, $2, $3) on conflict (file_id, user_id) do update set at = greatest(file_editors.at, excluded.at)", [fileId, userId ?? "", at]);
}

/** Whether a person, and whether anyone else, changed a document since a moment, and when that was last. */
export async function editedSince(fileId: string, userId: string, since: Date): Promise<{ me: boolean; others: boolean; last: Date | null }> {
  const rows = await db.query<{ user_id: string; at: Date }>("select user_id, at from file_editors where file_id = $1 and at > $2", [fileId, since]);
  const who = [...rows.map((r): [string, Date] => [r.user_id, new Date(r.at)]), ...[...(rooms.get(fileId)?.editors ?? [])].filter(([, at]) => at > since)];
  const last = who.length ? new Date(Math.max(...who.map(([, at]) => at.getTime()))) : null;
  return { me: who.some(([id]) => id === userId), others: who.some(([id]) => id !== userId), last };
}

/** Stores a document's latest state. One save at a time, so an older state is never written over a newer one. */
async function persist(fileId: string, entry: Entry): Promise<void> {
  while (entry.saving) await entry.saving;
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  if (!entry.dirty) return;
  entry.saving = store(fileId, entry).finally(() => {
    entry.saving = null;
  });
  await entry.saving;
}

async function store(fileId: string, entry: Entry): Promise<void> {
  entry.dirty = false;
  const marks = entry.room.takeMarks();
  const state = Buffer.from(entry.room.encodeState());
  try {
    // A copy from before a restore (an older epoch, on another API replica) must not overwrite the restored document.
    const stored = await db.query(
      `insert into ydocs (file_id, state, epoch, updated_at) values ($1, $2, $3, now())
       on conflict (file_id) do update set state = excluded.state, updated_at = now() where ydocs.epoch = excluded.epoch
       returning file_id`,
      [fileId, state, entry.epoch],
    );
    if (!stored.length) return;
    entry.room.confirm(marks);
    for (const [who, at] of entry.editors) {
      await markEdited(fileId, who, at);
      if (entry.editors.get(who) === at) entry.editors.delete(who);
    }
    // Asked while this save was under way: covered by it, unless there were edits since.
    if (!entry.dirty) entry.room.confirm(entry.room.takeMarks());
    await db.query("update files set size = $2, search_text = $3, updated_at = now() where id = $1", [
      fileId,
      state.length,
      extractText(entry.kind, entry.room.doc),
    ]);
    if (Date.now() - entry.lastVersionAt > AUTO_VERSION_MS) {
      await saveVersion(fileId, state, null, entry.lastEditor);
    }
  } catch (err) {
    entry.dirty = true;
    entry.room.returnMarks(marks);
    // Try again without waiting for the next edit. With no one left in the document, `retire` does this.
    if (entry.room.size > 0 && rooms.get(fileId) === entry) entry.timer ??= setTimeout(() => void persist(fileId, entry), PERSIST_RETRY_MS);
    console.error(`[rooms] failed to persist ${fileId}:`, err);
  }
}

export async function saveVersion(fileId: string, state: Buffer, label: string | null, userId: string | null, versionId = id()): Promise<string> {
  // The next automatic version is due ten minutes after this one, whoever made it.
  const live = rooms.get(fileId);
  if (live) live.lastVersionAt = Date.now();
  await db.query("insert into file_versions (id, file_id, label, size, snapshot, created_by) values ($1, $2, $3, $4, $5, $6)", [
    versionId,
    fileId,
    label,
    state.length,
    state,
    userId,
  ]);
  // Keep named versions forever; cap the automatic ones.
  await db.query(
    `delete from file_versions where id in (
       select id from file_versions where file_id = $1 and label is null and snapshot is not null
       order by created_at desc offset $2
     )`,
    [fileId, MAX_AUTO_VERSIONS],
  );
  return versionId;
}

/** Latest state of a document, flushing pending edits first. */
export async function currentState(fileId: string): Promise<Buffer | null> {
  const live = rooms.get(fileId);
  if (live) {
    await persist(fileId, live);
    return Buffer.from(live.room.encodeState());
  }
  const rows = await db.query<{ state: Uint8Array }>("select state from ydocs where file_id = $1", [fileId]);
  return rows[0] ? Buffer.from(rows[0].state) : null;
}

function dropRoom(fileId: string, entry: Entry): void {
  if (entry.timer) clearTimeout(entry.timer);
  entry.dirty = false;
  rooms.delete(fileId);
  entry.room.closeAll(CLOSE_RELOAD, "document replaced");
  entry.room.destroy();
}

/**
 * Replaces a document with a saved snapshot. CRDT merges would bring the newer
 * edits straight back, so the epoch is bumped and every client is told to
 * discard its copy and reload.
 */
export async function replaceState(fileId: string, state: Buffer): Promise<void> {
  const live = rooms.get(fileId);
  if (live) await persist(fileId, live);
  await db.query(
    `insert into ydocs (file_id, state, epoch, updated_at) values ($1, $2, 1, now())
     on conflict (file_id) do update set state = excluded.state, epoch = ydocs.epoch + 1, updated_at = now()`,
    [fileId, state],
  );
  await db.query("update files set size = $2, updated_at = now() where id = $1", [fileId, state.length]);
  if (live) dropRoom(fileId, live);
  publish(fileId, RELOAD);
}

/** Flushes every open document; called on shutdown. */
export async function flushAll(): Promise<void> {
  await Promise.all(Array.from(rooms.entries()).map(([fileId, entry]) => persist(fileId, entry)));
}
