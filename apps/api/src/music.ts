import { Readable } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import { MUSIC, music, type User } from "@gleamsuite/core";
import { ask, Away, gate } from "./addons";
import { holdLine } from "./auth";
import { db, getSetting, setSetting } from "./db";
import { HttpError, id, notFound, rateLimiter } from "./util";

/*
 * Music on the server. The library is the addon's; what belongs to a person is kept here: their playlists, what plays,
 * and what they listened to. No music goes through the database, and none is ever changed. See docs/design/music.md.
 */

export async function musicAsk<T>(user: User, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const { place } = await gate(user, MUSIC);
  const { status, body: said } = await ask(place, method, path, { body, seconds: 20 });
  if (status === 404) throw notFound();
  if (status >= 400) throw new HttpError(502, "Music could not do that.");
  return said as T;
}

const TYPES = /^(?:audio\/(?:mpeg|mp4|aac|flac|ogg|wav|aiff)|image\/jpeg)$/;
/** A song or a cover, passed on as it comes, with the parts of it that the player asks for. */
export async function musicFile({ user, session }: { user: User; session: string }, path: string, req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const { place } = await gate(user, MUSIC);
  const gone = new AbortController();
  // Signed out from elsewhere, the song ends too. A lock does not end it.
  const letGo = holdLine(session, () => reply.raw.destroy(), true);
  reply.raw.once("close", () => {
    letGo();
    gone.abort();
  });
  // Only until it begins to answer: a song may take as long as it likes.
  const late = setTimeout(() => gone.abort(), 20_000);
  let res: Response;
  try {
    const wanted = Object.fromEntries(["range", "if-range", "if-none-match"].flatMap((h) => (typeof req.headers[h] === "string" ? [[h, req.headers[h] as string]] : [])));
    res = await fetch(`${place.url}${path}`, { method: req.method === "HEAD" ? "HEAD" : "GET", redirect: "error", signal: gone.signal, headers: { ...wanted, authorization: `Bearer ${place.key}`, "accept-encoding": "identity" } });
  } catch {
    throw new Away("away", MUSIC);
  } finally {
    clearTimeout(late);
  }
  if (res.status === 401) throw new Away("refused", MUSIC);
  if (![200, 206, 304, 416].includes(res.status)) {
    await res.body?.cancel();
    throw res.status === 404 ? notFound() : new HttpError(502, "Music could not do that.");
  }
  const type = res.headers.get("content-type") ?? "";
  if (!TYPES.test(type)) {
    await res.body?.cancel();
    throw new HttpError(502, "Music gave no answer that can be used.");
  }
  reply.status(res.status).header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox");
  for (const h of ["content-type", "content-length", "content-range", "accept-ranges", "etag", "cache-control"]) {
    const v = res.headers.get(h);
    if (v) reply.header(h, v);
  }
  return res.body ? reply.send(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream)) : reply.send();
}

