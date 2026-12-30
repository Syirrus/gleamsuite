import { musicTags as tags } from "@gleamsuite/core";
import { version } from "../package.json";
import { HttpError } from "./util";

/*
 * What an album is, from MusicBrainz, and a picture of its front, from the Cover Art Archive. Both are free and run by
 * volunteers. They hear the names of an album and its artist, from this server, and never who listens to it or any part
 * of the music. MusicBrainz is asked once a second at most, as it wishes.
 */

/** Where they are. Only tests put something else here. */
export const services = { names: "https://musicbrainz.org/ws/2", pictures: "https://coverartarchive.org", gap: 1_100, again: 5_000 };
/** MusicBrainz wants to know which program asks, and where to find those who make it. It says nothing of who runs it. */
const AGENT = `GleamSuite/${version} ( https://github.com/Syirrus/gleamsuite )`;
const MOST_WORDS = 8 * 1024 * 1024;
const MOST_PICTURE = 15_000_000;

/** They cannot be reached now. Nothing is wrong with the album. */
export class Unreachable extends HttpError {
  constructor(name: string) {
    super(502, `${name} does not answer right now. Try again later.`);
  }
}
/** It takes only so many questions, from everything behind one address together. */
class Enough extends HttpError {
  constructor() {
    super(502, "MusicBrainz takes no more questions for the moment. Try again in a few minutes.");
  }
}

/** The pictures lie with the Internet Archive, on one of its many servers. */
function mayGo(url: URL): boolean {
  if (url.origin === new URL(services.pictures).origin) return true;
  return url.protocol === "https:" && !url.port && !url.username && (url.hostname === "archive.org" || url.hostname.endsWith(".archive.org"));
}
async function get(address: string, o: { most: number; accept: string; seconds: number; steps: number }): Promise<{ status: number; body: Buffer; later: number }> {
  let url = new URL(address);
  const signal = AbortSignal.timeout(o.seconds * 1000);
  for (let step = 0; ; step++) {
    const res = await fetch(url, { headers: { "user-agent": AGENT, accept: o.accept }, redirect: "manual", signal });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const to = URL.parse(res.headers.get("location") ?? "", url.href);
      // Some of its servers are still named with http.
      if (to?.protocol === "http:" && to.hostname.endsWith("archive.org")) to.protocol = "https:";
      if (step >= o.steps || !to || !mayGo(to)) throw new Error("sent elsewhere");
      url = to;
      continue;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of (res.body ?? []) as AsyncIterable<Uint8Array>) {
      if ((size += part.byteLength) > o.most) throw new Error("too large");
      parts.push(part);
    }
    return { status: res.status, body: Buffer.concat(parts), later: Number(res.headers.get("retry-after")) || 0 };
  }
}

/** Keeps the latest, so that looking twice asks once, also while the first answer is still on its way. */
class Kept<T> {
  private all = new Map<string, Promise<T>>();
  constructor(private readonly most: number) {}
  get(key: string, make: () => Promise<T>): Promise<T> {
    const value = this.all.get(key) ?? make();
    value.catch(() => this.all.get(key) === value && this.all.delete(key));
    this.all.delete(key);
    this.all.set(key, value);
    if (this.all.size > this.most) this.all.delete(this.all.keys().next().value!);
    return value;
  }
  clear(): void {
    this.all.clear();
  }
}
const answers = new Kept<unknown>(60);
const small = new Kept<{ type: string; body: Buffer } | "none">(60);
export const forget = (): void => (answers.clear(), small.clear());

const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** What is to be asked. Someone who waits for it goes before the library that is gone through by itself. */
const lines: Record<"person" | "library", (() => Promise<void>)[]> = { person: [], library: [] };
let going = false;
/*
 * Asked too often, it refuses all questions until there are fewer again. Each one in between keeps it that way. So then
 * nobody asks anything for a while, longer each time, and more slowly for some minutes after that.
 */
