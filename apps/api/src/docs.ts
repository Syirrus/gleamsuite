import { aboutSubject, docKinds, pickDocs, subjectOf, type DocText, type DocsChoice, type DocsFound, type HeldFile, type User, type UserPrefs } from "@gleamsuite/core";
import { FILE_COLUMNS, requireAccess, type FileRow } from "./access";
import { isLocalEndpoint, resolveConfig } from "./aiConfig";
import type { Ctx } from "./auth";
import { db } from "./db";
import { HttpError } from "./util";

/*
 * The documentation that Sys:Admin goes by: one folder of a person's Drive that they chose for it, and pages kept in
 * their Re:Search topics. A choice counts for the kind of AI service it was made for. Letting a model on their own
 * network read a folder does not let a service outside read it. Saved research is left out until they switch it on: it
 * can be about anything in their life.
 */

const MOST_FILES = 400;
const MOST_DEEP = 8;
const MOST_TOPIC_PAGES = 24;
/** Of one file. */
export const DOC_CHARS = 400_000;
/** What is kept in memory of texts that were read, so that the next question needs no reading. */
const MOST_KEPT = 40_000_000;
const AT_ONCE = 4;
/** A request waits this long for files that were not read yet. They are read on, and are there for the next one. */
const PATIENCE = 12_000;

type Choice = NonNullable<UserPrefs["sysAdmin"]>;

async function chosen(userId: string, outside: boolean): Promise<{ folder: string | null; paused: boolean; topics: boolean }> {
  const [row] = await db.query<{ own: Choice | null }>("select prefs->'sysAdmin' as own from users where id = $1", [userId]);
  const { docs, topics } = row?.own ?? {};
  return { folder: docs?.id ?? null, paused: !!docs && outside && !docs.outside, topics: topics?.outside === outside && topics.on };
}
/** Whether what a person's requests go to is outside their network. */
export const isOutside = async (user: Pick<User, "prefs">, model?: string | null) => !isLocalEndpoint((await resolveConfig(user, model)).config);

const gone = (err: unknown) => {
  if (err instanceof HttpError && err.status < 500) return null;
  throw err;
};
const folderOf = async (ctx: Ctx, id: string): Promise<FileRow | null> => {
  const file = await requireAccess(ctx, id, "viewer").then((a) => a.file, gone);
  return file && file.kind === "folder" && !file.trashed_at ? file : null;
};
/** What is in a folder and in those inside it, as far as there is text to expect. The newest come first, in case there are too many. */
async function filesIn(folder: string): Promise<{ files: FileRow[]; more: boolean }> {
  const rows = await db.query<FileRow>(
    `with recursive below as (
       select id, 0 as deep from files where id = $1
       union all
       select c.id, b.deep + 1 from files c join below b on c.parent_id = b.id where c.kind = 'folder' and c.trashed_at is null and b.deep < ${MOST_DEEP}
     )
     select ${FILE_COLUMNS} from files f join below b on b.id = f.parent_id
     where f.trashed_at is null and f.kind <> 'folder' order by f.updated_at desc, f.id limit 4000`,
    [folder],
  );
  const files = rows.filter(docKinds);
  return { files: files.slice(0, MOST_FILES), more: files.length > MOST_FILES };
}
const TOPIC_PAGES = `from research_sources s join research r on r.id = s.research_id
  where r.user_id = $1 and r.trashed_at is null and r.addon is null and s.deleted_at is null and s.url is not null and s.kind in ('page', 'pdf') and s.text <> ''`;

/** What a person chose, for the screen. */
export async function docsChoice(ctx: Ctx): Promise<DocsChoice> {
  const user = ctx.user!;
  const outside = await isOutside(user);
  const [c, [kept]] = await Promise.all([chosen(user.id, outside), db.query<{ n: number }>(`select count(distinct r.id)::int as n ${TOPIC_PAGES}`, [user.id])]);
  const folder = c.folder ? await folderOf(ctx, c.folder) : null;
  const { files, more } = folder ? await filesIn(folder.id) : { files: [], more: false };
  return {
    folder: folder && { id: folder.id, name: folder.name, files: files.length, ...(more ? { more } : {}), ...(c.paused ? { paused: true } : {}) },
    ...(c.folder && !folder ? { gone: true } : {}),
    topics: c.topics, kept: kept?.n ?? 0, outside,
  };
}

/** Their choice, made by hand and never by the assistant. A folder is chosen for the kind of AI service in use now. */
export async function chooseDocs(ctx: Ctx, o: { folder?: string | null; topics?: boolean }): Promise<void> {
  const user = ctx.user!;
  if (o.folder && !(await folderOf(ctx, o.folder))) throw new HttpError(404, "This folder is not there any more. Choose another.");
  const outside = await isOutside(user);
  const more: Choice = { ...(o.folder ? { docs: { id: o.folder, outside } } : {}), ...(o.topics === undefined ? {} : { topics: { on: o.topics, outside } }) };
  await db.query(
    `update users set prefs = prefs || jsonb_build_object('sysAdmin', (coalesce(prefs->'sysAdmin', '{}'::jsonb)${o.folder === null ? " - 'docs'" : ""}) || $2::jsonb) where id = $1`,
    [user.id, JSON.stringify(more)],
  );
}

/** Whether there is anything to look in, for a request that goes to this model. */
export async function hasDocs(user: Pick<User, "id" | "prefs">, model?: string | null): Promise<boolean> {
  const c = await chosen(user.id, await isOutside(user, model));
  if (c.folder && !c.paused) return true;
  return c.topics && (await db.query(`select 1 ${TOPIC_PAGES} limit 1`, [user.id])).length > 0;
}

/* ---- reading ---- */

