import { createHash } from "node:crypto";
import { MUSIC, music, musicLyrics, musicTags, type User } from "@gleamsuite/core";
import { ask, gate } from "./addons";
import { db, getSetting, setSetting } from "./db";
import { musicAsk } from "./music";
import { HttpError, notFound } from "./util";

/*
 * The words of a song. Those that came with the file count first. If they have no times or there are none, and an
 * admin wants it, LRCLIB is asked: free, run by volunteers, without an account. It hears the title, artist, album and
 * length of a song from this server when someone opens its words, and what it said is kept, so it hears it once.
 */

const ON = "music-lyrics";
const DAY = 86_400_000;
/** What was not found may be there one day. */
const AGAIN = 30 * DAY;
const MOST_KEPT = 50_000;
/** Where it is. Only tests put something else here. */
export const lrclib = { url: "https://lrclib.net/api", seconds: 15 };
const AGENT = "GleamSuite music";
const MOST = 2_000_000;

export const lyricsOn = async (): Promise<boolean> => (await getSetting<{ on: boolean }>(ON))?.on === true;
export const switchLyrics = (on: boolean): Promise<void> => setSetting(ON, { on });

/** Null: there is no such thing. Throws when it cannot be reached. */
async function get(path: string, query: Record<string, string>): Promise<unknown> {
  const res = await fetch(`${lrclib.url}${path}?${new URLSearchParams(query)}`, { headers: { "user-agent": AGENT, "lrclib-client": AGENT, accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(lrclib.seconds * 1_000) });
  if (res.status === 404 || res.status === 400) {
    await res.body?.cancel();
    return null;
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Error(`LRCLIB said ${res.status}`);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (res.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += part.byteLength) > MOST) throw new Error("LRCLIB said too much");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}

interface Said {
  title: string;
  artist: string;
  seconds: number;
  timed: string;
  plain: string;
  none: boolean;
}
const text = (v: unknown, most = 400_000): string => (typeof v === "string" ? v.slice(0, most) : "");
const saidIn = (v: unknown): Said | null => {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  return { title: text(o.trackName, 500), artist: text(o.artistName, 500), seconds: Number(o.duration) || 0, timed: text(o.syncedLyrics), plain: text(o.plainLyrics), none: o.instrumental === true };
};
/** The times only fit a recording that is as long, give or take. */
const NEAR = 3;
const fits = (s: Said, song: music.Song) => Math.abs(s.seconds - song.seconds) <= NEAR && musicTags.alike(s.title, song.title) >= 0.75 && musicTags.alike(s.artist, song.artist) >= 0.7;

async function look(song: music.Song): Promise<musicLyrics.Lyrics | null> {
  const names = { track_name: song.title, artist_name: song.artist };
  const one = saidIn(await get("/get", { ...names, album_name: song.album, duration: String(Math.round(song.seconds)) }));
  let all = one && fits(one, song) ? [one] : [];
  if (!all.some((s) => s.timed || s.none)) {
    const more = await get("/search", names);
    all = [...all, ...(Array.isArray(more) ? more.slice(0, 40) : []).flatMap((m) => saidIn(m) ?? []).filter((s) => fits(s, song))];
  }
  const read = (words: string) => (words ? musicLyrics.readLyrics(words, song.seconds) : null);
  for (const s of all) {
    const l = read(s.timed);
    if (l?.kind === "timed") return l;
  }
  if (all.some((s) => s.none)) return { kind: "none" };
  for (const s of all) {
    const l = read(s.plain) ?? read(s.timed);
    if (l) return l;
  }
  return null;
}

const running = new Map<string, Promise<musicLyrics.Lyrics | null>>();
/** What LRCLIB has for it, asked once. */
async function looked(song: music.Song): Promise<musicLyrics.Lyrics | null> {
  if (!song.title || !song.artist || !song.seconds || /^unknown artist$/i.test(song.artist)) return null;
  const key = createHash("sha256").update(JSON.stringify([song.title, song.artist, song.album, Math.round(song.seconds)])).digest("hex").slice(0, 32);
  const [kept] = await db.query<{ words: musicLyrics.Lyrics | null; at: Date | string }>("select words, at from music_lyrics where id = $1", [key]);
  if (kept && (kept.words || Date.now() - new Date(kept.at).getTime() < AGAIN)) return kept.words;
  let work = running.get(key);
  if (!work) {
    work = look(song)
      .then(async (words) => {
        await db.query("insert into music_lyrics (id, words) values ($1, $2::jsonb) on conflict (id) do update set words = excluded.words, at = now()", [key, words && JSON.stringify(words)]);
        await db.query("delete from music_lyrics where id in (select id from music_lyrics order by at desc offset $1)", [MOST_KEPT]);
        return words;
      })
      .finally(() => running.delete(key));
    running.set(key, work);
  }
  return work;
}

export async function lyricsOf(user: User, id: string, mayAsk: () => boolean): Promise<musicLyrics.SongLyrics> {
  const { place } = await gate(user, MUSIC);
  const [song] = (await musicAsk<{ songs: music.Song[] }>(user, "POST", "/songs", { ids: [id] })).songs;
  if (!song) throw notFound();
  const { status, body } = await ask(place, "GET", `/songs/${id}/words`, { seconds: 20 });
  const { words = [], later = false } = (status === 200 ? body : {}) as { words?: string[]; later?: boolean };
  const own = words.flatMap((w) => musicLyrics.readLyrics(w, song.seconds) ?? []);
  const timed = own.find((l) => l.kind === "timed");
  if (timed) return { lyrics: timed, from: "file" };
  if (later) throw new HttpError(503, "Music is still busy with this song. Try again in a moment.");
  const plain = own[0] ?? null;
  if (!(await lyricsOn())) return { lyrics: plain, from: plain ? "file" : "off" };
  if (!mayAsk()) throw new HttpError(429, "That was often. Wait a few minutes.");
  const found = await looked(song).catch(() => "away" as const);
  if (found !== "away" && found && (found.kind === "timed" || !plain)) return { lyrics: found, from: "lrclib" };
  if (plain) return { lyrics: plain, from: "file" };
  if (found === "away") throw new HttpError(502, "LRCLIB does not answer right now. Try again later.");
  return { lyrics: null, from: null };
}
