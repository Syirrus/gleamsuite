import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Covers, fits } from "./covers.ts";
import { cannotPlay, isPicture, kindOf, plays } from "./kinds.ts";
import { Shelf } from "./shelf.ts";
import { lengthOf, pictureIn, tagsOf, untagged, type Tags } from "./tags.ts";
import { print } from "./words.ts";

/*
 * One look through the music folder: what is new or changed is read, what is gone is forgotten. It only ever reads
 * there. It runs in a process of its own (see looker.ts), so that a broken file can stop neither the music nor the rest.
 */

export interface Found {
  songs: number;
  fresh: number;
  gone: number;
  /** Music that no browser plays. */
  others: number;
  /** Folders and files that this container may not read. */
  closed: number;
}
export interface Progress {
  step: "files" | "songs" | "covers";
  done: number;
  total: number;
}
export class NoMusic extends Error {
  readonly why: "missing" | "closed" | "empty";
  constructor(why: "missing" | "closed" | "empty") {
    super(why);
    this.why = why;
  }
}

interface File {
  path: string;
  size: number;
  mtime: number;
}
/** What storage systems keep beside the files: thumbnails, bins, snapshots. */
const SKIP = /^(?:\.|@|#(?:recycle|snapshot)$|lost\+found$|\$RECYCLE\.BIN$|System Volume Information$)/i;
const DEEP = 24;
const AT_ONCE = 4;
const SLOW_MS = 30_000;
/** A date is any number the file system took, also one that no day has and the index cannot keep. */
const LAST_DAY = 8.64e15;
/** Goes up when more is found out than before: songs that lacked something are read once more, and all are put in order again. */
const READS = "3";

async function walk(root: string, tell: (n: number) => void) {
  const files: File[] = [];
  const pictures = new Map<string, string[]>();
  let others = 0;
  let closed = 0;
  const into = async (folder: string, depth: number): Promise<void> => {
    let entries;
    try {
      entries = await readdir(path.join(root, folder), { withFileTypes: true });
    } catch (err) {
      if (!folder) throw new NoMusic((err as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "closed");
      closed++;
      return;
    }
    const folders: string[] = [];
    let last = "";
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (SKIP.test(e.name)) continue;
      // Two names that are no text read the same. Only one of them can be opened by it.
      if (e.name === last) {
        closed++;
        continue;
      }
      last = e.name;
      const at = folder ? `${folder}/${e.name}` : e.name;
      // Links are not followed: they could lead out of the folder, or round in circles.
      if (e.isDirectory()) folders.push(at);
      else if (e.isFile()) {
        const kind = kindOf(e.name);
        if (plays(kind)) {
          const s = await stat(path.join(root, at)).catch(() => null);
          if (!s) closed++;
          else if (s.size) files.push({ path: at, size: s.size, mtime: Math.max(-LAST_DAY, Math.min(LAST_DAY, Math.floor(s.mtimeMs) || 0)) });
          if (files.length % 500 === 0) tell(files.length);
        } else if (cannotPlay(kind)) others++;
        else if (isPicture(kind)) pictures.set(folder, [...(pictures.get(folder) ?? []), e.name]);
      }
    }
    if (depth < DEEP) for (const f of folders) await into(f, depth + 1);
  };
  await into("", 0);
  return { files, pictures, others, closed };
}

const soon = <T>(work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("too slow")), SLOW_MS)))]).finally(() => clearTimeout(timer));
};
/** Does the work for all of them, a few at a time. */
async function each<T>(all: T[], work: (one: T) => Promise<void>): Promise<void> {
  let at = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (at < all.length) await work(all[at++]!);
  }));
}

const FRONT = [/^(?:cover|front)$/i, /^folder$/i, /^(?:album|albumart|art|artwork)$/i, /cover|front/i];
/** The picture in a folder that is most likely the cover. */
export function coverFile(names: string[]): string | null {
  const bare = (n: string) => n.replace(/\.[^.]+$/, "");
  for (const like of FRONT) {
    const found = names.find((n) => like.test(bare(n)) && !/back|inlay|booklet|small/i.test(n));
    if (found) return found;
  }
  return names.length === 1 && !/back|booklet|artist/i.test(names[0]!) ? names[0]! : null;
}