const LONGEST = 30_000;
let refusals = 0;
let refusedAt = 0;
let shutUntil = 0;
function refused(later: number): void {
  const ms = later > 0 ? later * 1000 : services.again * 2 ** refusals++;
  refusedAt = Date.now();
  shutUntil = refusedAt + Math.min(ms, later > 0 ? 2 * LONGEST : LONGEST);
}
/** Seconds until it is asked again. 0: it is not waited for. */
export const shutFor = (): number => Math.max(0, Math.ceil((shutUntil - Date.now()) / 1000));
/** One after the other, with a second between them. */
function inTurn<T>(soon: boolean, work: () => Promise<T>): Promise<T> {
  return new Promise((done, failed) => {
    lines[soon ? "person" : "library"].push(() => work().then(done, failed));
    if (!going) void go();
  });
}
async function go(): Promise<void> {
  going = true;
  while (lines.person.length || lines.library.length) {
    const shut = shutUntil - Date.now();
    if (shut > 0) {
      await rest(shut);
      continue;
    }
    await (lines.person.shift() ?? lines.library.shift())!();
    await rest(Date.now() - refusedAt < 5 * 60_000 ? services.gap * 2 : services.gap);
  }
  going = false;
}
/** Null: there is no such thing. */
const words = (path: string, soon: boolean): Promise<unknown> =>
  answers.get(path, async () => {
    for (let n = 0; ; n++) {
      const res = await inTurn(soon, () => get(`${services.names}${path}`, { most: MOST_WORDS, accept: "application/json", seconds: 20, steps: 0 }).catch(() => null));
      if (res?.status === 200) {
        refusals = 0;
        try {
          return JSON.parse(res.body.toString("utf8")) as unknown;
        } catch {
          throw new Unreachable("MusicBrainz");
        }
      }
      if (res && [400, 404].includes(res.status)) return null;
      if (res?.status === 503 || res?.status === 429) {
        refused(res.later);
        if (n >= 4) throw new Enough();
        continue;
      }
      if (n >= (soon ? 1 : 2)) throw new Unreachable("MusicBrainz");
      // Others may ask meanwhile.
      await rest(services.again * (n + 1));
    }
  });

/* ---- what they say ---- */

const list = (v: unknown): Record<string, any>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
const text = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 300) : "");
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const credit = (v: unknown): string => text(list(v).map((c) => `${typeof c.name === "string" ? c.name : ""}${typeof c.joinphrase === "string" ? c.joinphrase : ""}`).join(""));
const yearOf = (v: unknown): number | null => {
  const year = Number(/^(\d{4})/.exec(text(v))?.[1]);
  return year >= 1860 && year <= new Date().getUTCFullYear() + 1 ? year : null;
};
const SHORT = new Set(["idm", "edm", "ebm", "mpb", "uk", "us", "dj", "r&b"]);
/** They write them small: "alternative rock" is "Alternative Rock". */
const genreName = (s: string) => s.split(" ").map((w) => (SHORT.has(w) ? w.toUpperCase() : w.replace(/^\p{L}/u, (c) => c.toUpperCase()))).join(" ");
const genreOf = (...from: unknown[]): string => {
  for (const g of from) {
    const [best] = list(g).filter((x) => text(x.name)).sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
    if (best) return genreName(text(best.name));
  }
  return "";
};
/** One release as it is used here. Films and the like on it are left out. */
export function releaseIn(v: unknown): tags.Release | null {
  const r = (v ?? {}) as Record<string, any>;
  if (!ID.test(text(r.id)) || !text(r.title)) return null;
  const group = (r["release-group"] ?? {}) as Record<string, any>;
  const artist = credit(r["artist-credit"]);
  const media = list(r.media).filter((m) => !/dvd|blu-?ray|vhs|laserdisc/i.test(text(m.format)));
  return {
    id: r.id, group: ID.test(text(group.id)) ? group.id : null,
    title: text(r.title), artist, year: yearOf(group["first-release-date"]) ?? yearOf(r.date), genre: genreOf(group.genres, r.genres),
    front: r["cover-art-archive"]?.front === true, discs: media.length,
    tracks: media.flatMap((m, i) => list(m.tracks).slice(0, 300).flatMap((t, n): tags.Track[] => {
      const title = text(t.title) || text(t.recording?.title);
      const ms = Number(t.length ?? t.recording?.length) || 0;
      return title ? [{ disc: Number(m.position) || i + 1, track: Number(t.position) || n + 1, title, artist: credit(t["artist-credit"]) || artist, seconds: ms > 0 ? ms / 1000 : null }] : [];
    })).slice(0, 1_000),
  };
}
export async function releaseOf(id: string, soon = false): Promise<tags.Release | null> {
  return ID.test(id) ? releaseIn(await words(`/release/${id}?inc=recordings+artist-credits+release-groups+genres&fmt=json`, soon)) : null;
}

