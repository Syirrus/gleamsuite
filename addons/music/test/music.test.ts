import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { apart, copiesOf, MOST_COPIES, twins, worth } from "../src/copies.ts";
import { Covers, fits, sizeOf, tintOf } from "../src/covers.ts";
import { doorKey, openDoor, rangeOf } from "../src/door.ts";
import { Ears } from "../src/ears.ts";
import { Keeper } from "../src/keeper.ts";
import { fixesIn, markOf, mend } from "../src/fixes.ts";
import { coverFile, look, order } from "../src/look.ts";
import { Shelf, albumFolder, mainArtist } from "../src/shelf.ts";
import { byName } from "../src/tags.ts";
import { clean, letterOf, sortKey } from "../src/words.ts";
import { changing, id3, silence, square } from "./songs.ts";

const base = mkdtempSync(path.join(tmpdir(), "gs-music-"));
const root = path.join(base, "music");
let when = Date.now() - 86_400_000;
const song = (at: string, tags: Record<string, string>, picture?: Buffer) => {
  const file = path.join(root, at);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([id3(tags, picture), silence(80)]));
  when += 1_000;
  utimesSync(file, when / 1000, when / 1000);
};
const newAt = (name: string) => {
  const covers = path.join(base, name, "covers");
  mkdirSync(covers, { recursive: true });
  return { root, index: path.join(base, name, "library.db"), covers };
};
const at = newAt("data");
const shelf = new Shelf(at.index);
const covers = new Covers({ folder: at.covers });
const ears = new Ears(path.join(base, "heard"));
const once = () => look({ root, shelf, covers });
const all = () => shelf.songs({ offset: 0, limit: 200 }).items;

beforeAll(async () => {
  song("Marisol Vane/Low Tide Radio/01 Harbour.mp3", { TIT2: "Harbour Lights", TPE1: "Marisol Vane", TPE2: "Marisol Vane", TALB: "Low Tide Radio", TRCK: "1/2", TYER: "2023", TCON: "Indie" }, square("#e0532f"));
  song("Marisol Vane/Low Tide Radio/02 Undertow.mp3", { TIT2: "Undertow", TPE1: "Marisol Vane feat. Ana", TPE2: "Marisol Vane", TALB: "Low Tide Radio", TRCK: "2/2", TYER: "2023", TCON: "Indie" });
  // Two discs in two folders, without an album artist.
  song("Hale/The Long Way/CD1/01.mp3", { TIT2: "Mile Marker", TPE1: "Hale", TALB: "The Long Way", TRCK: "1", TPOS: "1", TCON: "Folk" });
  song("Hale/The Long Way/CD2/01.mp3", { TIT2: "Porchlight", TPE1: "Hale", TALB: "The Long Way", TRCK: "1", TPOS: "2", TCON: "folk" });
  writeFileSync(path.join(root, "Hale/The Long Way/cover.jpg"), square("#24519c", 500));
  // Many artists on one album.
  for (const [n, who] of ["Björk", "Nova Pell", "Marisol Vane"].entries()) song(`Mixes/Summer/${n + 1}.mp3`, { TIT2: `Song by ${who}`, TPE1: who, TALB: "Summer", TRCK: String(n + 1) });
  // Without any tags.
  song("Lost/03 - 100% Wool.mp3", {});
  // What is no music, or not to be looked at.
  writeFileSync(path.join(root, "Lost/broken.mp3"), "this is no song at all");
  writeFileSync(path.join(root, "Lost/old.wma"), "x");
  writeFileSync(path.join(root, "notes.txt"), "x");
  mkdirSync(path.join(root, "@eaDir"));
  copyFileSync(path.join(root, "Lost/03 - 100% Wool.mp3"), path.join(root, "@eaDir/thumb.mp3"));
  writeFileSync(path.join(base, "secret.mp3"), Buffer.concat([id3({ TIT2: "Outside" }), silence(10)]));
  symlinkSync(path.join(base, "secret.mp3"), path.join(root, "Lost/link.mp3"));
  await once();
});
afterAll(() => {
  ears.close();
  shelf.close();
  rmSync(base, { recursive: true, force: true });
});

