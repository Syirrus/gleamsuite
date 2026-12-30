import { hkdfSync, timingSafeEqual } from "node:crypto";
import { constants, existsSync, readFileSync } from "node:fs";
import { open, readFile, realpath } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { gunzipSync } from "node:zlib";
import { SIZES, type Covers, type Size } from "./covers.ts";
import type { Ears, What } from "./ears.ts";
import { fixesIn, PICTURE } from "./fixes.ts";
import type { Keeper } from "./keeper.ts";
import { KINDS } from "./kinds.ts";
import { wordsBeside } from "./lyrics.ts";
import { SORTS, type Of, type Shelf, type Sort } from "./shelf.ts";

/* The door to this container. Only GleamSuite has its key. Nothing behind it changes a file in the music folder. */

const ADDON = JSON.parse(readFileSync(new URL("../addon.json", import.meta.url), "utf8")) as { id: string; name: string; version: string };

/** What GleamSuite shows at the door. Made from the secret, which itself is never sent. */
export const doorKey = (secret: string): string => Buffer.from(hkdfSync("sha256", secret, "gleamsuite/music", "door", 32)).toString("hex");

class Trouble extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
const nothing = () => new Trouble("There is nothing here.", 404);

/** Most songs are done within this. */
const WAIT_MS = 8_000;
const MOST_BODY = 200_000;
/** Lookups for a hundred thousand songs. */
const MOST_FIXES = 40_000_000;
const MOST_PICTURE = 15_000_000;
async function bodyOf(req: IncomingMessage, most: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    if ((size += part.length) > most) throw new Trouble("This is too long.", 413);
    parts.push(part);
  }
  return Buffer.concat(parts);
}
async function jsonIn(req: IncomingMessage, most: number): Promise<unknown> {
  const body = await bodyOf(req, most);
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new Trouble("This cannot be read.", 400);
  }
}
async function idsIn(req: IncomingMessage): Promise<string[]> {
  const body = await jsonIn(req, MOST_BODY);
  try {
    const { ids } = body as { ids: unknown };
    if (Array.isArray(ids)) return ids.filter((i): i is string => typeof i === "string" && ID.test(i)).slice(0, 5_000);
  } catch {
    /* said below */
  }
  throw new Trouble("This cannot be read.", 400);
}
const ID = /^[0-9a-f]{16}$/;

/** What part of a file is asked for. Null: all of it; "none": nothing that it has. */
export function rangeOf(header: string | undefined, size: number): { from: number; to: number } | null | "none" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? { from, to } : "none";
}

