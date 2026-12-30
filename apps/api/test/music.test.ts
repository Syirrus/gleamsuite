import "./own-data";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { musicLight, type music } from "@gleamsuite/core";
import { Covers } from "../../../addons/music/src/covers";
import { openDoor } from "../../../addons/music/src/door";
import { Ears } from "../../../addons/music/src/ears";
import { Keeper } from "../../../addons/music/src/keeper";
import { look } from "../../../addons/music/src/look";
import { Shelf } from "../../../addons/music/src/shelf";
import { changing, id3, silence, square } from "../../../addons/music/test/songs";
import { buildApp } from "../src/app";
import { cutLines } from "../src/auth";
import { config } from "../src/config";
import { db } from "../src/db";

/* Music, with the real addon's code behind its door and songs made for the test. */

const SECRET = "only-for-these-tests-0123456789";
let app: FastifyInstance;
let door: Server;
let shelf: Shelf;
let base = "";
let ann = "";
let bob = "";
const req = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, as = ann, headers: Record<string, string> = {}) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as, ...headers }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.body, raw: res.rawPayload, headers: res.headers, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
const M = "/addons/music";
const songs = async (): Promise<music.Song[]> => (await req("GET", `${M}/songs`)).json.items;

beforeAll(async () => {
  base = mkdtempSync(path.join(tmpdir(), "gs-api-music-"));
  const root = path.join(base, "music");
  const covers = path.join(base, "covers");
  mkdirSync(path.join(root, "One"), { recursive: true });
  mkdirSync(path.join(root, "Two"));
  mkdirSync(covers);
  for (const [n, t] of ["Anchor", "Birch", "Cloud"].entries()) writeFileSync(path.join(root, `One/${n + 1}.mp3`), Buffer.concat([id3({ TIT2: t, TPE1: "Aino", TPE2: "Aino", TALB: "One", TRCK: String(n + 1) }, square("#e0532f")), silence(40)]));
  for (const [n, t] of ["Dusk", "Ember"].entries()) writeFileSync(path.join(root, `Two/${n + 1}.mp3`), Buffer.concat([id3({ TIT2: t, TPE1: "Kwame", TPE2: "Kwame", TALB: "Two", TRCK: String(n + 1), TCON: "Soul" }, square("#24519c")), silence(40)]));
  shelf = new Shelf(path.join(base, "library.db"));
  const drawn = new Covers({ folder: covers });
  await look({ root, shelf, covers: drawn });
  door = openDoor({ shelf, covers: drawn, keeper: new Keeper(shelf, { root, index: path.join(base, "library.db"), covers }), ears: new Ears(path.join(base, "heard")), root, secret: SECRET });
  await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
  config.music = { url: `http://127.0.0.1:${(door.address() as AddressInfo).port}`, secret: SECRET };
  app = await buildApp();
  const signUp = async (email: string, name: string) => {
    const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, name, password: "correct horse battery" } });
    expect(res.statusCode, res.body).toBe(200);
    return res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  };
  ann = await signUp("ann@example.com", "Ann");
  config.allowSignup = true;
  bob = await signUp("bob@example.com", "Bob");
}, 60_000);
afterAll(async () => {
  config.music = null;
  await app.close();
  door.close();
  shelf.close();
  rmSync(base, { recursive: true, force: true });
});