const NOTES = "music-notes";
/** Whether songs may be listened to for their notes. Off until an admin wants it: it takes the server some work. */
export const notesOn = async (): Promise<boolean> => (await getSetting<{ on: boolean }>(NOTES))?.on === true;
export const switchNotes = (on: boolean): Promise<void> => setSetting(NOTES, { on });
export const stateOf = async (user: User, method: "GET" | "POST" = "GET"): Promise<music.MusicState> => {
  const [state, notes] = await Promise.all([musicAsk<music.MusicState>(user, method, method === "GET" ? "/state" : "/look"), notesOn()]);
  return { ...state, notes };
};
/** Listening is work for the server, and all wait in one line. So a person can ask for so many songs, however often for each. */
const allowSong = rateLimiter(150, 10 * 60_000);
const songsAsked = new Map<string, number>();
function mayHear(user: User, song: string, what: string): boolean {
  const key = `${user.id} ${what} ${song}`;
  const now = Date.now();
  if ((songsAsked.get(key) ?? 0) > now) return true;
  if (!allowSong(`${user.id} ${what}`)) return false;
  if (songsAsked.size > 5_000) for (const [k, until] of songsAsked) if (until < now || songsAsked.size > 5_000) songsAsked.delete(k);
  songsAsked.set(key, now + 10 * 60_000);
  return true;
}
/** What was found out by listening to a song, or how far that is. */
export async function musicHeard(user: User, song: string, what: "light" | "notes", reply: FastifyReply): Promise<FastifyReply> {
  const { place } = await gate(user, MUSIC);
  if (what === "notes" && !(await notesOn())) throw new HttpError(409, "Sheet music is switched off in this workspace.");
  if (!mayHear(user, song, what)) throw new HttpError(429, "Those were many songs. Wait a few minutes.");
  let res: Response;
  let all: Buffer;
  try {
    res = await fetch(`${place.url}/songs/${song}/${what}`, { redirect: "error", signal: AbortSignal.timeout(25_000), headers: { authorization: `Bearer ${place.key}` } });
    all = Buffer.from(await res.arrayBuffer());
  } catch {
    throw new Away("away", MUSIC);
  }
  if (res.status === 401) throw new Away("refused", MUSIC);
  if (res.status === 404) throw notFound();
  if (res.status === 422) throw new HttpError(422, "This song could not be listened to.");
  if (res.status === 202) return reply.status(202).header("cache-control", "no-store").send({ done: Number((JSON.parse(all.toString("utf8")) as { done?: unknown }).done) || 0 });
  if (res.status !== 200 || all.length > MOST_HEARD) throw new HttpError(502, "Music could not do that.");
  // Packed once by the addon, and opened by the browser.
  return reply.header("content-type", "application/octet-stream").header("content-encoding", "gzip").header("cache-control", "private, max-age=86400").header("x-content-type-options", "nosniff").header("content-security-policy", "default-src 'none'; sandbox").send(all);
}
const MOST_HEARD = 40_000_000;

/* ---- playlists ---- */

interface Row {
  id: string;
  name: string;
  songs: string[];
}
const songsOf = async (user: User, ids: string[]): Promise<music.Song[]> => (ids.length ? (await musicAsk<{ songs: music.Song[] }>(user, "POST", "/songs", { ids })).songs : []);

/** With the covers of their first songs. */
async function shown(user: User, rows: Row[]): Promise<music.Playlist[]> {
  // Of many lists each gives a little, so that one question is enough.
  const each = Math.max(4, Math.min(24, Math.floor(4_000 / Math.max(1, rows.length))));
  const known = new Map((await songsOf(user, [...new Set(rows.flatMap((r) => r.songs.slice(0, each)))])).map((s) => [s.id, s]));
  return rows.map((r) => {
    const songs = r.songs.slice(0, each).flatMap((s) => known.get(s) ?? []);
    return { id: r.id, name: r.name, songs: r.songs.length, covers: [...new Set(songs.flatMap((s) => s.cover ?? []))].slice(0, 4), tint: songs.find((s) => s.tint)?.tint ?? null };
  });
}
export const playlistsOf = async (user: User): Promise<music.Playlist[]> =>
  (await gate(user, MUSIC)) && shown(user, await db.query<Row>("select id, name, songs from music_playlists where user_id = $1 order by lower(name), id", [user.id]));