describe("the library", () => {
  it("knows songs by their tags, or by their names", () => {
    expect(all().map((s) => s.title)).toEqual(["100% Wool", "broken", "Harbour Lights", "Mile Marker", "Porchlight", "Song by Björk", "Song by Marisol Vane", "Song by Nova Pell", "Undertow"].sort((a, b) => (/^\d/.test(a) ? 1 : /^\d/.test(b) ? -1 : a.toLowerCase() < b.toLowerCase() ? -1 : 1)));
    const first = all().find((s) => s.title === "Harbour Lights")!;
    expect(first).toMatchObject({ artist: "Marisol Vane", album: "Low Tide Radio", track: 1, kind: "mp3" });
    expect(first.format).toMatch(/^MP3, 128 kbit\/s$/);
    expect(first.seconds).toBeGreaterThan(1.5);
    expect(first.cover).toMatch(/^[0-9a-f]{16}$/);
  });
  it("puts them into albums", () => {
    const { items, letters, total } = shelf.albums({ sort: "name", offset: 0, limit: 50 });
    expect(items.map((a) => [a.title, a.artist, a.songs, a.year])).toEqual([
      ["The Long Way", "Hale", 2, null],
      ["Lost", "Unknown artist", 2, null],
      ["Low Tide Radio", "Marisol Vane", 2, 2023],
      ["Summer", "Various artists", 3, null],
    ]);
    expect(total).toBe(4);
    expect(letters).toEqual([["L", 0], ["S", 3]]);
    const long = shelf.album(items[0]!.id)!;
    expect(long.songs.map((s) => [s.disc, s.title])).toEqual([[1, "Mile Marker"], [2, "Porchlight"]]);
    expect(shelf.album("0000000000000000")).toBeNull();
    // Nothing else is folk.
    expect(long.more).toEqual([]);
  });
  it("lists a singer's songs from albums by many, too", () => {
    const { items } = shelf.artists({ offset: 0, limit: 50 });
    expect(items.map((a) => [a.name, a.albums, a.songs])).toEqual([["Hale", 1, 2], ["Marisol Vane", 1, 3], ["Unknown artist", 1, 2], ["Various artists", 1, 2]]);
    const vane = shelf.artist(items[1]!.id)!;
    expect(vane.albums.map((a) => a.title)).toEqual(["Low Tide Radio"]);
    expect(vane.songs.map((s) => s.title).sort()).toEqual(["Harbour Lights", "Song by Marisol Vane", "Undertow"]);
  });
  it("counts genres written in two ways as one", () => {
    expect(shelf.genres().map((g) => [g.name.toLowerCase(), g.albums]).sort()).toEqual([["folk", 1], ["indie", 1]]);
    expect(shelf.run({ of: "genre", id: shelf.genres().find((g) => /folk/i.test(g.name))!.id, from: 0, limit: 10 })).toHaveLength(2);
  });
  it("finds without accents, by every word, and takes % as it is", () => {
    expect(shelf.search("bjork").songs.map((s) => s.title)).toEqual(["Song by Björk"]);
    expect(shelf.search("vane under").songs.map((s) => s.title)).toEqual(["Undertow"]);
    expect(shelf.search("100%").songs.map((s) => s.title)).toEqual(["100% Wool"]);
    expect(shelf.search("%").songs).toHaveLength(1);
    expect(shelf.search("marisol")).toMatchObject({ artists: [{ name: "Marisol Vane" }], albums: [{ title: "Low Tide Radio" }] });
    expect(shelf.search("  ")).toEqual({ artists: [], albums: [], songs: [] });
  });
  it("plays in order or mixed", () => {
    const { items } = shelf.songs({ offset: 2, limit: 3 });
    expect(shelf.run({ of: "songs", from: 2, limit: 3 })).toEqual(items);
    const mixed = shelf.run({ of: "songs", from: 5, limit: 100, mix: true });
    expect(new Set(mixed.map((s) => s.id)).size).toBe(9);
    const ids = [items[1]!.id, "ffffffffffffffff", items[0]!.id];
    expect(shelf.these(ids).map((s) => s.id)).toEqual([ids[0], ids[2]]);
  });
  it("takes a cover from the file, or from the folder of the album", () => {
    const [long, , low] = shelf.albums({ sort: "name", offset: 0, limit: 50 }).items;
    expect(low!.tint).toBe("#e0532f");
    expect(long!.tint).toMatch(/^#2[0-9a-f]5[0-9a-f]9[0-9a-f]$/);
    for (const size of ["s", "m", "l"] as const) expect(existsSync(covers.file(long!.cover!, size))).toBe(true);
  });
});

describe("looking again", () => {
  it("reads nothing twice, and keeps the name of a file that moved", async () => {
    expect(await once()).toMatchObject({ songs: 9, fresh: 0, gone: 0, others: 1, closed: 0 });
    const before = all().find((s) => s.title === "Undertow")!;
    renameSync(path.join(root, "Marisol Vane/Low Tide Radio/02 Undertow.mp3"), path.join(root, "Marisol Vane/Low Tide Radio/2.mp3"));
    expect(await once()).toMatchObject({ fresh: 0, gone: 0 });
    expect(shelf.fileOf(before.id)!.path).toBe("Marisol Vane/Low Tide Radio/2.mp3");
    // Another song at the old place is another song.
    song("Marisol Vane/Low Tide Radio/02 Undertow.mp3", { TIT2: "Saltbox", TPE1: "Marisol Vane", TPE2: "Marisol Vane", TALB: "Low Tide Radio", TRCK: "3" });
    expect(await once()).toMatchObject({ songs: 10, fresh: 1 });
    expect(shelf.album(before.albumId)!.songs.map((s) => s.title)).toEqual(["Harbour Lights", "Undertow", "Saltbox"]);
    expect(shelf.these([before.id])[0]!.title).toBe("Undertow");
  });
  it("sees changed tags, a new cover and what is gone", async () => {
    song("Marisol Vane/Low Tide Radio/02 Undertow.mp3", { TIT2: "Saltbox (Live)", TPE1: "Marisol Vane", TPE2: "Marisol Vane", TALB: "Low Tide Radio", TRCK: "3" });
    writeFileSync(path.join(root, "Marisol Vane/Low Tide Radio/Folder.jpg"), square("#23a05a", 800, 820));
    const old = shelf.albums({ sort: "name", offset: 2, limit: 1 }).items[0]!;
    expect(await once()).toMatchObject({ fresh: 1, gone: 0 });
    const now = shelf.album(old.id)!;
    expect(now.songs.at(-1)!.title).toBe("Saltbox (Live)");
    expect(now.album.tint).toMatch(/^#2[0-9a-f]a[0-9a-f]5[0-9a-f]$/);
    expect(existsSync(covers.file(old.cover!, "s"))).toBe(false);
    rmSync(path.join(root, "Marisol Vane/Low Tide Radio/02 Undertow.mp3"));
    expect(await once()).toMatchObject({ songs: 9, gone: 1 });
  });
  it("forgets nothing when the disk is not there", async () => {
    await expect(look({ root: path.join(base, "nowhere"), shelf, covers })).rejects.toMatchObject({ why: "missing" });
    mkdirSync(path.join(base, "empty"));
    await expect(look({ root: path.join(base, "empty"), shelf, covers })).rejects.toMatchObject({ why: "empty" });
    expect(shelf.counts().songs).toBe(9);
  });
  it("runs in a process of its own", async () => {
    const own = newAt("own");
    const mine = new Shelf(own.index);
    const keeper = new Keeper(mine, own, (l) => console.error(l));
    const work = keeper.look();
    expect(keeper.state().looking).not.toBeNull();
    await work;
    expect(keeper.state()).toMatchObject({ looking: null, trouble: null, last: { songs: 9, fresh: 9 } });
    expect(mine.counts()).toMatchObject({ songs: 9, albums: 4 });
    keeper.close();
    mine.close();
  });
});

describe("the door", () => {
  const secret = "a secret that is long enough for this";
  const keeper = new Keeper(shelf, at);
  const lines: string[] = [];
  const door = openDoor({ shelf, covers, keeper, ears, root, secret, log: (l) => void lines.push(l) });
  let url = "";
  const ask = (p: string, o: RequestInit = {}, key = doorKey(secret)) => fetch(url + p, { ...o, headers: { authorization: `Bearer ${key}`, ...o.headers } });
  beforeAll(async () => {
    await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(door.address() as AddressInfo).port}`;
  });
  afterAll(() => void door.close());

  it("opens to GleamSuite alone", async () => {
    expect((await fetch(`${url}/health`)).status).toBe(200);
    for (const p of ["/addon", "/state", "/songs", `/songs/${all()[0]!.id}/file`, "/covers/0000000000000000/s"]) expect((await ask(p, {}, "wrong")).status).toBe(401);
    expect(await (await ask("/addon")).json()).toMatchObject({ id: "music", name: "Music" });
    expect(await (await ask("/state")).json()).toMatchObject({ songs: 9, looking: null });
  });
  it("sends a song whole or in parts", async () => {
    const one = all().find((s) => s.title === "Harbour Lights")!;
    const { size } = statSync(path.join(root, shelf.fileOf(one.id)!.path));
    const p = `/songs/${one.id}/file`;
    const whole = await ask(p);
    expect([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges")]).toEqual([200, "audio/mpeg", "bytes"]);
    const bytes = Buffer.from(await whole.arrayBuffer());
    expect(bytes.length).toBe(size);
    const part = await ask(p, { headers: { range: "bytes=100-199" } });
    expect([part.status, part.headers.get("content-range")]).toEqual([206, `bytes 100-199/${size}`]);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(100, 200));
    const end = await ask(p, { headers: { range: `bytes=-50` } });
    expect(Buffer.from(await end.arrayBuffer())).toEqual(bytes.subarray(-50));
    expect((await ask(p, { headers: { range: `bytes=${size}-` } })).status).toBe(416);
    const head = await ask(p, { method: "HEAD" });
    expect([head.status, head.headers.get("content-length")]).toEqual([200, String(size)]);
    expect((await ask(p, { headers: { "if-none-match": whole.headers.get("etag")! } })).status).toBe(304);
    expect((await ask(p, { headers: { range: "bytes=0-9", "if-range": '"another"' } })).status).toBe(200);
  });
  it("mixes up no files when people skip through songs", async () => {
    // Longer than what a connection takes in at once, each with its own letter.
    const place = path.join(root, "Skipped");
    mkdirSync(place);
    const ids = Array.from({ length: 8 }, (_, n) => `cccccccccccccc0${n}`);
    for (const [n, id] of ids.entries()) {
      writeFileSync(path.join(place, `${n}.mp3`), Buffer.alloc(3_000_000, 65 + n));
      shelf.db.prepare("insert into songs (id, path, size, mtime, added, title, artist, album_artist, album, together, genre, seconds, format, kind, picture) values (?, ?, 1, 1, 1, 'x', '', '', '', 0, '', 0, '', 'mp3', 0)").run(id, `Skipped/${n}.mp3`);
    }
    const wrong: string[] = [];
    const heard = async (n: number) => {
      const got = Buffer.from(await (await ask(`/songs/${ids[n % 8]}/file`, { headers: { range: `bytes=${n * 100}-${n * 100 + 300_000}` } })).arrayBuffer());
      if (got.length !== 300_001 || got.some((b) => b !== 65 + (n % 8))) wrong.push(`${n}: ${got.length}`);
    };
    const skipped = async (n: number) => {
      const stop = new AbortController();
      const res = await ask(`/songs/${ids[n % 8]}/file`, { signal: stop.signal }).catch(() => null);
      if (n % 2) await res?.body?.getReader().read();
      stop.abort();
    };
    const open = () => readdirSync("/proc/self/fd").length;
    const before = open();
    for (let n = 0; n < 200; n += 10) await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? heard(n + i) : skipped(n + i))));
    await vi.waitFor(() => expect(open()).toBeLessThan(before + 20), 5_000);
    expect(wrong).toEqual([]);
    expect(lines.filter((l) => /EBADF/.test(l))).toEqual([]);
    for (const id of ids) shelf.drop(id);
    rmSync(place, { recursive: true });
  }, 40_000);
  it("answers an address that is none, also without the key", async () => {
    const status = await new Promise<string>((done) => {
      const s = connect(Number(new URL(url).port), "127.0.0.1", () => s.write("GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
      s.once("data", (d) => done(d.toString("latin1").split("\r\n")[0]!));
    });
    expect(status).toBe("HTTP/1.1 400 Bad Request");
  });
  it("sends nothing from outside the folder", async () => {
    const id = "aaaaaaaaaaaaaaaa";
    const [row] = [...shelf.files()].map(([p, f]) => ({ p, f }));
    for (const p of ["../secret.mp3", "Lost/link.mp3"]) {
      shelf.db.prepare("insert or replace into songs (id, path, size, mtime, added, title, artist, album_artist, album, together, genre, seconds, format, kind, picture) values (?, ?, 1, 1, 1, 'x', '', '', '', 0, '', 0, '', 'mp3', 0)").run(id, p);
      expect((await ask(`/songs/${id}/file`)).status).toBe(404);
    }
    shelf.drop(id);
    expect(row).toBeTruthy();
    for (const p of ["/songs/..%2f..%2fsecret/file", "/covers/..%2f..%2flibrary/s", "/covers/0000000000000000/__proto__", "/nothing"]) expect((await ask(p)).status).toBe(404);
    expect((await ask(`/songs/${all()[0]!.id}/file`, { method: "DELETE" })).status).toBe(404);
  });
  it("waits for nothing that is no file", async () => {
    const id = "bbbbbbbbbbbbbbbb";
    execFileSync("mkfifo", [path.join(root, "Lost/pipe.mp3")]);
    shelf.db.prepare("insert into songs (id, path, size, mtime, added, title, artist, album_artist, album, together, genre, seconds, format, kind, picture) values (?, 'Lost/pipe.mp3', 1, 1, 1, 'x', '', '', '', 0, '', 0, '', 'mp3', 0)").run(id);
    expect((await ask(`/songs/${id}/file`)).status).toBe(404);
    shelf.drop(id);
    rmSync(path.join(root, "Lost/pipe.mp3"));
  });
  it("shows other albums of the same genre", () => {
    const [folk, , low] = shelf.albums({ sort: "name", offset: 0, limit: 3 }).items;
    shelf.db.prepare("update albums set genre_id = (select genre_id from albums where id = ?) where id = ?").run(folk!.id, low!.id);
    expect(shelf.album(low!.id)!.more.map((a) => a.title)).toEqual([folk!.title]);
  });
  it("sends covers, lists and runs", async () => {
    const low = shelf.albums({ sort: "name", offset: 2, limit: 1 }).items[0]!;
    const cover = await ask(`/covers/${low.cover}/m`);
    expect([cover.status, cover.headers.get("content-type")]).toEqual([200, "image/jpeg"]);
    expect(sizeOf(Buffer.from(await cover.arrayBuffer()))).toEqual({ width: 640, height: 640 });
    expect(((await (await ask(`/albums?sort=artist&limit=2`)).json()) as { items: { artist: string }[] }).items.map((a) => a.artist)).toEqual(["Hale", "Marisol Vane"]);
    expect(((await (await ask(`/albums?sort=constructor&limit=-5&offset=x`)).json()) as { total: number }).total).toBe(4);
    expect(((await (await ask(`/run?of=album&id=${low.id}`)).json()) as { songs: unknown[] }).songs).toHaveLength(2);
    const ids = all().slice(0, 2).map((s) => s.id);
    expect(((await (await ask(`/songs`, { method: "POST", body: JSON.stringify({ ids: [...ids, 7, "../x"] }) })).json()) as { songs: unknown[] }).songs).toHaveLength(2);
    expect((await ask(`/songs`, { method: "POST", body: "{" })).status).toBe(400);
  });
});

describe("small things", () => {
  it("reads names, letters and folders", () => {
    expect(byName("a/03 - Low Tide.flac")).toEqual({ title: "Low Tide", track: 3 });
    expect(byName("a/1-07 Low_Tide.mp3")).toEqual({ title: "Low Tide", track: 7 });
    expect(byName("a/1999.mp3")).toEqual({ title: "1999", track: null });
    expect(byName("a/99 Luftballons.mp3")).toEqual({ title: "Luftballons", track: 99 });
    expect([sortKey("The Beatles"), sortKey("(What's the Story)"), sortKey("The"), sortKey("Éa")]).toEqual(["beatles", "what's the story)", "the", "ea"]);
    expect([letterOf("beatles"), letterOf("1999"), letterOf("ша")]).toEqual(["B", "#", "#"]);
    expect([albumFolder("A/B/CD 2/x.mp3"), albumFolder("A/B/x.mp3"), albumFolder("CD1/x.mp3"), albumFolder("x.mp3")]).toEqual(["A/B", "A/B", "CD1", ""]);
    expect([mainArtist("Anna feat. Ben"), mainArtist("Anna (ft. Ben)"), mainArtist("Little Feat")]).toEqual(["Anna", "Anna", "Little Feat"]);
    expect(clean("a\u0000b\u202ec\n d")).toBe("a b c d");
    expect(coverFile(["back.jpg", "Folder.jpg", "x-cover.png"])).toBe("Folder.jpg");
    expect(coverFile(["a.jpg", "b.jpg"])).toBeNull();
  });
  it("knows which part of a file is meant", () => {
    expect(rangeOf(undefined, 10)).toBeNull();
    expect(rangeOf("bytes=0-", 10)).toEqual({ from: 0, to: 9 });
    expect(rangeOf("bytes=5-100", 10)).toEqual({ from: 5, to: 9 });
    expect(rangeOf("bytes=-3", 10)).toEqual({ from: 7, to: 9 });
    expect(rangeOf("bytes=7-5", 10)).toBe("none");
    expect(rangeOf("bytes=0-1,4-5", 10)).toBeNull();
  });
  it("unpacks no picture that is none, or far too large", async () => {
    expect(fits(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/>"))).toBeNull();
    const bomb = square("#fff", 40);
    bomb.writeUInt32BE(60_000, 16);
    bomb.writeUInt32BE(60_000, 20);
    expect(fits(bomb)).toBeNull();
    // A GIF says one size and unpacks to another.
    expect(fits(Buffer.concat([Buffer.from("GIF89a\x01\0\x01\0", "latin1"), Buffer.alloc(40)]))).toBeNull();
    expect(tintOf([10, 10, 10, 255, 30, 30, 30, 255])).toBe("#141414");
  });
});

describe("how long a song is", () => {
  it("counts it where the file does not say, also for songs from before it could", async () => {
    const own = newAt("lengths");
    const place = path.join(base, "lengths-music", "Album");
    mkdirSync(place, { recursive: true });
    writeFileSync(path.join(place, "1.mp3"), Buffer.concat([id3({ TIT2: "Changes", TPE1: "Kwame" }), changing(1500)]));
    const mine = new Shelf(own.index);
    const again = () => look({ root: path.join(base, "lengths-music"), shelf: mine, covers: new Covers({ folder: own.covers }) });
    const its = () => mine.songs({ offset: 0, limit: 5 }).items[0]!;
    await again();
    expect(its()).toMatchObject({ title: "Changes", artist: "Kwame" });
    expect(its().seconds).toBeCloseTo((1500 * 1152) / 44100, 0);
    const { id } = its();
    mine.close();
    const old = new DatabaseSync(own.index);
    old.exec("update songs set seconds = 0; delete from facts where name = 'reads'");
    old.close();
    const later = new Shelf(own.index);
    const look2 = () => look({ root: path.join(base, "lengths-music"), shelf: later, covers: new Covers({ folder: own.covers }) });
    expect((await look2()).fresh).toBe(1);
    expect(later.songs({ offset: 0, limit: 5 }).items[0]).toMatchObject({ id, seconds: expect.closeTo(39.2, 0) });
    // Once only.
    expect((await look2()).fresh).toBe(0);
    later.close();
  });
});

describe("an album that is there twice", () => {
  const flac = (id: string, title: string, track: number | null, seconds: number, more = {}) => ({ id, path: `A/${id}.flac`, title, disc: null, track, seconds, format: "FLAC 16-bit, 44.1 kHz", kind: "flac", ...more });
  const mp3 = (id: string, title: string, track: number | null, seconds: number, more = {}) => ({ ...flac(id, title, track, seconds), path: `A/${id}.mp3`, format: "MP3, 320 kbit/s", kind: "mp3", ...more });
  const pairs = (songs: ReturnType<typeof flac>[]) => twins(songs, (s) => s.path.split("/")[0] + s.kind).map((g) => g.map((s) => s.id).join("=")).sort();
  it("knows which files are the same song", () => {
    expect(pairs([mp3("m1", "Don’t Look Back", 1, 230), flac("f1", "Don't Look Back", 1, 231.4), mp3("m2", "Anyway", 2, 0), flac("f2", "Anyway (feat. Ana)", 2, 159)])).toEqual(["f1=m1", "f2=m2"]);
    // Another version of it, another place on the album, another disc.
    expect(pairs([mp3("m1", "Smile", 1, 200), flac("f1", "Smile", 1, 260)])).toEqual(["f1", "m1"]);
    expect(pairs([mp3("m1", "Smile", 1, 200), flac("f1", "Smile (Remix)", 1, 200)])).toEqual(["f1", "m1"]);
    expect(pairs([mp3("m1", "Smile", 1, 200), flac("f1", "Smile", 9, 200)])).toEqual(["f1", "m1"]);
    expect(pairs([mp3("m1", "Smile", 1, 200, { disc: 2 }), flac("f1", "Smile", 1, 200)])).toEqual(["f1", "m1"]);
    // Several that are called the same stay several.
    expect(pairs([flac("f1", "Untitled", null, 100), flac("f2", "Untitled", null, 102), mp3("m1", "Untitled", null, 100), mp3("m2", "Untitled", null, 102)])).toEqual(["f1=m1", "f2=m2"]);
    expect(pairs([mp3("m1", "Intro", null, 0), flac("f1", "Intro", null, 0)])).toEqual(["f1", "m1"]);
  });
  it("knows which sounds best", () => {
    const order = ["FLAC 24-bit, 96 kHz", "ALAC 24-bit, 48 kHz", "FLAC 16-bit, 44.1 kHz", "MP3, 320 kbit/s", "AAC, 256 kbit/s", "Opus, 128 kbit/s", "MP3, 128 kbit/s", ""];
    expect([...order].reverse().sort((a, b) => worth(b) - worth(a)).map(worth)).toEqual(order.map(worth).sort((a, b) => b - a));
    expect(worth("FLAC 16-bit, 44.1 kHz")).toBeGreaterThan(worth("MP3, 320 kbit/s"));
    expect(worth("AAC, 256 kbit/s")).toBeGreaterThan(worth("MP3, 256 kbit/s"));
  });
  it("takes no minutes for thousands of songs of one name", () => {
    const begun = performance.now();
    const many = Array.from({ length: 12_000 }, (_, n) => flac(`f${n}`, "Same", null, 0, { path: `A/${n}.flac` }));
    expect(pairs(many)).toHaveLength(12_000);
    // An album that lies there two thousand times.
    const songs = Array.from({ length: 2_000 }, (_, n) => ({ ...flac(`c${n}`, "Same", 1, 100, { path: `Dir ${n}/a.flac` }), copy: `c${n}`, twin: "t" }));
    expect(copiesOf(songs)).toHaveLength(MOST_COPIES);
    expect(performance.now() - begun).toBeLessThan(5_000);
  });
  it("tells copies of the same format apart by their folders", () => {
    expect(apart(["NIN/The Slip [2008] FLAC", "NIN/The Slip (Deluxe)"])).toEqual(["[2008] FLAC", "(Deluxe)"]);
    expect(apart(["NIN/The Slip", "NIN/The Slip HQ"])).toEqual(["The Slip", "HQ"]);
    expect(apart(["New/The Slip", "Old/The Slip"])).toEqual(["New", "Old"]);
    expect(apart(["The Slip", "Old/The Slip"])).toEqual(["Copy", "Old"]);
    expect(apart(["A", "A"])).toEqual(["A (1)", "A (2)"]);
  });
  it("shows it once, with the best copy or the chosen one", async () => {
    const own = newAt("twice");
    const top = path.join(base, "twice-music");
    const put = (at: string, title: string, n: number, sound: Buffer, more: Record<string, string> = {}) => {
      mkdirSync(path.dirname(path.join(top, at)), { recursive: true });
      writeFileSync(path.join(top, at), Buffer.concat([id3({ TIT2: title, TPE1: "Télépop", TALB: "Angel", TRCK: String(n), TCON: "Pop", ...more }), sound]));
    };
    // Without an album artist, in two folders. The better one lacks a song.
    for (const [n, t] of ["Back", "Away", "Anyway"].entries()) put(`Angel/${n + 1}.mp3`, t, n + 1, silence(200));
    for (const [n, t] of ["Back", "Away"].entries()) put(`Angel [HQ]/${n + 1}.mp3`, t, n + 1, changing(200));
    writeFileSync(path.join(top, "Angel/cover.png"), square("#24519c"));
    // Called the same, by the same, with other songs: another album.
    put("Demos/1.mp3", "Something else", 1, silence(80));
    const mine = new Shelf(own.index);
    await look({ root: top, shelf: mine, covers: new Covers({ folder: own.covers }) });
    const { items } = mine.albums({ sort: "name", offset: 0, limit: 10 });
    expect(items.map((a) => [a.title, a.songs]).sort()).toEqual([["Angel", 1], ["Angel", 3]]);
    const id = items.find((a) => a.songs === 3)!.id;
    const best = mine.album(id)!;
    const [hq, plain] = best.copies;
    expect(best.copies.map((c) => c.songs)).toEqual([2, 3]);
    expect(best.copy).toBe(hq!.id);
    // The picture lies with the other copy.
    expect(best.album.cover).toMatch(/^[0-9a-f]{16}$/);
    const seen = (copy?: string) => mine.album(id, copy)!.songs.map((s) => [s.title, Number(/(\d+) kbit/.exec(s.format)![1]) > 128]);
    expect(seen()).toEqual([["Back", true], ["Away", true], ["Anyway", false]]);
    expect(seen(plain!.id)).toEqual([["Back", false], ["Away", false], ["Anyway", false]]);
    expect(seen("0000000000000000")).toEqual(seen());
    expect(mine.run({ of: "album", id, from: 0, limit: 10, mix: true, copy: plain!.id })).toHaveLength(3);
    // And once everywhere else.
    expect(mine.counts()).toMatchObject({ songs: 4, albums: 2, artists: 1 });
    expect(mine.songs({ offset: 0, limit: 10 }).items.map((s) => s.title)).toEqual(["Anyway", "Away", "Back", "Something else"]);
    expect(mine.search("back").songs).toHaveLength(1);
    expect(mine.run({ of: "artist", id: items[0]!.artistId, from: 0, limit: 10 })).toHaveLength(4);
    // A playlist that has the other file keeps it.
    const other = mine.album(id, plain!.id)!.songs[0]!;
    expect(mine.these([other.id])).toMatchObject([{ id: other.id, title: "Back" }]);
    // One copy goes: nothing to choose from any more, and all songs of the other are there.
    rmSync(path.join(top, "Angel [HQ]"), { recursive: true });
    await look({ root: top, shelf: mine, covers: new Covers({ folder: own.covers }) });
    const left = mine.albums({ sort: "name", offset: 0, limit: 10 }).items.find((a) => a.songs === 3)!;
    expect(mine.album(left.id)).toMatchObject({ copies: [], copy: null, songs: [{ title: "Back" }, { title: "Away" }, { title: "Anyway" }] });
    mine.close();
  });
  it("goes on beside a file with an impossible date, and two whose names read the same", async () => {
    const own = newAt("odd");
    const place = path.join(base, "odd-music", "Odd");
    mkdirSync(place, { recursive: true });
    const one = Buffer.concat([id3({ TIT2: "Fine", TPE1: "A", TALB: "Odd" }), silence(80)]);
    writeFileSync(path.join(place, "fine.mp3"), one);
    writeFileSync(path.join(place, "x\ufffd.mp3"), one);
    writeFileSync(Buffer.concat([Buffer.from(`${place}/x`), Buffer.from([0xff]), Buffer.from(".mp3")]), one);
    const mine = new Shelf(own.index);
    const again = () => look({ root: path.join(base, "odd-music"), shelf: mine, covers: new Covers({ folder: own.covers }) });
    expect(await again()).toMatchObject({ songs: 2, closed: 1 });
    mine.db.exec("update songs set mtime = 9100000000000000 where path like '%fine%'");
    mine.close();
    const later = new Shelf(own.index);
    expect(await look({ root: path.join(base, "odd-music"), shelf: later, covers: new Covers({ folder: own.covers }) })).toMatchObject({ songs: 2, fresh: 1 });
    later.close();
  });
  it("opens a library from before", async () => {
    const own = newAt("older");
    const old = new DatabaseSync(own.index);
    old.exec("create table songs (id text primary key, path text not null unique, size integer not null, mtime integer not null, added integer not null, title text not null, artist text not null, album_artist text not null, album text not null, together integer not null, disc integer, track integer, year integer, genre text not null, seconds real not null, format text not null, kind text not null, picture integer not null, album_id text not null default '', artist_id text not null default '', key text not null default '', letter text not null default '#', find text not null default ''); insert into songs values ('0123456789abcdef', 'A/1.mp3', 1, 1, 7, 'Kept', 'A', 'A', 'A', 0, null, 1, null, '', 9, 'MP3', 'mp3', 0, '', '', 'kept', 'K', 'kept'); pragma user_version = 1");
    old.close();
    const [mine, reader] = [new Shelf(own.index), new Shelf(own.index)];
    expect(reader.counts().songs).toBe(1);
    mine.close();
    reader.close();
  });
});

describe("tags and covers that were looked up", () => {
  const PIC = "release/11111111-2222-3333-4444-555555555555";
  it("takes in only what makes sense", () => {
    const id = "0123456789abcdef";
    expect(fixesIn({ rev: "1", songs: [{ id, tags: { title: ["a", " b\u0000\n c "], year: [null, 2008], track: [null, "7"], genre: ["", ""], path: ["a", "../b"] }, cover: "../../x", over: 1 }] })).toEqual({ rev: "1", songs: [{ id, tags: { title: ["a", "b c"], year: [null, 2008] }, cover: null, over: false }] });
    expect(fixesIn({ rev: "1", songs: [{ id: "x" }] })).toBeNull();
    expect(fixesIn({ rev: "a b", songs: [] })).toBeNull();
    expect(fixesIn(null)).toBeNull();
    const said = { title: "a", artist: "", album: "", album_artist: "", disc: null, track: null, year: 1999, genre: "" };
    // The file says something else by now: that counts.
    expect(mend(said, { title: ["a", "b"], year: [null, 2008] })).toEqual({ ...said, title: "b" });
    expect(markOf([{ id: "1", seconds: 2.1, said }, { id: "2", seconds: 3, said }])).toBe(markOf([{ id: "2", seconds: 3, said }, { id: "1", seconds: 2.2, said }]));
  });
  it("draws the same picture for several albums at once", async () => {
    const same = square("#7a3fb0", 700);
    const o = new Covers({ folder: newAt("same").covers });
    const made = await Promise.all(Array.from({ length: 12 }, () => o.make(same)));
    expect(new Set(made.map((m) => m.cover)).size).toBe(1);
    expect(existsSync(o.file(made[0]!.cover, "l"))).toBe(true);
  });
  it("shows them in place of the files' own, and gives them back", async () => {
    const own = newAt("mended");
    const top = path.join(base, "mended-music");
    const put = (at: string, tags: Record<string, string>, picture?: Buffer) => {
      mkdirSync(path.dirname(path.join(top, at)), { recursive: true });
      writeFileSync(path.join(top, at), Buffer.concat([id3(tags, picture), silence(200)]));
    };
    put("Hale - Long Way/01 Mile.mp3", {});
    put("Hale - Long Way/02 Porch.mp3", {});
    put("Whole/1.mp3", { TIT2: "Whole", TPE1: "Kwame", TPE2: "Kwame", TALB: "Whole", TRCK: "1", TYER: "2020", TCON: "Soul" }, square("#24519c"));
    const mine = new Shelf(own.index);
    const o = { root: top, shelf: mine, covers: new Covers({ folder: own.covers }) };
    await look(o);
    const [gap, ...rest] = mine.gaps();
    expect(rest).toEqual([]);
    expect(gap!.gaps).toEqual(["cover", "year", "genre", "names"]);
    const told = mine.told(gap!.id)!;
    expect(told).toMatchObject({ artist: null, mark: gap!.mark, folder: "Hale - Long Way", songs: [{ name: "01 Mile", title: "Mile", track: 1 }, { title: "Porch", track: 2 }] });

    const keeper = new Keeper(mine, { ...own, root: top });
    const picture = await keeper.draw(square("#7a3fb0", 700));
    expect(picture).toMatchObject({ tint: "#7a3fb0" });
    expect(await keeper.draw(Buffer.from("no picture"))).toBeNull();
    const fixes = told.songs.map((s) => ({ id: s.id, tags: { artist: ["", "Hale"], album: ["", "The Long Way"], album_artist: ["", "Hale"], year: [null, 2019], genre: ["", "Folk"] } as Parameters<typeof mend>[1] & object, cover: PIC, over: false }));
    mine.lend(fixes);
    expect(mine.lacks()).toEqual([PIC]);
    mine.keepFound(PIC, picture!);
    expect(mine.lacks()).toEqual([]);
    await order(o);
    const albums = () => mine.albums({ sort: "name", offset: 0, limit: 9 }).items;
    expect(albums()).toMatchObject([{ title: "The Long Way", artist: "Hale", year: 2019, genre: "Folk", cover: picture!.cover, songs: 2 }, { title: "Whole", tint: "#24519c" }]);
    expect(mine.search("hale").songs).toHaveLength(2);
    expect(mine.gaps()).toEqual([]);
    expect(mine.told(albums()[0]!.id)).toMatchObject({ mark: gap!.mark, songs: [{ year: 2019, raw: { year: null, artist: "" } }, {}] });
    // Another look through the files keeps them, and the picture.
    await look(o);
    expect(albums()[0]).toMatchObject({ title: "The Long Way", cover: picture!.cover });
    expect(existsSync(o.covers.file(picture!.cover, "l"))).toBe(true);
    // The file gets a tag of its own: that one counts.
    put("Hale - Long Way/01 Mile.mp3", { TIT2: "Mile", TPE1: "Hale", TALB: "The Long Way", TPE2: "Hale", TYER: "2001" });
    await look(o);
    expect(mine.told(albums()[0]!.id)!.songs.map((s) => (s as { year?: number }).year).sort()).toEqual([2001, 2019]);
    // Another picture wins only when it was said so.
    writeFileSync(path.join(top, "Hale - Long Way/cover.png"), square("#e0532f"));
    await look(o);
    expect(albums()[0]!.tint).toBe("#e0532f");
    mine.lend(fixes.map((f) => ({ ...f, over: true })));
    await order(o);
    expect(albums()[0]!.tint).toBe("#7a3fb0");
    // Taken back: all is as the files have it.
    mine.lend([]);
    await order(o);
    expect(albums().map((a) => [a.title, a.tint])).toEqual(expect.arrayContaining([["Hale - Long Way", "#e0532f"], ["Whole", "#24519c"]]));
    expect(mine.told(albums().find((a) => a.title === "Hale - Long Way")!.id)!.songs.every((s) => !("raw" in s))).toBe(true);
    mine.close();
  });
  it("come through the door, and are put in order there", async () => {
    const [first] = all();
    const key = { authorization: `Bearer ${doorKey("s".repeat(24))}` };
    const keeper = new Keeper(shelf, at);
    const server = openDoor({ shelf, covers, keeper, ears, root, secret: "s".repeat(24) });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const send = (method: string, url: string, body?: string | Uint8Array<ArrayBuffer>) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: key, ...(body ? { body } : {}) });
    expect((await send("PUT", "/fixes", "{}")).status).toBe(400);
    expect(await (await send("PUT", "/fixes", JSON.stringify({ rev: "7-1", songs: [{ id: first!.id, tags: { title: [first!.title, "Renamed"] }, cover: PIC }] }))).json()).toEqual({ lacks: [PIC] });
    expect((await send("PUT", "/found?name=../x", "x")).status).toBe(404);
    expect((await send("PUT", `/found?name=${PIC}`, "x")).status).toBe(422);
    const made = (await (await send("PUT", `/found?name=${PIC}`, new Uint8Array(square("#7a3fb0")))).json()) as { cover: string };
    expect(await (await send("GET", `/found?name=${PIC}`)).json()).toEqual(made);
    expect(((await (await send("GET", "/state")).json()) as { fixes: string | null }).fixes).toBeNull();
    expect((await send("POST", "/order", JSON.stringify({ rev: "7-1", songs: [] }))).status).toBe(200);
    for (let n = 0; n < 100 && !all().some((s) => s.title === "Renamed"); n++) await new Promise((r) => setTimeout(r, 50));
    expect(all().map((s) => s.title)).toContain("Renamed");
    expect(await (await send("GET", "/state")).json()).toMatchObject({ fixes: "7-1", looking: null });
    expect(((await (await send("GET", "/tags")).json()) as { albums: unknown[] }).albums.length).toBeGreaterThan(0);
    expect((await send("GET", "/tags/0000000000000000")).status).toBe(404);
    keeper.close();
    server.close();
  });
});

const ffmpeg = ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"].some((f) => existsSync(f));
describe.runIf(ffmpeg)("files as other programs write them", () => {
  it("reads FLAC, AAC, ALAC, Ogg, Opus and WAV", async () => {
    const own = newAt("kinds");
    const place = path.join(base, "kinds-music", "Album");
    mkdirSync(place, { recursive: true });
    writeFileSync(path.join(base, "in.png"), square("#7a3fb0", 700));
    const make = (name: string, codec: string[], cover = false) =>
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=440:r=48000:d=2", ...(cover ? ["-i", path.join(base, "in.png"), "-map", "0", "-map", "1", "-disposition:v", "attached_pic"] : []), ...codec, "-metadata", `title=In ${name}`, "-metadata", "artist=Kwame", "-metadata", "album=Kinds", "-metadata", "track=4/9", "-metadata", "genre=Soul", "-metadata", "date=2021-05-01", path.join(place, name)]);
    make("a.flac", ["-c:a", "flac", "-sample_fmt", "s32", "-c:v", "png"], true);
    make("b.m4a", ["-c:a", "aac", "-b:a", "128k", "-c:v", "png"], true);
    make("c.m4a", ["-c:a", "alac"]);
    make("d.ogg", ["-c:a", "libvorbis"]);
    make("e.opus", ["-c:a", "libopus"]);
    make("f.wav", ["-c:a", "pcm_s16le"]);
    const mine = new Shelf(own.index);
    await look({ root: path.join(base, "kinds-music"), shelf: mine, covers: new Covers({ folder: own.covers }) });
    const songs = mine.songs({ offset: 0, limit: 20 }).items;
    const by = (n: string) => songs.find((s) => s.title === `In ${n}`)!;
    expect(songs.map((s) => s.title)).toEqual(["In a.flac", "In b.m4a", "In c.m4a", "In d.ogg", "In e.opus", "In f.wav"]);
    for (const s of songs) expect(s.seconds, s.title).toBeCloseTo(2, 0);
    expect(by("a.flac")).toMatchObject({ artist: "Kwame", album: "Kinds", track: 4, format: "FLAC 24-bit, 48 kHz" });
    expect(by("b.m4a").format).toMatch(/^AAC, \d+ kbit\/s$/);
    expect(by("c.m4a").format).toBe("ALAC 16-bit, 48 kHz");
    expect(by("e.opus").format).toMatch(/^Opus/);
    expect(by("f.wav").format).toBe("WAV 16-bit, 48 kHz");
    expect(mine.albums({ sort: "new", offset: 0, limit: 5 }).items).toMatchObject([{ title: "Kinds", songs: 6, year: 2021, genre: "Soul", tint: "#7a3fb0" }]);
    mine.close();
  });
});
