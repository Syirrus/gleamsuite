import { DatabaseSync } from "node:sqlite";
import { chosen, copiesOf, copyOf, MOST_COPIES, twins, type Copy } from "./copies.ts";
import { markOf, mend, TAGS, type Fix, type Said } from "./fixes.ts";
import { fold, letterOf, print, sortKey } from "./words.ts";

/*
 * What is known of the music, in one file of this container. It is made from the music files alone and can be thrown
 * away at any time. One process looks through the folder and writes; the one that answers GleamSuite only reads.
 */

export interface Song {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  album: string;
  albumId: string;
  cover: string | null;
  tint: string | null;
  seconds: number;
  track: number | null;
  disc: number | null;
  format: string;
  kind: string;
}
export interface Album {
  id: string;
  title: string;
  artist: string;
  artistId: string;
  year: number | null;
  genre: string | null;
  cover: string | null;
  tint: string | null;
  songs: number;
  seconds: number;
}
export interface Artist {
  id: string;
  name: string;
  albums: number;
  songs: number;
  cover: string | null;
}
export interface Genre {
  id: string;
  name: string;
  albums: number;
  cover: string | null;
  tint: string | null;
}
export interface List<T> {
  total: number;
  /** Where each letter begins. */
  letters: [string, number][];
  items: T[];
}

/** A file as it was read. */
export interface Row {
  id: string;
  path: string;
  size: number;
  mtime: number;
  added: number;
  title: string;
  artist: string;
  album_artist: string;
  album: string;
  together: number;
  disc: number | null;
  track: number | null;
  year: number | null;
  genre: string;
  seconds: number;
  format: string;
  kind: string;
  picture: number;
}
const FIELDS = ["id", "path", "size", "mtime", "added", "title", "artist", "album_artist", "album", "together", "disc", "track", "year", "genre", "seconds", "format", "kind", "picture"] as const;

const SHAPE = 1;
const TABLES = `
  create table if not exists songs (
    id text primary key, path text not null unique, size integer not null, mtime integer not null, added integer not null,
    title text not null, artist text not null, album_artist text not null, album text not null, together integer not null, disc integer, track integer,
    year integer, genre text not null, seconds real not null, format text not null, kind text not null, picture integer not null,
    album_id text not null default '', artist_id text not null default '', key text not null default '', letter text not null default '#', find text not null default ''
  );
  create index if not exists songs_album on songs(album_id, disc, track, path);
  create index if not exists songs_artist on songs(artist_id);
  create index if not exists songs_order on songs(letter = '#', key, id);
  create table if not exists albums (
    id text primary key, title text not null, key text not null, letter text not null, artist text not null, artist_id text not null, artist_key text not null,
    year integer, genre text, genre_id text, added integer not null, songs integer not null, seconds real not null, find text not null
  );
  create index if not exists albums_order on albums(letter = '#', key, id);
  create table if not exists covers (album_id text primary key, source text not null, cover text, tint text);
  create table if not exists artists (id text primary key, name text not null, key text not null, letter text not null, albums integer not null, songs integer not null, album_id text, find text not null);
  create table if not exists facts (name text primary key, value text not null);
  create table if not exists fixes (song_id text primary key, tags text not null, cover text, over integer not null);
  create table if not exists found (name text primary key, cover text not null, tint text not null);
`;

/** What came later. A library from before keeps its songs, and the next look fills these in. */
const LATER = { copy: "text not null default ''", twin: "text not null default ''", shown: "integer not null default 1", was: "text not null default ''" };