async function rowOf(user: User, list: string): Promise<Row> {
  const [row] = await db.query<Row>("select id, name, songs from music_playlists where user_id = $1 and id = $2", [user.id, list]);
  if (!row) throw notFound();
  return row;
}
export async function playlist(user: User, list: string): Promise<{ playlist: music.Playlist; songs: music.ListedSong[] }> {
  await gate(user, MUSIC);
  const row = await rowOf(user, list);
  const known = new Map((await songsOf(user, [...new Set(row.songs)])).map((s) => [s.id, s]));
  const [playlist] = await shown(user, [row]);
  return { playlist: playlist!, songs: row.songs.flatMap((s, at) => (known.has(s) ? { ...known.get(s)!, at } : [])) };
}
export async function newPlaylist(user: User, name: string, songs: string[]): Promise<music.Playlist> {
  await gate(user, MUSIC);
  const [{ n }] = await db.query<{ n: number }>("select count(*)::int as n from music_playlists where user_id = $1", [user.id]) as [{ n: number }];
  if (n >= music.MAX_PLAYLISTS) throw new HttpError(409, `There can be ${music.MAX_PLAYLISTS} playlists.`);
  const row = { id: id(), name, songs: await there(user, songs) };
  await db.query("insert into music_playlists (id, user_id, name, songs) values ($1, $2, $3, $4::jsonb)", [row.id, user.id, name, JSON.stringify(row.songs)]);
  return (await shown(user, [row]))[0]!;
}
/** Only songs that there are, each as often as it is asked for. */
async function there(user: User, ids: string[]): Promise<string[]> {
  const known = new Set((await songsOf(user, [...new Set(ids)])).map((s) => s.id));
  return ids.filter((s) => known.has(s));
}
export async function renamePlaylist(user: User, list: string, name: string): Promise<void> {
  const done = await db.query("update music_playlists set name = $3, updated_at = now() where user_id = $1 and id = $2 returning id", [user.id, list, name]);
  if (!done.length) throw notFound();
}
/** Puts songs at the end. Those that are in it already are left out, and it says how many were new. */
export async function addTo(user: User, list: string, songs: string[]): Promise<number> {
  const fresh = await there(user, songs);
  return db.tx(async (q) => {
    const [row] = await q<Row>("select id, name, songs from music_playlists where user_id = $1 and id = $2 for update", [user.id, list]);
    if (!row) throw notFound();
    const has = new Set(row.songs);
    const add = [...new Set(fresh)].filter((s) => !has.has(s));
    if (row.songs.length + add.length > music.MAX_PLAYLIST) throw new HttpError(409, `A playlist can have ${music.MAX_PLAYLIST.toLocaleString("en")} songs.`);
    if (add.length) await q("update music_playlists set songs = $2::jsonb, updated_at = now() where id = $1", [list, JSON.stringify([...row.songs, ...add])]);
    return add.length;
  });
}
/** Takes one out, or moves it. The song is named too: the list may have been changed on another device meanwhile. */
export async function changeAt(user: User, list: string, o: { at: number; song: string; to?: number }): Promise<void> {
  await db.tx(async (q) => {
    const [row] = await q<Row>("select id, name, songs from music_playlists where user_id = $1 and id = $2 for update", [user.id, list]);
    if (!row) throw notFound();
    if (row.songs[o.at] !== o.song) throw new HttpError(409, "This playlist was changed meanwhile. Look at it again.");
    const songs = [...row.songs];
    songs.splice(o.at, 1);
    if (o.to !== undefined) songs.splice(Math.min(o.to, songs.length), 0, o.song);
    await q("update music_playlists set songs = $2::jsonb, updated_at = now() where id = $1", [list, JSON.stringify(songs)]);
  });
}
export async function dropPlaylist(user: User, list: string): Promise<void> {
  const done = await db.query("delete from music_playlists where user_id = $1 and id = $2 returning id", [user.id, list]);
  if (!done.length) throw notFound();
  await db.query("delete from music_recent where user_id = $1 and kind = 'playlist' and ref = $2", [user.id, list]);
}

/* ---- an album that is there more than once ---- */

const copyFor = async (user: User, album: string): Promise<string | undefined> => (await db.query<{ copy: string }>("select copy from music_copies where user_id = $1 and album = $2", [user.id, album]))[0]?.copy;
const withCopy = (path: string, copy?: string) => (copy ? `${path}${path.includes("?") ? "&" : "?"}copy=${copy}` : path);
export const albumOf = async (user: User, id: string): Promise<music.OneAlbum> => musicAsk<music.OneAlbum>(user, "GET", withCopy(`/albums/${id}`, await copyFor(user, id)));
export const albumRun = async (user: User, id: string, query: string): Promise<{ songs: music.Song[] }> => musicAsk(user, "GET", withCopy(`/run?${query}`, await copyFor(user, id)));
const MOST_COPIES = 5_000;
/** The best one is what everyone has who chose none: so that one is not kept. */
export async function chooseCopy(user: User, id: string, copy: string): Promise<void> {
  const { copies } = await musicAsk<music.OneAlbum>(user, "GET", `/albums/${id}`);
  const at = copies.findIndex((c) => c.id === copy);
  if (at < 0) throw notFound();
  if (!at) return void (await db.query("delete from music_copies where user_id = $1 and album = $2", [user.id, id]));
  await db.query("insert into music_copies (user_id, album, copy) values ($1, $2, $3) on conflict (user_id, album) do update set copy = excluded.copy, at = now()", [user.id, id, copy]);
  await db.query("delete from music_copies where user_id = $1 and album not in (select album from music_copies where user_id = $1 order by at desc limit $2)", [user.id, MOST_COPIES]);
}