export interface LookOptions {
  root: string;
  shelf: Shelf;
  covers: Covers;
  /** Files that stopped an earlier look: they are listed by their name alone. */
  bad?: string[];
  /** Only puts in order what is known already, because something was looked up. The files are not gone through. */
  quick?: boolean;
  tell?: (p: Progress) => void;
  /** What is being read at this moment, and null when it is done with it. */
  reading?: (path: string, on: boolean) => void;
}

export async function look(o: LookOptions): Promise<Found> {
  const { root, shelf, bad = [], tell = () => {}, reading = () => {} } = o;
  const start = Date.now();
  const known = shelf.files();
  const older = shelf.fact("reads") !== READS;
  const unsure = older ? shelf.endless() : new Set<string>();
  tell({ step: "files", done: 0, total: 0 });
  const { files, pictures, others, closed } = await walk(root, (n) => tell({ step: "files", done: n, total: 0 }));
  // A disk that is not there leaves an empty folder. What was known stays until there is music again.
  if (!files.length) throw new NoMusic(closed ? "closed" : "empty");

  /* what is gone, and what only has another place now */
  const here = new Set(files.map((f) => f.path));
  const lost = new Map([...known].filter(([p]) => !here.has(p)));
  const bySize = new Map([...lost].map(([p, f]) => [`${f.size} ${f.mtime} ${kindOf(p)}`, p]));
  const fresh: (File & { id?: string })[] = [];
  let moves = 0;
  shelf.together(() => {
    for (const f of files) {
      const was = known.get(f.path);
      if (was) {
        if (was.size !== f.size || was.mtime !== f.mtime || unsure.has(f.path)) fresh.push({ ...f, id: was.id });
        continue;
      }
      const key = `${f.size} ${f.mtime} ${kindOf(f.path)}`;
      const from = bySize.get(key);
      if (from === undefined) {
        fresh.push(f);
        continue;
      }
      // The same file elsewhere keeps its name here, so that playlists still have it.
      shelf.moved(lost.get(from)!.id, f.path);
      lost.delete(from);
      bySize.delete(key);
      moves++;
    }
    for (const f of lost.values()) shelf.drop(f.id);
  });

  /* what is new or changed */
  const first = !known.size;
  const skip = new Set(bad);
  let waiting: (File & { id: string; tags: Tags })[] = [];
  let shown = Date.now();
  const save = () => {
    shelf.together(() => {
      for (const { tags, ...f } of waiting) shelf.put({ ...f, ...tags, kind: kindOf(f.path), added: first ? Math.min(f.mtime, start) : start });
    });
    waiting = [];
  };
  const taken = new Set<string>();
  const nameFor = (p: string): string => {
    for (let n = 0; ; n++) {
      const id = print(n ? `${p}\n${n}` : p);
      if (taken.has(id) || shelf.has(id)) continue;
      taken.add(id);
      return id;
    }
  };
  let done = 0;
  await each(fresh, async (f) => {
    let tags = untagged(f.path);
    if (!skip.has(f.path)) {
      reading(f.path, true);
      tags = await soon(tagsOf(path.join(root, f.path), f.path, kindOf(f.path))).catch(() => tags);
      if (!tags.seconds) tags = { ...tags, ...(await soon(lengthOf(path.join(root, f.path), kindOf(f.path))).catch(() => ({}))) };
      reading(f.path, false);
    }
    waiting.push({ path: f.path, size: f.size, mtime: f.mtime, id: f.id ?? nameFor(f.path), tags });
    if (waiting.length >= 200) save();
    if (++done % 20 === 0 || done === fresh.length) tell({ step: "songs", done, total: fresh.length });
    // The first time takes long. What is there already can be listened to meanwhile.
    if (Date.now() - shown > 20_000) {
      save();
      shelf.arrange();
      shown = Date.now();
    }
  });
  save();
  if (older || fresh.length || lost.size || moves) shelf.arrange();
  shelf.note("reads", READS);

  await dress(o, (folder) => pictures.get(folder) ?? []);
  return { songs: files.length, fresh: fresh.length, gone: lost.size, others, closed };
}

