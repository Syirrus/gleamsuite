import "./own-data";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { music } from "@gleamsuite/core";
import { Covers } from "../../../addons/music/src/covers";
import { openDoor } from "../../../addons/music/src/door";
import { Ears } from "../../../addons/music/src/ears";
import { Keeper } from "../../../addons/music/src/keeper";
import { look } from "../../../addons/music/src/look";
import { Shelf } from "../../../addons/music/src/shelf";
import { id3, silence } from "../../../addons/music/test/songs";
import { buildApp } from "../src/app";
import { config } from "../src/config";
import { db } from "../src/db";
import { lrclib } from "../src/musicLyrics";

/* The words of songs, with the real addon behind its door and a stand-in for LRCLIB. */

const SECRET = "only-for-these-tests-0123456789";
const M = "/addons/music";
let app: FastifyInstance;
let door: Server;
let away: Server;
let shelf: Shelf;
let base = "";
let ann = "";
let bob = "";
let asked: { path: string; query: Record<string, string>; agent: string }[] = [];
let has: Record<string, unknown>[] = [];
let broken = false;
const req = async (method: "GET" | "PUT", url: string, payload?: object, as = ann) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, json: res.json() };
};
let ids: Record<string, string> = {};
const words = (title: string, as?: string) => req("GET", `${M}/songs/${ids[title]}/words`, undefined, as);
const entry = (o: Record<string, unknown>) => ({ id: 1, trackName: "Undertow", artistName: "Marisol Vane", albumName: "Low Tide Radio", duration: 60, instrumental: false, plainLyrics: "One\nTwo", syncedLyrics: "[00:01.00]One\n[00:03.00]Two", ...o });

beforeAll(async () => {
  base = mkdtempSync(path.join(tmpdir(), "gs-api-words-"));
  const root = path.join(base, "music");
  const covers = path.join(base, "covers");
  mkdirSync(path.join(root, "A"), { recursive: true });
  mkdirSync(covers);
  // About sixty seconds each.
  for (const [n, t] of ["Harbour", "Undertow", "Porchlight"].entries()) writeFileSync(path.join(root, `A/${n + 1}.mp3`), Buffer.concat([id3({ TIT2: t, TPE1: "Marisol Vane", TPE2: "Marisol Vane", TALB: "Low Tide Radio", TRCK: String(n + 1) }), silence(2_297)]));
  writeFileSync(path.join(root, "A/1.lrc"), "[00:02.00]From the file\n[00:04.00]and on");
  writeFileSync(path.join(root, "A/3.lrc"), "Only\nwords");
  shelf = new Shelf(path.join(base, "library.db"));
  const drawn = new Covers({ folder: covers });
  await look({ root, shelf, covers: drawn });
  door = openDoor({ shelf, covers: drawn, keeper: new Keeper(shelf, { root, index: path.join(base, "library.db"), covers }), ears: new Ears(path.join(base, "heard")), root, secret: SECRET });
  await new Promise<void>((done) => door.listen(0, "127.0.0.1", done));
  config.music = { url: `http://127.0.0.1:${(door.address() as AddressInfo).port}`, secret: SECRET };
  away = createServer((q, res) => {
    const url = new URL(q.url!, "http://x");
    asked.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), agent: String(q.headers["user-agent"]) });
    if (broken) return void res.writeHead(500).end();
    if (url.pathname === "/api/search") return void res.end(JSON.stringify(has));
    const one = has.find((h) => h.trackName === url.searchParams.get("track_name") && Math.abs(Number(h.duration) - Number(url.searchParams.get("duration"))) <= 2);
    res.writeHead(one ? 200 : 404).end(JSON.stringify(one ?? { code: 404, name: "TrackNotFound" }));
  });
  await new Promise<void>((done) => away.listen(0, "127.0.0.1", done));
  lrclib.url = `http://127.0.0.1:${(away.address() as AddressInfo).port}/api`;
  app = await buildApp();
  const signUp = async (email: string, name: string) => {
    const res = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email, name, password: "correct horse battery" } });
    expect(res.statusCode, res.body).toBe(200);
    return res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  };
  ann = await signUp("ann@example.com", "Ann");
  config.allowSignup = true;
  bob = await signUp("bob@example.com", "Bob");
  const [{ id: bobId }] = await db.query<{ id: string }>("select id from users where email = 'bob@example.com'") as [{ id: string }];
  expect((await req("PUT", M, { on: true, who: "chosen", people: [bobId] })).status).toBe(200);
  ids = Object.fromEntries(((await req("GET", `${M}/songs`)).json.items as music.Song[]).map((s) => [s.title, s.id]));
}, 60_000);
afterAll(async () => {
  config.music = null;
  await app.close();
  door.close();
  away.close();
  shelf.close();
  rmSync(base, { recursive: true, force: true });
});
beforeEach(async () => {
  [asked, has, broken] = [[], [], false];
  await db.query("delete from music_lyrics");
});