/* ---- what plays, and what was listened to ---- */

export async function nowOf(user: User): Promise<music.Now | null> {
  await gate(user, MUSIC);
  const [row] = await db.query<{ songs: string[]; before: string[] | null; at: number; seconds: number; repeat: music.Repeat }>("select songs, before, at, seconds, repeat from music_now where user_id = $1", [user.id]);
  if (!row) return null;
  const songs = await songsOf(user, row.songs);
  if (!songs.length) return null;
  // Some may be gone from the folder: the place is counted without them.
  const known = new Set(songs.map((s) => s.id));
  const at = row.songs.slice(0, row.at).filter((s) => known.has(s)).length;
  const same = songs[at]?.id === row.songs[row.at];
  return { songs, at: same ? at : Math.min(at, songs.length - 1), seconds: same ? row.seconds : 0, repeat: row.repeat, before: row.before };
}
/** Whether a song is in the queue of this person, or a cover belongs to one that is. */
export async function waitsToPlay(user: User, what: { song?: string; cover?: string }): Promise<boolean> {
  const [row] = await db.query<{ songs: string[] }>("select songs from music_now where user_id = $1", [user.id]);
  if (!row) return false;
  return what.song ? row.songs.includes(what.song) : (await songsOf(user, [...new Set(row.songs)])).some((s) => s.cover === what.cover);
}
export async function keepNow(user: User, o: { songs: string[]; before: string[] | null; at: number; seconds: number; repeat: music.Repeat }): Promise<void> {
  if (!o.songs.length) return void (await db.query("delete from music_now where user_id = $1", [user.id]));
  await db.query(
    `insert into music_now (user_id, songs, before, at, seconds, repeat) values ($1, $2::jsonb, $3::jsonb, $4, $5, $6)
     on conflict (user_id) do update set songs = excluded.songs, before = excluded.before, at = excluded.at, seconds = excluded.seconds, repeat = excluded.repeat, updated_at = now()`,
    [user.id, JSON.stringify(o.songs), o.before && JSON.stringify(o.before), Math.min(o.at, o.songs.length - 1), o.seconds, o.repeat]);
}
/** How far it is, and nothing else: a locked phone says this too. Another queue that began elsewhere meanwhile is left alone. */
export async function keepPlace(user: User, o: { song: string; at: number; seconds: number }): Promise<void> {
  await db.query("update music_now set at = $2, seconds = $3, updated_at = now() where user_id = $1 and songs ->> $2::int = $4", [user.id, o.at, o.seconds, o.song]);
}
const MOST_RECENT = 24;
export async function listenedTo(user: User, kind: "album" | "playlist", ref: string): Promise<void> {
  await db.query("insert into music_recent (user_id, kind, ref) values ($1, $2, $3) on conflict (user_id, kind, ref) do update set at = now()", [user.id, kind, ref]);
  await db.query("delete from music_recent where user_id = $1 and (kind, ref) not in (select kind, ref from music_recent where user_id = $1 order by at desc limit $2)", [user.id, MOST_RECENT]);
}
export async function recentOf(user: User): Promise<music.Recent[]> {
  const rows = await db.query<{ kind: "album" | "playlist"; ref: string }>("select kind, ref from music_recent where user_id = $1 order by at desc limit $2", [user.id, MOST_RECENT]);
  const ids = rows.filter((r) => r.kind === "album").map((r) => r.ref);
  const [albums, lists] = await Promise.all([
    ids.length ? musicAsk<{ albums: music.Album[] }>(user, "POST", "/albums", { ids }).then((r) => r.albums) : [],
    rows.some((r) => r.kind === "playlist") ? playlistsOf(user) : [],
  ]);
  return rows.flatMap((r): music.Recent[] => {
    if (r.kind === "album") {
      const album = albums.find((a) => a.id === r.ref);
      return album ? [{ kind: "album", album }] : [];
    }
    const playlist = lists.find((p) => p.id === r.ref);
    return playlist?.songs ? [{ kind: "playlist", playlist }] : [];
  });
}