const quoted = (s: string) => `"${s.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim()}"`;
const loose = (s: string) => `(${s.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim().split(" ").slice(0, 12).map((w) => w.toLowerCase()).join(" ") || "x"})`;
/** The ids of releases that may be it, the likeliest first, each album in the edition that has about as many songs. */
export async function findReleases(asks: tags.Ask[], songs: number, most: number, soon = false): Promise<string[]> {
  const found = new Map<string, { id: string; same: string; worth: number }>();
  const search = async (a: tags.Ask, how: (s: string) => string) => {
    const got = await words(`/release/?query=${encodeURIComponent(`release:${how(a.title)} AND artist:${how(a.artist)}`)}&limit=25&fmt=json`, soon);
    for (const r of list((got as Record<string, unknown> | null)?.releases)) {
      const id = text(r.id);
      if (!ID.test(id)) continue;
      const tracks = Number(r["track-count"]) || list(r.media).reduce((n, m) => n + (Number(m["track-count"]) || 0), 0);
      const name = tags.alike(a.title, text(r.title));
      const by = tags.alike(a.artist, credit(r["artist-credit"]));
      if (name < 0.4 || by < 0.4) continue;
      const worth = name + by * 0.8 - Math.min(0.5, Math.abs(tracks - songs) * 0.03) + (r.status === "Official" ? 0.1 : r.status ? -0.1 : 0) + (r.date ? 0.02 : 0);
      if ((found.get(id)?.worth ?? -9) < worth) found.set(id, { id, same: `${text(r["release-group"]?.id) || id} ${tracks}`, worth });
    }
  };
  for (const a of asks) {
    await search(a, quoted);
    // By that name, with that many songs: there is no need to ask by another name.
    if ([...found.values()].some((f) => f.worth >= 1.85)) break;
  }
  if (!found.size && asks[0]) await search(asks[0], loose);
  const seen = new Set<string>();
  return [...found.values()].sort((a, b) => b.worth - a.worth).filter((f) => !seen.has(f.same) && seen.add(f.same)).slice(0, most).map((f) => f.id);
}

/* ---- pictures ---- */

const kindOf = (b: Buffer): string | null => (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "image/jpeg" : b.subarray(0, 8).equals(Buffer.from("\x89PNG\r\n\x1a\n", "latin1")) ? "image/png" : null);
/** A picture of the front. Null when there is none. */
export async function pictureOf(name: string, size: 250 | 1200, seconds = 40): Promise<{ type: string; body: Buffer } | null> {
  if (!tags.PICTURE.test(name)) return null;
  const load = async () => {
    const res = await get(`${services.pictures}/${name}/front-${size}`, { most: MOST_PICTURE, accept: "image/*", seconds, steps: 5 }).catch(() => null);
    if (!res || res.status === 429 || res.status >= 500) throw new Unreachable("The Cover Art Archive");
    const type = res.status === 200 ? kindOf(res.body) : null;
    return type ? { type, body: res.body } : ("none" as const);
  };
  const got = size === 250 ? await small.get(name, load) : await load();
  return got === "none" ? null : got;
}
/** Where its picture may lie: with this edition, or with the album. */
export const picturesOf = (r: tags.Release): string[] => [...(r.front ? [`release/${r.id}`] : []), ...(r.group ? [`release-group/${r.group}`] : [])];