describe("the words of a song", () => {
  it("come from beside the file, and nobody is asked for more while that is off", async () => {
    expect((await words("Harbour")).json).toMatchObject({ from: "file", lyrics: { kind: "timed", lines: [{ at: 2, to: 4, text: "From the file" }, {}] } });
    expect((await words("Porchlight")).json).toEqual({ from: "file", lyrics: { kind: "plain", lines: ["Only", "words"] } });
    expect((await words("Undertow")).json).toEqual({ from: "off", lyrics: null });
    expect(asked).toEqual([]);
  });
  it("are looked up only when an admin wants it", async () => {
    expect((await req("PUT", `${M}/lyrics`, { on: true }, bob)).status).toBe(403);
    expect((await req("GET", `${M}/lyrics`)).json).toEqual({ on: false });
    expect((await req("PUT", `${M}/lyrics`, { on: true })).json).toEqual({ on: true });
  });
  it("are asked for once, by the song and nothing about who listens", async () => {
    has = [entry({})];
    const first = await words("Undertow");
    expect(first.json).toMatchObject({ from: "lrclib", lyrics: { kind: "timed", lines: [{ at: 1, text: "One" }, { at: 3 }] } });
    expect((await words("Undertow", bob)).json).toEqual(first.json);
    expect(asked).toEqual([{ path: "/api/get", agent: "GleamSuite music", query: { track_name: "Undertow", artist_name: "Marisol Vane", album_name: "Low Tide Radio", duration: "60" } }]);
    // The file has its own, with times.
    asked = [];
    expect((await words("Harbour")).json.from).toBe("file");
    expect(asked).toEqual([]);
  });
  it("must be those of this recording", async () => {
    has = [entry({ duration: 71 }), entry({ trackName: "Something else", duration: 60 }), entry({ artistName: "Nobody", duration: 60 })];
    expect((await words("Undertow")).json).toEqual({ from: null, lyrics: null });
    // Another album with the same recording will do.
    await db.query("delete from music_lyrics");
    has = [entry({ duration: 71 }), entry({ duration: 62.5, albumName: "Best of", syncedLyrics: "[00:01.00]Same\n[00:02.00]song" })];
    expect((await words("Undertow")).json).toMatchObject({ from: "lrclib", lyrics: { lines: [{ text: "Same" }, {}] } });
  });
  it("say when nobody sings, and give times to words that had none", async () => {
    has = [entry({ instrumental: true, plainLyrics: null, syncedLyrics: null })];
    expect((await words("Undertow")).json).toEqual({ from: "lrclib", lyrics: { kind: "none" } });
    has = [entry({ trackName: "Porchlight" })];
    expect((await words("Porchlight")).json).toMatchObject({ from: "lrclib", lyrics: { kind: "timed" } });
  });
  it("fall back on the file's own when the service is away, and ask again later", async () => {
    broken = true;
    expect((await words("Porchlight")).json).toMatchObject({ from: "file", lyrics: { kind: "plain" } });
    expect((await words("Undertow")).status).toBe(502);
    broken = false;
    has = [entry({})];
    expect((await words("Undertow")).json.from).toBe("lrclib");
  });
  it("are nothing for a song that is not there", async () => {
    expect((await req("GET", `${M}/songs/${"0".repeat(16)}/words`)).status).toBe(404);
    expect((await req("GET", `${M}/songs/x/words`)).status).toBe(400);
  });
});