/** Gives the text of a file, or null when it has none. With `checked` it says why the anonymizer keeps it back, if it does. */
export interface DocReader {
  text: (row: FileRow) => Promise<string | null>;
  /** Null when the anonymizer is off. */
  checked: ((row: FileRow) => Promise<{ text: string } | { held: HeldFile["state"] }>) | null;
}

const kept = new Map<string, { text: Promise<string | null>; size: number; till: number }>();
let size = 0;
const forget = (key: string) => {
  size -= kept.get(key)?.size ?? 0;
  kept.delete(key);
};
function textOf(row: FileRow, read: DocReader["text"]): Promise<string | null> {
  const key = `${row.id} ${new Date(row.updated_at).getTime()} ${row.blob_key ?? ""}`;
  const known = kept.get(key);
  if (known && known.till > Date.now()) {
    // The one used last goes last.
    kept.delete(key);
    kept.set(key, known);
    return known.text;
  }
  forget(key);
  // A file that is open in an editor changes before its date does.
  const one = { text: read(row), size: 0, till: Date.now() + (row.blob_key ? 24 * 3_600_000 : 60_000) };
  kept.set(key, one);
  one.text.then(
    (t) => {
      if (kept.get(key) !== one) return;
      size += one.size = (t?.length ?? 0) + 200;
      for (const old of kept.keys()) {
        if (size <= MOST_KEPT) break;
        if (old !== key) forget(old);
      }
    },
    () => kept.get(key) === one && forget(key),
  );
  return one.text;
}

/** All that could be read in time, and how many are still being read. */
async function textsOf(files: FileRow[], read: DocReader["text"], signal?: AbortSignal): Promise<{ texts: Map<string, string>; waiting: number }> {
  const texts = new Map<string, string>();
  let left = files.length;
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const row = files[next++]!;
      // One that cannot be read must not keep the others from being found.
      const text = await textOf(row, read).catch(() => null);
      if (text) texts.set(row.id, text);
      left--;
    }
  };
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    Promise.all(Array.from({ length: AT_ONCE }, worker)),
    new Promise<void>((done) => {
      timer = setTimeout(done, PATIENCE);
      signal?.addEventListener("abort", () => done(), { once: true });
    }),
  ]);
  clearTimeout(timer);
  signal?.throwIfAborted();
  return { texts: new Map(texts), waiting: left };
}

/** The pages of their topics that are about the subject of the question, for choosing passages from. */
async function topicPages(userId: string, ask: string, before: string[], chat: string | null): Promise<DocText[]> {
  const subject = subjectOf(ask, before.slice(-1));
  const terms = (subject.names.length ? subject.names : subject.field).slice(0, 12);
  if (!terms.length) return [];
  const rows = await db.query<{ title: string; url: string; text: string; read_at: Date }>(
    `select title, url, left(text, ${DOC_CHARS}) as text, read_at from (
       select s.title, s.url, s.text, s.read_at, (select count(*) from unnest($2::text[]) t where position(t in lower(s.title || ' ' || s.text)) > 0) as has
       ${TOPIC_PAGES} and r.id is distinct from $3
     ) p where has > 0 order by has desc, read_at desc limit ${MOST_TOPIC_PAGES}`,
    [userId, terms, chat],
  );
  // The same page may be kept in several topics; the one read last counts.
  return rows.filter((r, i) => rows.findIndex((o) => o.url === r.url) === i && aboutSubject(r, subject)).map((r) => ({ title: r.title || r.url, url: r.url, text: r.text, readAt: new Date(r.read_at).toISOString() }));
}

/** Passages from a person's own documentation about something. Their own files come first, and topics fill what room is left. */
export async function findInDocs(ctx: Ctx, o: { ask: string; before?: string[]; chars: number; chat: string | null; read: DocReader; signal?: AbortSignal }): Promise<DocsFound> {
  const user = ctx.user!;
  const c = await chosen(user.id, await isOutside(user));
  const folder = c.folder && !c.paused ? await folderOf(ctx, c.folder) : null;
  const files = folder ? (await filesIn(folder.id)).files : [];
  const before = o.before ?? [];
  const [{ texts, waiting }, pages] = await Promise.all([textsOf(files, o.read.text, o.signal), c.topics ? topicPages(user.id, o.ask, before, o.chat) : []]);
  let own: DocText[] = files.flatMap((f) => (texts.has(f.id) ? [{ title: f.name, fileId: f.id, kind: f.kind, text: texts.get(f.id)! }] : []));
  const held: HeldFile[] = [];
  const share = Math.round(o.chars * (pages.length ? 0.7 : 1));
  let found = pickDocs(own, o.ask, { chars: share, before });
  if (o.read.checked) {
    // What fits is checked against what the person looked through. When one stays here, the next that fits is tried.
    const good = new Map<string, string>();
    for (let tries = 0; tries < 6 && found.some((f) => !good.has(f.fileId!)); tries++) {
      for (const f of found) {
        if (good.has(f.fileId!)) continue;
        const row = files.find((x) => x.id === f.fileId)!;
        const got = await o.read.checked(row);
        if ("held" in got) held.push({ id: row.id, name: row.name, state: got.held });
        else good.set(row.id, got.text);
      }
      own = own.flatMap((t) => (held.some((h) => h.id === t.fileId) ? [] : [{ ...t, text: good.get(t.fileId!) ?? t.text }]));
      found = pickDocs(own, o.ask, { chars: share, before });
    }
    found = found.filter((f) => good.has(f.fileId!));
  }
  const room = o.chars - found.reduce((n, f) => n + f.text.length, 0);
  if (pages.length && room > 600) found = [...found, ...pickDocs(pages, o.ask, { chars: room, before })];
  return { found, ...(held.length ? { held: held.slice(0, 12) } : {}), ...(waiting ? { waiting } : {}) };
}