describe("who may use it", () => {
  it("is off until an admin says so, and then only for whom they chose", async () => {
    expect((await req("GET", `${M}/state`)).status).toBe(404);
    const [admin, music] = (await req("GET", "/addons?all=1")).json.addons;
    expect(admin).toMatchObject({ id: "sys-admin", admin: { state: "missing" } });
    expect(music).toMatchObject({ id: "music", name: "Music", mine: false, admin: { state: "ready", on: false, tools: [] } });
    expect((await req("PUT", M, { on: true })).status).toBe(200);
    expect((await req("GET", "/addons")).json.addons).toEqual([expect.objectContaining({ id: "music", mine: true })]);
    expect((await req("GET", "/addons", undefined, bob)).json.addons).toEqual([]);
    const { id, cover } = (await songs())[0]!;
    for (const url of ["/state", "/home", "/songs", "/playlists", "/now", "/search?q=a", `/songs/${id}/file`, `/songs/${id}/light`, `/songs/${id}/notes`, `/songs/${id}/words`, `/covers/${cover}/s`]) {
      expect((await req("GET", `${M}${url}`, undefined, bob)).status, url).toBe(403);
      expect((await req("GET", `${M}${url}`, undefined, "")).status, url).toBe(401);
    }
    expect((await req("PUT", `${M}/now`, { songs: [id], before: null, at: 0, seconds: 0, repeat: "off" }, bob)).status).toBe(403);
    expect((await req("POST", `${M}/playlists`, { name: "x" }, bob)).status).toBe(403);
  });
  it("is nothing that a chat can be about", async () => {
    expect((await req("GET", "/chats?addon=music")).status).toBe(400);
  });
  it("says when the container is away, or has another secret", async () => {
    const was = config.music!;
    config.music = { ...was, secret: "another-secret-another-secret-1" };
    expect((await req("GET", `${M}/state`)).json.error).toMatch(/^Music has another secret.*MUSIC_SECRET/);
    config.music = { ...was, url: "http://127.0.0.1:9" };
    expect((await req("GET", `${M}/state`)).json.error).toMatch(/^Music does not answer/);
    const { id } = shelf.songs({ offset: 0, limit: 1 }).items[0]!;
    expect((await req("GET", `${M}/songs/${id}/file`)).status).toBe(502);
    config.music = was;
  });
});

describe("the library", () => {
  it("is passed on", async () => {
    expect((await songs()).map((s) => s.title)).toEqual(["Anchor", "Birch", "Cloud", "Dusk", "Ember"]);
    const { items, letters } = (await req("GET", `${M}/albums?sort=name`)).json as music.MusicList<music.Album>;
    expect(items.map((a) => a.title)).toEqual(["One", "Two"]);
    expect(letters).toEqual([["O", 0], ["T", 1]]);
    expect((await req("GET", `${M}/albums/${items[1]!.id}`)).json.songs).toHaveLength(2);
    expect((await req("GET", `${M}/albums/0000000000000000`)).status).toBe(404);
    expect((await req("GET", `${M}/artists/${items[0]!.artistId}`)).json).toMatchObject({ artist: { name: "Aino" }, albums: [{ title: "One" }] });
    expect((await req("GET", `${M}/genres`)).json.genres).toMatchObject([{ name: "Soul", albums: 1 }]);
    expect((await req("GET", `${M}/search?q=${encodeURIComponent("dusk")}`)).json).toMatchObject({ songs: [{ title: "Dusk" }], albums: [] });
    expect((await req("GET", `${M}/run?of=album&id=${items[0]!.id}`)).json.songs).toHaveLength(3);
    expect((await req("GET", `${M}/run?of=album&id=../x`)).status).toBe(400);
    expect((await req("GET", `${M}/home`)).json).toMatchObject({ state: { songs: 5, albums: 2 }, recent: [], fresh: [{}, {}] });
  });
  it("shows an album that is there twice once, and each person chooses the copy", async () => {
    const root = path.join(base, "music");
    const again = () => look({ root, shelf, covers: new Covers({ folder: path.join(base, "covers") }) });
    for (const [folder, sound] of [["Three", silence(120)], ["Three HQ", changing(120)]] as const) {
      mkdirSync(path.join(root, folder));
      writeFileSync(path.join(root, folder, "1.mp3"), Buffer.concat([id3({ TIT2: "Fern", TPE1: "Zola", TPE2: "Zola", TALB: "Zebra", TRCK: "1" }), sound]));
    }
    await again();
    const { items } = (await req("GET", `${M}/albums`)).json as music.MusicList<music.Album>;
    const zebra = items.filter((a) => a.title === "Zebra");
    expect(zebra).toMatchObject([{ songs: 1 }]);
    const url = `${M}/albums/${zebra[0]!.id}`;
    const see = async (as = ann) => (await req("GET", url, undefined, as)).json as music.OneAlbum;
    const first = await see();
    const [best, other] = first.copies;
    expect(first).toMatchObject({ copy: best!.id, songs: [{ title: "Fern" }] });
    expect((await req("PUT", `${url}/copy`, { copy: other!.id })).status).toBe(200);
    const now = await see();
    expect(now.copy).toBe(other!.id);
    expect(now.songs.map((s) => s.id)).not.toEqual(first.songs.map((s) => s.id));
    expect((await req("GET", `${M}/run?of=album&id=${zebra[0]!.id}`)).json.songs).toEqual(now.songs);
    const { id: bobId } = (await db.query<{ id: string }>("select id from users where email = 'bob@example.com'"))[0]!;
    await req("PUT", M, { who: "chosen", people: [bobId] });
    expect((await see(bob)).copy).toBe(best!.id);
    await req("PUT", M, { who: "me" });
    expect((await req("PUT", `${url}/copy`, { copy: "0000000000000000" })).status).toBe(404);
    expect((await req("PUT", `${url}/copy`, { copy: "../x" })).status).toBe(400);
    await req("PUT", `${url}/copy`, { copy: best!.id });
    expect((await see()).songs).toEqual(first.songs);
    expect(await db.query("select 1 from music_copies")).toHaveLength(0);
    for (const folder of ["Three", "Three HQ"]) rmSync(path.join(root, folder), { recursive: true });
    await again();
  });
  it("sends songs in parts and covers to keep", async () => {
    const [song] = await songs();
    const size = statSync(path.join(base, "music/One/1.mp3")).size;
    const part = await req("GET", `${M}/songs/${song!.id}/file`, undefined, ann, { range: "bytes=0-99" });
    expect([part.status, part.headers["content-range"], part.headers["content-type"], part.raw.length]).toEqual([206, `bytes 0-99/${size}`, "audio/mpeg", 100]);
    expect(part.headers["content-security-policy"]).toContain("sandbox");
    const whole = await req("GET", `${M}/songs/${song!.id}/file`);
    expect([whole.status, whole.raw.length]).toEqual([200, size]);
    expect((await req("GET", `${M}/songs/${song!.id}/file`, undefined, ann, { "if-none-match": String(whole.headers.etag) })).status).toBe(304);
    expect((await req("GET", `${M}/songs/${song!.id}/file`, undefined, ann, { range: `bytes=${size}-` })).status).toBe(416);
    const cover = await req("GET", `${M}/covers/${song!.cover}/s`);
    expect([cover.status, cover.headers["content-type"], String(cover.headers["cache-control"])]).toEqual([200, "image/jpeg", "private, max-age=31536000, immutable"]);
    expect((await req("GET", `${M}/covers/${song!.cover}/x`)).status).toBe(400);
  });
});