export const VARIOUS = "Various artists";
export const UNKNOWN = "Unknown artist";
/** The folder of an album: "Disc 2" inside of it counts as the album itself. */
export const albumFolder = (path: string): string => {
  const parts = path.split("/").slice(0, -1);
  if (parts.length > 1 && /^(?:cd|dis[ck]|disque|side|vol(?:ume)?)[ ._-]*(?:\d{1,2}|[a-d])\b/i.test(parts.at(-1)!)) parts.pop();
  return parts.join("/");
};
const most = (all: string[]): string => {
  const n = new Map<string, { said: string; n: number }>();
  for (const s of all) {
    const k = fold(s);
    if (!k) continue;
    const was = n.get(k);
    if (was) was.n++;
    else n.set(k, { said: s, n: 1 });
  }
  return [...n.values()].reduce((a, b) => (b.n > a.n ? b : a), { said: "", n: 0 }).said;
};
/** "Anna feat. Ben" is Anna. */
export const mainArtist = (s: string): string => s.replace(/\s*[([]?\s*\b(?:feat|ft|featuring)\b\.?\s.*$/i, "").trim() || s;

const SONG = `select s.id, s.title, s.artist, s.artist_id as artistId, a.title as album, s.album_id as albumId, c.cover, c.tint, s.seconds, s.track, s.disc, s.format, s.kind
  from songs s join albums a on a.id = s.album_id left join covers c on c.album_id = s.album_id`;
const ALBUM = `select a.id, a.title, a.artist, a.artist_id as artistId, a.year, a.genre, c.cover, c.tint, a.songs, a.seconds from albums a left join covers c on c.album_id = a.id`;
const ARTIST = `select r.id, r.name, r.albums, r.songs, c.cover from artists r left join covers c on c.album_id = r.album_id`;

const IN_ALBUM = "coalesce(s.disc, 1), s.track is null, s.track, s.path";

export const SORTS = {
  name: { by: "a.letter = '#', a.key, a.id", letter: "letter" },
  artist: { by: "a.artist_key = '', a.artist_key, a.year, a.key, a.id", letter: null },
  new: { by: "a.added desc, a.key, a.id", letter: null },
  year: { by: "a.year is null, a.year desc, a.key, a.id", letter: null },
} as const;
export type Sort = keyof typeof SORTS;
export type Of = "songs" | "album" | "artist" | "genre";

const plain = <T>(rows: unknown[]): T[] => rows.map((r) => ({ ...(r as object) })) as T[];
/** For `like`, where % and _ mean something. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

interface Told extends Said {
  id: string;
  path: string;
  seconds: number;
  shown: number;
  twin: string;
  was: string;
  album_id: string;
}
/** What the file itself says. */
const saidBy = (r: { was: string } & Said): Said => (r.was ? (JSON.parse(r.was) as Said) : (Object.fromEntries(TAGS.map((t) => [t, r[t]])) as Said));

export class Shelf {
  readonly db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma busy_timeout = 10000");
    const { user_version: was } = this.db.prepare("pragma user_version").get() as { user_version: number };
    // Everything in here can be read again from the music. A newer version with other tables starts afresh.
    if (was !== SHAPE) this.db.exec(["songs", "albums", "covers", "artists", "facts", "fixes", "found"].map((t) => `drop table if exists ${t};`).join("") + `pragma user_version = ${SHAPE};`);
    this.db.exec(TABLES);
    this.together(() => {
      const there = new Set((this.db.prepare("select name from pragma_table_info('songs')").all() as { name: string }[]).map((c) => c.name));
      for (const [name, kind] of Object.entries(LATER)) if (!there.has(name)) this.db.exec(`alter table songs add column ${name} ${kind}`);
      // From before dates were looked at: one that is no number here would stop every look.
      this.db.exec("update songs set mtime = 0 where mtime > 8640000000000000 or mtime < -8640000000000000");
    });
  }
  close(): void {
    this.db.close();
  }
  together<T>(work: () => T): T {
    this.db.exec("begin immediate");
    try {
      const done = work();
      this.db.exec("commit");
      return done;
    } catch (err) {
      this.db.exec("rollback");
      throw err;
    }
  }

  fact(name: string): string | null {
    return (this.db.prepare("select value from facts where name = ?").get(name) as { value: string } | undefined)?.value ?? null;
  }
  note(name: string, value: string): void {
    this.db.prepare("insert into facts (name, value) values (?, ?) on conflict (name) do update set value = excluded.value").run(name, value);
  }

  /* ---- for whoever looks through the folder ---- */

  files(): Map<string, { id: string; size: number; mtime: number }> {
    return new Map((this.db.prepare("select id, path, size, mtime from songs").all() as unknown as Row[]).map((r) => [r.path, { id: r.id, size: r.size, mtime: r.mtime }]));
  }
  /** Songs whose length is not known. */
  endless(): Set<string> {
    return new Set((this.db.prepare("select path from songs where seconds <= 0").all() as { path: string }[]).map((r) => r.path));
  }
  has(id: string): boolean {
    return !!this.db.prepare("select 1 from songs where id = ?").get(id);
  }
  put(row: Row): void {
    this.db.prepare(`insert into songs (${FIELDS.join(", ")}) values (${FIELDS.map((f) => `$${f}`).join(", ")}) on conflict (id) do update set ${FIELDS.filter((f) => f !== "id" && f !== "added").map((f) => `${f} = excluded.${f}`).join(", ")}, was = ''`)
      .run(Object.fromEntries(FIELDS.map((f) => [f, row[f]])));
  }
  moved(id: string, path: string): void {
    this.db.prepare("update songs set path = ? where id = ?").run(path, id);
  }
  drop(id: string): void {
    this.db.prepare("delete from songs where id = ?").run(id);
  }

  /* ---- what was looked up ---- */

  /** All of it, in place of what was there. It shows with the next `arrange`. */
  lend(fixes: Fix[]): void {
    this.together(() => {
      this.db.exec("delete from fixes");
      const put = this.db.prepare("insert or replace into fixes (song_id, tags, cover, over) values (?, ?, ?, ?)");
      for (const f of fixes) put.run(f.id, JSON.stringify(f.tags), f.cover, f.over ? 1 : 0);
    });
  }
  /** Found pictures that are asked for and not here: this container was set up anew. */
  lacks(): string[] {
    return (this.db.prepare("select distinct cover from fixes where cover is not null and cover not in (select name from found)").all() as { cover: string }[]).map((r) => r.cover);
  }
  foundCover(name: string): { cover: string; tint: string } | null {
    return plain<{ cover: string; tint: string }>(this.db.prepare("select cover, tint from found where name = ?").all(name))[0] ?? null;
  }
  keepFound(name: string, made: { cover: string; tint: string }): void {
    this.db.prepare("insert or replace into found (name, cover, tint) values (?, ?, ?)").run(name, made.cover, made.tint);
  }
  /** Puts what was looked up into the songs, and takes out what is not wanted any more. The files' own words are kept beside it. */
  private mended(rows: (Row & { was: string })[]): void {
    const fixes = new Map((this.db.prepare("select song_id, tags from fixes").all() as { song_id: string; tags: string }[]).map((f) => [f.song_id, JSON.parse(f.tags) as Fix["tags"]]));
    const set = this.db.prepare(`update songs set ${TAGS.map((t) => `${t} = ?`).join(", ")}, was = ? where id = ?`);
    this.together(() => {
      for (const r of rows) {
        if (!r.was && !fixes.has(r.id)) continue;
        const said = saidBy(r);
        const next = mend(said, fixes.get(r.id));
        const was = TAGS.some((t) => next[t] !== said[t]) ? JSON.stringify(said) : "";
        if (was === r.was && TAGS.every((t) => next[t] === r[t])) continue;
        set.run(...TAGS.map((t) => next[t]), was, r.id);
        Object.assign(r, next, { was });
      }
    });
  }

  /** Puts the songs into albums, and albums under artists. Without an album artist, the songs of one folder belong together. */
  arrange(): void {
    const rows = this.db.prepare(`select ${FIELDS.join(", ")}, was from songs order by path`).all() as unknown as (Row & { was: string })[];
    this.mended(rows);
    let groups = new Map<string, Row[]>();
    for (const r of rows) {
      const folder = albumFolder(r.path);
      const name = r.album || folder.split("/").at(-1) || "Songs";
      const key = r.album && r.album_artist ? `a\n${fold(r.album_artist)}\n${fold(name)}` : `f\n${folder}\n${fold(name)}`;
      const known = groups.get(key);
      if (known) known.push(r);
      else groups.set(key, [r]);
    }
    const copyIds = new Map<Row, string>(rows.map((r) => [r, copyOf(albumFolder(r.path), r.kind)]));
    const copy = (r: Row) => copyIds.get(r)!;
    const byWhom = (of: Row[]): string => {
      const singers = new Set(of.map((r) => fold(mainArtist(r.artist))).filter(Boolean));
      const said = most(of.map((r) => r.album_artist));
      return said ? (/^various(?: artists?)?$|^va$/i.test(said) ? VARIOUS : said) : singers.size > 1 && (of.some((r) => r.together) || singers.size > of.length / 2) ? VARIOUS : most(of.map((r) => mainArtist(r.artist))) || UNKNOWN;
    };
    const called = (of: Row[]) => most(of.map((r) => r.album)) || of[0]!.path.split("/").slice(0, -1).at(-1) || "Songs";
    /* a second copy of an album in another folder is the same album, when it has the same songs */
    const albumsBy = new Map<string, [string, Row[]][]>();
    for (const [key, of] of groups) {
      const name = `${fold(called(of))}\n${fold(byWhom(of))}`;
      const same = albumsBy.get(name) ?? [];
      const own = new Set(of);
      const known = same.slice(0, MOST_COPIES).find(([, other]) => {
        if (new Set(other.map(copy)).size >= MOST_COPIES) return false;
        const both = twins([...other, ...of], copy).filter((g) => g.some((r) => !own.has(r)) && g.some((r) => own.has(r))).length;
        return both * 2 >= Math.min(other.length, of.length);
      });
      if (known) known[1] = [...known[1], ...of];
      else {
        same.push([key, of]);
        albumsBy.set(name, same);
      }
    }
    groups = new Map([...albumsBy.values()].flat());

    const artists = new Map<string, { name: string; albums: number; songs: number; album: string | null; year: number }>();
    const artistOf = (name: string) => {
      const id = print(fold(name));
      if (!artists.has(id)) artists.set(id, { name, albums: 0, songs: 0, album: null, year: -1 });
      return id;
    };
    const albums: { id: string; title: string; artist: string; artistId: string; year: number | null; genre: string; added: number; rows: Row[] }[] = [];
    for (const [key, of] of groups) {
      const years = of.map((r) => r.year).filter((y): y is number => y !== null);
      const artist = byWhom(of);
      const id = print(key);
      const artistId = artistOf(artist);
      const year = years.length ? Math.max(...years) : null;
      const a = artists.get(artistId)!;
      a.albums++;
      if ((year ?? 0) > a.year) [a.year, a.album] = [year ?? 0, id];
      albums.push({
        id, artist, artistId, year, genre: most(of.map((r) => r.genre)), rows: of,
        title: called(of),
        added: Math.max(...of.map((r) => r.added)),
      });
    }
    this.together(() => {
      this.db.exec("delete from albums; delete from artists");
      const album = this.db.prepare("insert into albums (id, title, key, letter, artist, artist_id, artist_key, year, genre, genre_id, added, songs, seconds, find) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const song = this.db.prepare("update songs set album_id = ?, artist_id = ?, key = ?, letter = ?, find = ?, copy = ?, twin = ?, shown = ? where id = ?");
      for (const a of albums) {
        const key = sortKey(a.title);
        const same = new Map(twins(a.rows, copy).filter((g) => g.length > 1).flatMap((g) => g.map((r, n) => [r.id, { twin: g[0]!.id, shown: n ? 0 : 1 }] as const)));
        const heard = a.rows.filter((r) => same.get(r.id)?.shown !== 0);
        album.run(a.id, a.title, key, letterOf(key), a.artist, a.artistId, a.artist === VARIOUS || a.artist === UNKNOWN ? "" : sortKey(a.artist), a.year, a.genre || null, a.genre ? print(fold(a.genre)) : null, a.added, heard.length, heard.reduce((n, r) => n + r.seconds, 0), fold(`${a.title} ${a.artist}`));
        for (const r of a.rows) {
          // Someone who has albums here, or the artist of the album.
          const own = print(fold(mainArtist(r.artist)));
          const artistId = artists.has(own) ? own : a.artistId;
          const { twin, shown } = same.get(r.id) ?? { twin: "", shown: 1 };
          artists.get(artistId)!.songs += shown;
          const k = sortKey(r.title);
          song.run(a.id, artistId, k, letterOf(k), fold(`${r.title} ${r.artist}`), copy(r), twin, shown, r.id);
        }
      }
      const artist = this.db.prepare("insert into artists (id, name, key, letter, albums, songs, album_id, find) values (?, ?, ?, ?, ?, ?, ?, ?)");
      for (const [id, a] of artists) {
        const key = sortKey(a.name);
        artist.run(id, a.name, key, letterOf(key), a.albums, a.songs, a.album, fold(a.name));
      }
      this.db.exec("delete from covers where album_id not in (select id from albums)");
      this.note("version", String(Number(this.fact("version") ?? 0) + 1));
    });
  }

  /** The albums, each with where its cover was taken from. */
  forCovers(): { id: string; source: string | null; found: { name: string; cover: string; tint: string; over: number } | null; songs: { path: string; mtime: number; picture: number }[] }[] {
    const found = this.db.prepare("select n.name, n.cover, n.tint, max(f.over) as over, count(*) as n from songs s join fixes f on f.song_id = s.id join found n on n.name = f.cover where s.album_id = ? group by n.name order by over desc, n desc, n.name limit 1");
    const of = this.db.prepare("select path, mtime, picture from songs where album_id = ? order by shown desc, disc, track, path");
    return (this.db.prepare("select a.id, c.source from albums a left join covers c on c.album_id = a.id order by a.added desc").all() as unknown as { id: string; source: string | null }[]).map((a) => ({ ...a, found: plain<{ name: string; cover: string; tint: string; over: number }>(found.all(a.id))[0] ?? null, songs: plain(of.all(a.id)) }));
  }
  cover(album: string, source: string, cover: string | null, tint: string | null): void {
    this.db.prepare("insert into covers (album_id, source, cover, tint) values (?, ?, ?, ?) on conflict (album_id) do update set source = excluded.source, cover = excluded.cover, tint = excluded.tint").run(album, source, cover, tint);
  }
  coversInUse(): Set<string> {
    return new Set((this.db.prepare("select cover from covers where cover is not null union select cover from found").all() as { cover: string }[]).map((r) => r.cover));
  }

  /* ---- for looking up what is missing ---- */

  private readonly toldOf = `select s.id, s.path, s.seconds, s.shown, s.twin, s.was, s.album_id, ${TAGS.map((t) => `s.${t}`).join(", ")} from songs s`;
  /** The albums that lack something, and what. */
  gaps(): { id: string; mark: string; gaps: string[] }[] {
    const by = new Map<string, Told[]>();
    for (const r of this.db.prepare(this.toldOf).iterate() as Iterable<unknown>) {
      const t = r as Told;
      const of = by.get(t.album_id);
      if (of) of.push(t);
      else by.set(t.album_id, [t]);
    }
    return (this.db.prepare("select a.id, a.artist, a.year, a.genre, c.cover from albums a left join covers c on c.album_id = a.id order by a.added desc, a.id").all() as unknown as { id: string; artist: string; year: number | null; genre: string | null; cover: string | null }[]).flatMap((a) => {
      const of = by.get(a.id) ?? [];
      const gaps = [
        ...(a.cover ? [] : ["cover"]),
        ...(a.year ? [] : ["year"]),
        ...(a.genre ? [] : ["genre"]),
        ...(of.some((s) => s.shown && s.track === null) ? ["numbers"] : []),
        ...(a.artist === UNKNOWN || of.some((s) => !s.album) ? ["names"] : []),
      ];
      return gaps.length ? [{ id: a.id, mark: markOf(of.map((s) => ({ id: s.id, seconds: s.seconds, said: saidBy(s) }))), gaps }] : [];
    });
  }
  /** All that its files say, and what is shown. */
  told(id: string) {
    const [a] = plain<Album>(this.db.prepare(`${ALBUM} where a.id = ?`).all(id));
    if (!a) return null;
    const of = plain<Told>(this.db.prepare(`${this.toldOf} where s.album_id = ? order by ${IN_ALBUM}`).all(id));
    return {
      id, title: a.title, artist: a.artist === UNKNOWN ? null : a.artist, cover: a.cover,
      mark: markOf(of.map((s) => ({ id: s.id, seconds: s.seconds, said: saidBy(s) }))),
      folder: albumFolder(of[0]?.path ?? "").split("/").slice(-2).join("/"),
      songs: of.map((s) => ({
        id: s.id, name: s.path.split("/").at(-1)!.replace(/\.[^.]+$/, ""), seconds: s.seconds, as: s.twin || s.id,
        ...Object.fromEntries(TAGS.map((t) => [t, s[t]])),
        ...(s.was ? { raw: saidBy(s) } : {}),
      })),
    };
  }

  /* ---- for whoever asks ---- */

  counts(): { songs: number; albums: number; artists: number; version: number } {
    const n = (t: string) => (this.db.prepare(`select count(*) as n from ${t}${t === "songs" ? " where shown" : ""}`).get() as { n: number }).n;
    return { songs: n("songs"), albums: n("albums"), artists: n("artists"), version: Number(this.fact("version") ?? 0) };
  }
  private letters(table: string, where = "", ...args: string[]): [string, number][] {
    let at = 0;
    return (this.db.prepare(`select letter, count(*) as n from ${table} ${where} group by letter order by letter = '#', letter`).all(...args) as { letter: string; n: number }[]).map(({ letter, n }) => [letter, (at += n) - n]);
  }
  albums(o: { sort: Sort; artist?: string; genre?: string; offset: number; limit: number }): List<Album> {
    const [where, args] = o.artist ? ["where a.artist_id = ?", [o.artist]] : o.genre ? ["where a.genre_id = ?", [o.genre]] : ["", []];
    const { by, letter } = SORTS[o.sort];
    return {
      total: (this.db.prepare(`select count(*) as n from albums a ${where}`).get(...args) as { n: number }).n,
      letters: letter ? this.letters("albums a", where, ...args) : [],
      items: plain(this.db.prepare(`${ALBUM} ${where} order by ${by} limit ? offset ?`).all(...args, o.limit, o.offset)),
    };
  }
  artists(o: { offset: number; limit: number }): List<Artist> {
    return {
      total: this.counts().artists,
      letters: this.letters("artists"),
      items: plain(this.db.prepare(`${ARTIST} order by r.letter = '#', r.key, r.id limit ? offset ?`).all(o.limit, o.offset)),
    };
  }
  genres(): Genre[] {
    // The cover of the newest album in it.
    return plain(this.db.prepare(`select g.id, g.name, g.albums, c.cover, c.tint from (
        select genre_id as id, min(genre) as name, count(*) as albums,
          (select b.id from albums b join covers v on v.album_id = b.id and v.cover is not null where b.genre_id = a.genre_id order by b.added desc limit 1) as first
        from albums a where genre_id is not null group by genre_id
      ) g left join covers c on c.album_id = g.first order by g.albums desc, g.name limit 200`).all());
  }
  songs(o: { offset: number; limit: number }): List<Song> {
    return {
      total: this.counts().songs,
      letters: this.letters("songs", "where shown"),
      // The place in the order is found on the songs alone, and the rest is put to those few.
      items: plain(this.db.prepare(`${SONG} join (select id as i, row_number() over (order by letter = '#', key, id) as n from songs where shown order by letter = '#', key, id limit ? offset ?) p on p.i = s.id order by p.n`).all(o.limit, o.offset)),
    };
  }
  /** With a few others of its genre, not always the same ones. */
  album(id: string, copy?: string): { album: Album; songs: Song[]; more: Album[]; copies: Copy[]; copy: string | null } | null {
    const album = plain<Album>(this.db.prepare(`${ALBUM} where a.id = ?`).all(id))[0];
    if (!album) return null;
    const more = this.theseAlbums(this.db.prepare("select b.id from albums a join albums b on b.genre_id = a.genre_id and b.id <> a.id where a.id = ? order by random() limit 6").all(id).map((r) => String(r.id)));
    const copies = copiesOf(this.filesOf(id));
    const own = copies.find((c) => c.id === copy);
    const songs = this.run({ of: "album", id, from: 0, limit: 1_000, ...(own ? { copy: own.id } : {}) });
    return { album: own ? { ...album, seconds: songs.reduce((n, s) => n + s.seconds, 0) } : album, songs, more, copies, copy: own?.id ?? copies[0]?.id ?? null };
  }
  artist(id: string): { artist: Artist; albums: Album[]; songs: Song[] } | null {
    const artist = plain<Artist>(this.db.prepare(`${ARTIST} where r.id = ?`).all(id))[0];
    return artist ? { artist, albums: this.albums({ sort: "year", artist: id, offset: 0, limit: 300 }).items, songs: this.run({ of: "artist", id, from: 0, limit: 200 }) } : null;
  }
  genre(id: string): Genre | null {
    return this.genres().find((g) => g.id === id) ?? null;
  }
  private filesOf(album: string) {
    return plain<Row & { copy: string; twin: string; shown: number }>(this.db.prepare("select id, path, title, disc, track, seconds, format, kind, copy, twin, shown from songs where album_id = ? order by path").all(album));
  }
  /** Songs to be played one after another. `copy`: which one of an album that is there more than once. */
  run(o: { of: Of; id?: string; from: number; limit: number; mix?: boolean; copy?: string }): Song[] {
    if (o.of === "album" && o.copy) {
      const ids = JSON.stringify(chosen(this.filesOf(o.id ?? ""), o.copy).map((s) => s.id));
      return plain(this.db.prepare(`${SONG} where s.id in (select value from json_each(?)) order by ${o.mix ? "random()" : IN_ALBUM} limit ? offset ?`).all(ids, o.limit, o.mix ? 0 : o.from));
    }
    const [where, by, args]: [string, string, string[]] =
      o.of === "songs" ? ["where s.shown", "s.letter = '#', s.key, s.id", []]
      : o.of === "album" ? ["where s.shown and s.album_id = ?", IN_ALBUM, [o.id ?? ""]]
      : o.of === "artist" ? ["where s.shown and (s.artist_id = ? or a.artist_id = ?)", `a.year is null, a.year desc, a.key, a.id, ${IN_ALBUM}`, [o.id ?? "", o.id ?? ""]]
      : ["where s.shown and a.genre_id = ?", `a.key, a.id, ${IN_ALBUM}`, [o.id ?? ""]];
    if (o.of === "songs" && !o.mix) return this.songs({ offset: o.from, limit: o.limit }).items;
    return plain(this.db.prepare(`${SONG} ${where} order by ${o.mix ? "random()" : by} limit ? offset ?`).all(...args, o.limit, o.mix ? 0 : o.from));
  }
  /** These songs, in this order. Those that are gone are left out. */
  these(ids: string[]): Song[] {
    const found = new Map(plain<Song>(this.db.prepare(`${SONG} where s.id in (select value from json_each(?))`).all(JSON.stringify(ids))).map((s) => [s.id, s]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
  theseAlbums(ids: string[]): Album[] {
    const found = new Map(plain<Album>(this.db.prepare(`${ALBUM} where a.id in (select value from json_each(?))`).all(JSON.stringify(ids))).map((a) => [a.id, a]));
    return ids.flatMap((id) => found.get(id) ?? []);
  }
  /** Every word has to be there. What begins with them comes first. */
  search(q: string): { artists: Artist[]; albums: Album[]; songs: Song[] } {
    const words = fold(q).split(" ").filter(Boolean).slice(0, 8);
    if (!words.length) return { artists: [], albums: [], songs: [] };
    const all = (col: string) => words.map(() => `${col} like ? escape '\\'`).join(" and ");
    const args = words.map(like);
    const start = `${fold(q).replace(/[\\%_]/g, "\\$&")}%`;
    const get = <T>(what: string, t: string, limit: number) => plain<T>(this.db.prepare(`${what} where ${t === "s" ? "s.shown and " : ""}${all(`${t}.find`)} order by ${t}.find not like ? escape '\\', ${t}.key, ${t}.id limit ${limit}`).all(...args, start));
    return { artists: get<Artist>(ARTIST, "r", 12), albums: get<Album>(ALBUM, "a", 24), songs: get<Song>(SONG, "s", 60) };
  }
  /** Where a song lies in the folder. */
  fileOf(id: string): { path: string; kind: string; mtime: number; size: number; seconds: number } | null {
    return (this.db.prepare("select path, kind, mtime, size, seconds from songs where id = ?").get(id) as { path: string; kind: string; mtime: number; size: number; seconds: number } | undefined) ?? null;
  }
}