/** What was looked up takes its place. Covers are only drawn for albums that are new by that. */
export async function order(o: LookOptions): Promise<void> {
  // Without its disk no picture could be found, and all albums would seem to have none.
  if (!(await readdir(o.root).catch(() => [])).length) throw new NoMusic("missing");
  o.shelf.arrange();
  const seen = new Map<string, string[]>();
  for (const a of o.shelf.forCovers()) {
    if (a.source !== null && !a.found && !a.source.startsWith(FOUND)) continue;
    for (const s of a.songs) {
      for (const f of [path.posix.dirname(s.path), path.posix.dirname(path.posix.dirname(s.path))]) {
        if (!seen.has(f)) seen.set(f, (await readdir(path.join(o.root, f), { withFileTypes: true }).catch(() => [])).filter((e) => e.isFile() && !SKIP.test(e.name) && isPicture(kindOf(e.name))).map((e) => e.name));
      }
    }
  }
  await dress(o, (folder) => seen.get(folder || ".") ?? null);
}
const FOUND = '["found"';

/** The covers, those of the newest albums first. `pictures`: what lies in a folder; null when nobody looked. */
async function dress({ root, shelf, covers, bad = [], tell = () => {}, reading = () => {} }: LookOptions, pictures: (folder: string) => string[] | null): Promise<void> {
  const skip = new Set(bad);
  const wanted = shelf.forCovers().flatMap((a) => {
    if (a.songs.some((s) => pictures(path.posix.dirname(s.path) === "." ? "" : path.posix.dirname(s.path)) === null)) return [];
    // That of the copy that is heard, and of another copy when that one has no picture.
    const folders = [...new Set(a.songs.map((s) => path.posix.dirname(s.path)))].map((f) => (f === "." ? "" : f)).slice(0, 8);
    const folder = folders[0] ?? "";
    const beside = folders.flatMap((f) => (f && path.posix.dirname(f) !== "." ? [f, path.posix.dirname(f)] : f ? [f] : [])).flatMap((f) => {
      // Many albums in one folder: a picture there belongs to none of them.
      const name = folders.includes(f) || /(?:cd|dis[ck])[ ._-]*\d/i.test(folder.split("/").at(-1)!) ? coverFile(pictures(f) ?? []) : null;
      return name ? [f ? `${f}/${name}` : name] : [];
    })[0];
    const inside = a.songs.find((s) => s.picture && !skip.has(s.path));
    const found = a.found && (a.found.over || (!(folder && beside) && !inside)) ? a.found : null;
    const source = JSON.stringify(found ? ["found", found.name] : [folder ? (beside ?? null) : null, inside ? [inside.path, inside.mtime] : null]);
    return source === a.source ? [] : [{ id: a.id, source, found, beside: folder ? beside : undefined, inside: inside?.path }];
  });
  let drawn = 0;
  await each(wanted, async (a) => {
    const at = a.beside ?? a.inside ?? "";
    let made: { cover: string; tint: string } | null = a.found;
    if (!made && at && !skip.has(at)) {
      reading(at, true);
      made = await soon((async () => {
        const file = a.beside ? path.join(root, a.beside) : null;
        const outer = file && (await stat(file)).size <= 40 * 1024 ** 2 ? await readFile(file).catch(() => null) : null;
        const inner = a.inside ? await pictureIn(path.join(root, a.inside)).then((p) => p && Buffer.from(p.data)).catch(() => null) : null;
        const [o, i] = [outer && fits(outer), inner && fits(inner)];
        // The larger one of the two.
        const best = o && i ? (i.width * i.height > o.width * o.height ? inner! : outer!) : o ? outer! : i ? inner! : null;
        return best ? covers.make(best) : null;
      })()).catch(() => null);
      reading(at, false);
    }
    shelf.cover(a.id, a.source, made?.cover ?? null, made?.tint ?? null);
    if (++drawn % 10 === 0 || drawn === wanted.length) tell({ step: "covers", done: drawn, total: wanted.length });
  });
  if (wanted.length) {
    shelf.note("version", String(Number(shelf.fact("version") ?? 0) + 1));
    await covers.tidy(shelf.coversInUse());
  }
}