describe("what belongs to a person", () => {
  it("keeps playlists", async () => {
    const [a, b, c, d] = (await songs()).map((s) => s.id) as [string, string, string, string];
    const made = await req("POST", `${M}/playlists`, { name: "  Sunday\n morning ", songs: [a, "ffffffffffffffff", d] });
    expect(made.json.playlist).toMatchObject({ name: "Sunday morning", songs: 2 });
    expect(made.json.playlist.covers).toHaveLength(2);
    const at = `${M}/playlists/${made.json.playlist.id}`;
    expect((await req("POST", `${at}/songs`, { songs: [a, b, c] })).json).toEqual({ added: 2 });
    const titles = async () => ((await req("GET", at)).json.songs as music.ListedSong[]).map((s) => `${s.at} ${s.title}`);
    expect(await titles()).toEqual(["0 Anchor", "1 Dusk", "2 Birch", "3 Cloud"]);
    expect((await req("POST", `${at}/move`, { at: 3, song: c, to: 0 })).status).toBe(200);
    expect(await titles()).toEqual(["0 Cloud", "1 Anchor", "2 Dusk", "3 Birch"]);
    // Changed elsewhere meanwhile: another song is not taken out instead.
    expect((await req("POST", `${at}/take`, { at: 0, song: a })).status).toBe(409);
    expect((await req("POST", `${at}/take`, { at: 1, song: a })).status).toBe(200);
    expect(await titles()).toEqual(["0 Cloud", "1 Dusk", "2 Birch"]);
    // One that is gone from the folder keeps its place, and is not shown.
    await db.query("update music_playlists set songs = jsonb_insert(songs, '{0}', '\"eeeeeeeeeeeeeeee\"') where id = $1", [made.json.playlist.id]);
    expect(await titles()).toEqual(["1 Cloud", "2 Dusk", "3 Birch"]);
    expect((await req("PATCH", at, { name: "Monday" })).status).toBe(200);
    expect((await req("POST", `${M}/playlists`, { name: " \n " })).status).toBe(400);
    expect((await req("GET", `${M}/playlists`)).json.playlists).toMatchObject([{ name: "Monday" }]);
    // Bob may use Music now, and still gets nowhere near it.
    const { id: bobId } = (await db.query<{ id: string }>("select id from users where email = 'bob@example.com'"))[0]!;
    await req("PUT", M, { who: "chosen", people: [bobId] });
    expect((await req("GET", `${M}/playlists`, undefined, bob)).json.playlists).toEqual([]);
    for (const [method, url, body] of [["GET", at], ["PATCH", at, { name: "x" }], ["DELETE", at], ["POST", `${at}/songs`, { songs: [a] }], ["POST", `${at}/take`, { at: 1, song: c }]] as const) expect((await req(method, url, body, bob)).status, `${method} ${url}`).toBe(404);
    expect((await req("DELETE", at)).status).toBe(200);
    expect((await req("GET", at)).status).toBe(404);
  });
  it("knows what was listened to lately", async () => {
    const { items } = (await req("GET", `${M}/albums`)).json as music.MusicList<music.Album>;
    const { playlist } = (await req("POST", `${M}/playlists`, { name: "Late", songs: [(await songs())[0]!.id] })).json;
    for (const [kind, id] of [["album", items[0]!.id], ["playlist", playlist.id], ["album", items[1]!.id], ["album", items[0]!.id], ["album", "0000000000000000"]]) await req("POST", `${M}/listened`, { kind, id });
    expect(((await req("GET", `${M}/home`)).json.recent as music.Recent[]).map((r) => (r.kind === "album" ? r.album.title : r.playlist.name))).toEqual(["One", "Two", "Late"]);
    await req("DELETE", `${M}/playlists/${playlist.id}`);
    expect((await req("GET", `${M}/home`)).json.recent).toHaveLength(2);
  });
  it("goes on where it stopped, also without what is gone", async () => {
    const [a, b, c] = (await songs()).map((s) => s.id) as [string, string, string];
    expect((await req("GET", `${M}/now`)).json.now).toBeNull();
    await req("PUT", `${M}/now`, { songs: ["eeeeeeeeeeeeeeee", a, b, c], before: [c, b, a], at: 2, seconds: 12.5, repeat: "all" });
    expect((await req("GET", `${M}/now`)).json.now).toMatchObject({ songs: [{ id: a }, { id: b }, { id: c }], at: 1, seconds: 12.5, repeat: "all", before: [c, b, a] });
    await req("PATCH", `${M}/now`, { song: c, at: 3, seconds: 4 });
    expect((await req("GET", `${M}/now`)).json.now).toMatchObject({ at: 2, seconds: 4 });
    // Another queue has begun elsewhere: this place is none of its.
    await req("PATCH", `${M}/now`, { song: a, at: 3, seconds: 90 });
    expect((await req("GET", `${M}/now`)).json.now).toMatchObject({ at: 2, seconds: 4 });
    expect((await req("GET", `${M}/now`, undefined, bob)).json.now).toBeNull();
  });
});