export function openDoor(o: { shelf: Shelf; covers: Covers; keeper: Keeper; ears: Ears; root: string; secret: string; log?: (line: string) => void }): HttpServer {
  const { shelf, covers, keeper, ears, root, log = () => {} } = o;
  const key = Buffer.from(`Bearer ${doorKey(o.secret)}`);
  const allowed = (req: IncomingMessage) => {
    const shown = Buffer.from(req.headers.authorization ?? "");
    return shown.length === key.length && timingSafeEqual(shown, key);
  };

  async function send(req: IncomingMessage, res: ServerResponse, file: string, type: string, keep: string): Promise<void> {
    // Whatever took the place of a file since: this does not wait for it, and gives out nothing but a plain file.
    const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => null);
    if (!handle) throw nothing();
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw nothing();
      const { size, mtimeMs } = stat;
      const etag = `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
      const head = { "content-type": type, "accept-ranges": "bytes", etag, "cache-control": keep, "x-content-type-options": "nosniff" };
      if (req.headers["if-none-match"] === etag) return void res.writeHead(304, head).end();
      // Changed since the first part of it was fetched: all of it again.
      const range = req.headers["if-range"] && req.headers["if-range"] !== etag ? null : rangeOf(req.headers.range, size);
      if (range === "none") return void res.writeHead(416, { ...head, "content-range": `bytes */${size}` }).end();
      const { from, to } = range ?? { from: 0, to: size - 1 };
      res.writeHead(range ? 206 : 200, { ...head, "content-length": to - from + 1, ...(range ? { "content-range": `bytes ${from}-${to}/${size}` } : {}) });
      if (req.method === "HEAD" || !size) return void res.end();
      if (res.destroyed) return;
      // Only the handle closes the file. A stream of its bare number closes it too, and by then another file may have it.
      await pipeline(handle.createReadStream({ start: from, end: to, autoClose: false, highWaterMark: 256 * 1024 }), res).catch(() => {});
    } finally {
      await handle.close();
    }
  }

  /** Where a song lies, if it still does. */
  async function placeOf(id: string) {
    const song = shelf.fileOf(id);
    if (!song) throw nothing();
    const [base, file] = await Promise.all([realpath(root), realpath(path.join(root, song.path))]).catch(() => {
      throw new Trouble("This file is not there any more.", 404);
    });
    if (!file.startsWith(base + path.sep)) throw nothing();
    return { ...song, id, file };
  }
  /** What was found out by listening to a song. While that takes its time, how far it is. */
  async function heard(res: ServerResponse, id: string, what: What): Promise<void> {
    const song = await placeOf(id);
    const said = await ears.hear(what, song, song.file, WAIT_MS);
    if ("failed" in said) throw new Trouble("This song could not be listened to.", 422);
    if ("done" in said) return json(res, 202, said);
    const all = await readFile(said.file);
    if (!res.destroyed) res.writeHead(200, { "content-type": "application/gzip", "content-length": all.length, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }).end(all);
  }

  const json = (res: ServerResponse, status: number, body: unknown) => {
    if (res.destroyed) return;
    if (res.headersSent) return void res.destroy();
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(body));
  };

  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = URL.parse(req.url ?? "/", "http://door");
    if (!url) throw new Trouble("This cannot be read.", 400);
    if (url.pathname === "/health") return json(res, 200, { ok: true });
    if (!allowed(req)) throw new Trouble("GleamSuite and Music have different secrets. Set the same MUSIC_SECRET for both.", 401);
    const [, first = "", id = "", what = ""] = url.pathname.split("/");
    const q = url.searchParams;
    const n = (name: string, most: number, usual: number) => Math.min(most, Math.max(0, Math.floor(Number(q.get(name) ?? usual)) || 0));
    const some = { offset: n("offset", 1e7, 0), limit: n("limit", 200, 100) };
    const one = () => {
      if (!ID.test(id)) throw nothing();
      return id;
    };
    const copy = () => (ID.test(q.get("copy") ?? "") ? q.get("copy")! : undefined);
    const there = <T>(found: T | null): T => {
      if (!found) throw nothing();
      return found;
    };
    const way = `${req.method === "HEAD" ? "GET" : req.method} ${first}${id ? "/:id" : ""}${what ? `/${what}` : ""}`;
    switch (way) {
      case "GET addon":
        return json(res, 200, { ...ADDON, build: process.env.GLEAMSUITE_BUILD || null });
      case "GET state":
        return json(res, 200, { ...shelf.counts(), ...keeper.state() });
      case "POST look":
        void keeper.look();
        return json(res, 200, { ...shelf.counts(), ...keeper.state() });
      case "GET albums": {
        const sort = q.get("sort") ?? "name";
        const [artist, genre] = [q.get("artist") ?? undefined, q.get("genre") ?? undefined];
        return json(res, 200, shelf.albums({ ...some, sort: (Object.hasOwn(SORTS, sort) ? sort : "name") as Sort, ...(artist ? { artist } : {}), ...(genre ? { genre } : {}) }));
      }
      case "GET albums/:id":
        return json(res, 200, there(shelf.album(one(), copy())));
      case "GET artists":
        return json(res, 200, shelf.artists(some));
      case "GET artists/:id":
        return json(res, 200, there(shelf.artist(one())));
      case "GET genres":
        return json(res, 200, { genres: shelf.genres() });
      case "GET genres/:id":
        return json(res, 200, { genre: there(shelf.genre(one())) });
      case "GET songs":
        return json(res, 200, shelf.songs(some));
      case "GET run": {
        const of = q.get("of") ?? "";
        if (!["songs", "album", "artist", "genre"].includes(of)) throw nothing();
        return json(res, 200, { songs: shelf.run({ of: of as Of, id: q.get("id") ?? "", from: n("from", 1e7, 0), limit: n("limit", 1_000, 1_000), mix: q.get("mix") === "1", ...(copy() ? { copy: copy()! } : {}) }) });
      }
      case "GET search":
        return json(res, 200, shelf.search((q.get("q") ?? "").slice(0, 200)));
      case "POST songs":
        return json(res, 200, { songs: shelf.these(await idsIn(req)) });
      case "POST albums":
        return json(res, 200, { albums: shelf.theseAlbums(await idsIn(req)) });
      /* what was looked up: see fixes.ts */
      case "GET tags":
        return json(res, 200, { albums: shelf.gaps() });
      case "GET tags/:id":
        return json(res, 200, there(shelf.told(one())));
      case "PUT fixes": {
        const said = fixesIn(await jsonIn(req, MOST_FIXES));
        if (!said) throw new Trouble("This cannot be read.", 400);
        shelf.lend(said.songs);
        return json(res, 200, { lacks: shelf.lacks() });
      }
      case "POST order": {
        // Only now is it said to have them: if anything went wrong before, GleamSuite sends all of it again.
        const said = fixesIn(await jsonIn(req, MOST_BODY));
        if (!said) throw new Trouble("This cannot be read.", 400);
        shelf.note("fixes", said.rev);
        void keeper.look(true);
        return json(res, 200, { ok: true });
      }
      case "GET found":
        return json(res, 200, there(shelf.foundCover(q.get("name") ?? "")));
      case "PUT found": {
        const name = q.get("name") ?? "";
        if (!PICTURE.test(name)) throw nothing();
        const picture = await bodyOf(req, MOST_PICTURE);
        const drawn = async () => {
          const made = await keeper.draw(picture);
          if (!made) throw new Trouble("This is no picture that can be used.", 422);
          shelf.keepFound(name, made);
          return made;
        };
        let made = await drawn();
        // A look that was just tidying up took it for one that nobody needs.
        if (!existsSync(covers.file(made.cover, "l"))) made = await drawn();
        return json(res, 200, made);
      }
      case "GET songs/:id/file": {
        const song = await placeOf(one());
        return send(req, res, song.file, KINDS[song.kind] ?? "application/octet-stream", "private, max-age=3600");
      }
      case "GET songs/:id/light":
        return heard(res, one(), "light");
      case "GET songs/:id/notes":
        return heard(res, one(), "notes");
      case "GET songs/:id/words": {
        const song = await placeOf(one());
        const beside = await wordsBeside(song.file);
        const said = await ears.hear("words", song, song.file, WAIT_MS);
        // A file that cannot be read has none. While a long look keeps it waiting, it is asked again.
        const inside = "file" in said ? (JSON.parse(gunzipSync(await readFile(said.file)).toString("utf8")) as string[]) : [];
        return json(res, 200, { words: [...(beside ? [beside] : []), ...inside], later: "done" in said });
      }
    }
    if (req.method === "GET" && first === "covers" && Object.hasOwn(SIZES, what)) return send(req, res, covers.file(one(), what as Size), "image/jpeg", "private, max-age=31536000, immutable");
    throw nothing();
  }

  return createServer((req, res) => {
    answer(req, res).catch((err: unknown) => {
      if (err instanceof Trouble) return json(res, err.status, { error: err.message });
      log(`${req.method} ${req.url} failed: ${(err as Error).stack ?? String(err)}`);
      json(res, 500, { error: "Something went wrong inside Music." });
    });
  });
}