describe("what the moving pictures are drawn from", () => {
  const has = spawnSync("ffmpeg", ["-version"]).status === 0;
  it.skipIf(!has)("comes packed, for a song that there is", async () => {
    const [song] = await songs();
    const got = await req("GET", `${M}/songs/${song!.id}/light`);
    expect(got.status).toBe(200);
    expect(got.headers).toMatchObject({ "content-type": "application/octet-stream", "content-encoding": "gzip", "x-content-type-options": "nosniff" });
    expect(musicLight.readLight(new Uint8Array(gunzipSync(got.raw)).buffer)!.frames).toBeGreaterThan(25);
    expect((await req("GET", `${M}/songs/${"0".repeat(16)}/light`)).status).toBe(404);
  }, 30_000);
});

describe("sheet music", () => {
  const has = spawnSync("ffmpeg", ["-version"]).status === 0;
  it("is only made when an admin wants it", async () => {
    const [song] = await songs();
    expect((await req("GET", `${M}/state`)).json.notes).toBe(false);
    expect((await req("GET", `${M}/songs/${song!.id}/notes`)).status).toBe(409);
    expect((await req("PUT", `${M}/notes`, { on: true }, bob)).status).toBe(403);
    expect((await req("PUT", `${M}/notes`, { on: true })).json).toMatchObject({ notes: true, songs: expect.any(Number) });
  });
  it.skipIf(!has)("comes packed", async () => {
    const [song] = await songs();
    let got = await req("GET", `${M}/songs/${song!.id}/notes`);
    for (let n = 0; got.status === 202 && n < 3; n++) got = await req("GET", `${M}/songs/${song!.id}/notes`);
    expect(got.status).toBe(200);
    expect(JSON.parse(gunzipSync(got.raw).toString("utf8"))).toMatchObject({ notes: [], per: 4 });
  }, 40_000);
});

describe("a locked phone", () => {
  it("still gets the next song and its cover, and nothing else", async () => {
    const [a, b, c] = await songs();
    await req("PUT", `${M}/now`, { songs: [a!.id, b!.id], before: null, at: 0, seconds: 0, repeat: "off" });
    await db.query("update sessions set lock_after = 0, locked_at = now() where user_id = (select id from users where email = 'ann@example.com')");
    expect((await req("GET", `${M}/songs/${b!.id}/file`)).status).toBe(200);
    expect((await req("GET", `${M}/covers/${b!.cover}/m`)).status).toBe(200);
    expect((await req("PATCH", `${M}/now`, { song: b!.id, at: 1, seconds: 3 })).status).toBe(200);
    // Only what was waiting to be played.
    expect((await req("GET", `${M}/songs/${c!.id}/file`)).status).toBe(423);
    // Nobody looks at a picture on a locked phone.
    expect((await req("GET", `${M}/songs/${b!.id}/light`)).status).toBe(423);
    expect((await req("GET", `${M}/covers/0123456789abcdef/m`)).status).toBe(423);
    for (const url of ["/state", "/home", "/songs", "/playlists", "/now", "/search?q=a", `/albums/${a!.albumId}`]) expect((await req("GET", `${M}${url}`)).status, url).toBe(423);
    expect((await req("PUT", `${M}/now`, { songs: [], before: null, at: 0, seconds: 0, repeat: "off" })).status).toBe(423);
    expect((await req("POST", `${M}/listened`, { kind: "album", id: a!.albumId })).status).toBe(423);
    await db.query("update sessions set lock_after = null, locked_at = null");
    expect((await req("GET", `${M}/now`)).json.now).toMatchObject({ at: 1, seconds: 3 });
  });
  it("plays to the end of the song, and not when it is signed out elsewhere", async () => {
    const [a] = await songs();
    const endless = createServer((_, res) => void res.writeHead(200, { "content-type": "audio/mpeg" }).write(Buffer.alloc(2_000)));
    await new Promise<void>((done) => endless.listen(0, "127.0.0.1", done));
    const real = config.music!;
    config.music = { url: `http://127.0.0.1:${(endless.address() as AddressInfo).port}`, secret: SECRET };
    await app.listen({ port: 0, host: "127.0.0.1" });
    const res = await fetch(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}/api${M}/songs/${a!.id}/file`, { headers: { cookie: ann } });
    const reader = res.body!.getReader();
    expect((await reader.read()).value!.length).toBeGreaterThan(0);
    let ended = false;
    const end = reader.read().then((r) => r.done, () => true).then((over) => (ended = over));
    const [{ id }] = (await db.query<{ id: string }>("select id from sessions where user_id = (select id from users where email = 'ann@example.com')")) as [{ id: string }];
    cutLines(id, true);
    await new Promise((r) => setTimeout(r, 100));
    expect(ended).toBe(false);
    cutLines(id);
    await end;
    expect(ended).toBe(true);
    config.music = real;
    endless.closeAllConnections();
    endless.close();
  });
  it("lets nobody have the whole library listened to at once", async () => {
    const id = (n: number) => n.toString(16).padStart(16, "0");
    let n = 0;
    while (n < 200 && (await req("GET", `${M}/songs/${id(n)}/light`)).status === 404) n++;
    expect(n).toBeGreaterThan(140);
    expect(n).toBeLessThanOrEqual(150);
    expect((await req("GET", `${M}/songs/${id(n)}/light`)).status).toBe(429);
    // To ask again how far one is costs nothing.
    expect((await req("GET", `${M}/songs/${id(3)}/light`)).status).toBe(404);
  });
  it("gets nothing any more when it is signed out", async () => {
    const [, b] = await songs();
    await db.query("delete from sessions where user_id = (select id from users where email = 'ann@example.com')");
    expect((await req("GET", `${M}/songs/${b!.id}/file`)).status).toBe(401);
  });
});
