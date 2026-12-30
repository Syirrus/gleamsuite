import "./own-data";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { music, musicTags } from "@gleamsuite/core";
import { Covers } from "../../../addons/music/src/covers";
import { openDoor } from "../../../addons/music/src/door";
import { Ears } from "../../../addons/music/src/ears";
import { Keeper } from "../../../addons/music/src/keeper";
import { look } from "../../../addons/music/src/look";
import { Shelf } from "../../../addons/music/src/shelf";
import { id3, silence, square } from "../../../addons/music/test/songs";
import { buildApp } from "../src/app";
import { config } from "../src/config";
import { db } from "../src/db";
import { version } from "../package.json";
import { findReleases, forget, pictureOf, releaseIn, releaseOf, services } from "../src/musicBrainz";
import { settingOf } from "../src/addons";
import { sweepTags, wake } from "../src/musicTags";

/* Covers and tags that are looked up: the real addon behind its door, and a stand-in for MusicBrainz and its covers. */

const SECRET = "only-for-these-tests-0123456789";
const M = "/addons/music";
let app: FastifyInstance;
let door: Server;
let outside: Server;
let shelf: Shelf;
let base = "";
let root = "";
let ann = "";
let bob = "";
let asked: { url: string; agent: string }[] = [];
let down = false;
/** How long each answer of the outside takes. */
let slow = 0;
/** So many questions are refused before it answers again. */
let refuses = 0;
const req = async (method: "GET" | "POST" | "PUT", url: string, payload?: object, as = ann) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, raw: res.rawPayload, headers: res.headers, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};

const uuid = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
/** A silent file of n frames lasts this long. */
const lasts = (n: number) => (n * 1152) / 44_100;
const release = (n: number, title: string, artist: string, year: string, tracks: [string, number][], o: { front?: boolean; genre?: string } = {}) => ({
  id: uuid(n), title, date: "2015-01-01", status: "Official", "track-count": tracks.length, "artist-credit": [{ name: artist, joinphrase: "" }],
  "release-group": { id: uuid(n + 4), "first-release-date": year, genres: o.genre ? [{ name: "pop", count: 1 }, { name: o.genre, count: 7 }] : [] },
  "cover-art-archive": { front: o.front === true },
  media: [{ position: 1, format: "CD", "track-count": tracks.length, tracks: tracks.map(([t, frames], i) => ({ position: i + 1, title: t, length: Math.round(lasts(frames) * 1000) })) }, { position: 2, format: "DVD-Video", "track-count": 1, tracks: [{ position: 1, title: "Film", length: 9e6 }] }],
});
const RELEASES = [
  release(1, "Long Way", "Hale", "2009-05-01", [["Mile", 200], ["Porch", 300], ["Rain", 400]], { front: true, genre: "indie folk" }),
  release(2, "Night Bus", "Kwame", "1998", [["Doors", 200], ["Seats", 300], ["Bell", 400]], { genre: "idm" }),
  release(3, "Third", "Marisol", "2001", [["Uno", 200], ["Dos", 300], ["Tres", 400]]),
];
const put = (at: string, tags: Record<string, string>, frames: number, picture?: Buffer) => {
  mkdirSync(path.dirname(path.join(root, at)), { recursive: true });
  writeFileSync(path.join(root, at), Buffer.concat([id3(tags, picture), silence(frames)]));
};
const albums = async (): Promise<music.Album[]> => (await req("GET", `${M}/albums`)).json.items;
const finds = async (state: musicTags.FindState): Promise<musicTags.TagFind[]> => (await req("GET", `${M}/tags/finds?state=${state}`)).json.finds;
const settled = async () => {
  for (let n = 0; n < 200; n++) {
    const { ordering, looking } = (await req("GET", `${M}/state`)).json as music.MusicState;
    if (!ordering && !looking) return;
    await new Promise((r) => setTimeout(r, 50));
  }
};

beforeAll(async () => {
  base = mkdtempSync(path.join(tmpdir(), "gs-api-tags-"));
  root = path.join(base, "music");
  const covers = path.join(base, "covers");
  mkdirSync(covers, { recursive: true });
  // No tags at all, only names of files and folders.
  for (const [n, [t, f]] of ([["Mile", 200], ["Porch", 300], ["Rain", 400]] as const).entries()) put(`Hale - Long Way/0${n + 1} ${t}.mp3`, {}, f);
  // Tagged, without cover and year. One title is another one.
  for (const [n, [t, f]] of ([["Doors", 200], ["Seats", 300], ["Xylophone", 400]] as const).entries()) put(`Bus/${n + 1}.mp3`, { TIT2: t, TPE1: "Kwame", TPE2: "Kwame", TALB: "Night Bus", TRCK: String(n + 1), TCON: "Techno" }, f);
  // Nobody knows it.
  put("Home/1.mp3", { TIT2: "Us", TPE1: "Us", TPE2: "Us", TALB: "At home", TRCK: "1" }, 90);
  // Nothing lacks.
  put("Full/1.mp3", { TIT2: "All", TPE1: "Zola", TPE2: "Zola", TALB: "Full", TRCK: "1", TYER: "2020", TCON: "Soul" }, 90, square("#24519c"));

  outside = createServer(async (q, a) => {
    asked.push({ url: q.url!, agent: String(q.headers["user-agent"]) });
    const url = new URL(q.url!, "http://x");
    const say = (v: unknown) => a.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (slow) await new Promise((r) => setTimeout(r, slow));
    if (down || (refuses > 0 && refuses--)) return a.writeHead(503).end();
    if (url.pathname === "/ws/release/") {
      const words = url.searchParams.get("query")!;
      return say({ releases: RELEASES.filter((r) => words.toLowerCase().includes(r.title.toLowerCase())).map(({ media: _, ...r }) => r) });
    }
    const one = RELEASES.find((r) => url.pathname === `/ws/release/${r.id}`);
    if (one) return say(one);
    if (url.pathname === `/pics/release/${uuid(1)}/front-1200`) return a.writeHead(307, { location: "/elsewhere/1.png" }).end();
    if (url.pathname === "/elsewhere/1.png" || url.pathname === `/pics/release/${uuid(1)}/front-250`) return a.writeHead(200, { "content-type": "text/html" }).end(square("#7a3fb0", 600));
    if (url.pathname === `/pics/release/${uuid(9)}/front-250`) return a.writeHead(302, { location: "http://169.254.169.254/latest" }).end();
    return a.writeHead(404).end();
  });
  await new Promise<void>((done) => outside.listen(0, "127.0.0.1", done));
  const at = `http://127.0.0.1:${(outside.address() as AddressInfo).port}`;
  Object.assign(services, { names: `${at}/ws`, pictures: `${at}/pics`, gap: 1, again: 1 });

  shelf = new Shelf(path.join(base, "library.db"));
  const drawn = new Covers({ folder: covers });
  await look({ root, shelf, covers: drawn });
  shelf.note("last", JSON.stringify({ at: 1, songs: 8, fresh: 8, gone: 0, others: 0, closed: 0 }));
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
  const people = (await db.query<{ id: string }>("select id from users")).map((u) => u.id);
  expect((await req("PUT", M, { on: true, who: "chosen", people })).status).toBe(200);
}, 60_000);
afterAll(async () => {
  config.music = null;
  await app.close();
  door.close();
  outside.close();
  shelf.close();
  rmSync(base, { recursive: true, force: true });
});

describe("before it is switched on", () => {
  it("asks nobody anything", async () => {
    await sweepTags();
    expect((await req("GET", `${M}/tags`)).json).toMatchObject({ on: false, waits: 0, filled: 0 });
    const [a] = await albums();
    expect((await req("GET", `${M}/tags/albums/${a!.id}`)).status).toBe(409);
    expect((await req("GET", `${M}/tags/picture?name=release/${uuid(1)}`)).status).toBe(404);
    expect(asked).toEqual([]);
  });
  it("is for admins only", async () => {
    expect((await req("GET", `${M}/state`, undefined, bob)).status).toBe(200);
    const a = (await albums())[0]!.id;
    for (const [m, url] of [["GET", "/tags"], ["PUT", "/tags"], ["GET", "/tags/finds?state=in"], ["POST", "/tags/finds/x/yes"], ["POST", "/tags/finds/x/no"], ["POST", "/tags/finds/x/undo"], ["POST", "/tags/undo"], ["GET", `/tags/albums/${a}`], ["POST", `/tags/albums/${a}`], ["GET", `/tags/picture?name=release/${uuid(1)}`]] as const) {
      expect((await req(m, `${M}${url}`, m === "GET" ? undefined : {}, bob)).status, url).toBe(403);
      expect((await req(m, `${M}${url}`, m === "GET" ? undefined : {}, "")).status, url).toBe(401);
    }
  });
});

describe("switched on", () => {
  const files = () => readdirSync(root, { recursive: true }).map(String).sort().map((f) => `${f} ${statSync(path.join(root, f)).size} ${statSync(path.join(root, f)).mtimeMs}`);
  let before: string[] = [];
  it("fills in what is beyond doubt, and lets the rest wait", async () => {
    before = files();
    const was = (await albums()).find((a) => a.title === "Hale - Long Way")!;
    await req("POST", `${M}/listened`, { kind: "album", id: was.id });
    expect((await req("PUT", `${M}/tags`, { on: true })).json.on).toBe(true);
    await sweepTags();
    expect((await req("GET", `${M}/tags`)).json).toEqual({ on: true, busy: false, done: 0, total: 0, trouble: null, waits: 1, filled: 1, missed: 1 });
    const long = (await albums()).find((a) => a.title === "Long Way")!;
    expect(long).toMatchObject({ artist: "Hale", year: 2009, genre: "Indie Folk", tint: "#7a3fb0" });
    // What was listened to goes along with its new name.
    expect((await req("GET", `${M}/home`)).json.recent).toMatchObject([{ kind: "album", album: { id: long.id } }]);
    expect((await albums()).find((a) => a.title === "Night Bus")).toMatchObject({ year: null, genre: "Techno", cover: null });
    expect(await finds("in")).toEqual(expect.arrayContaining([expect.objectContaining({ title: "Hale - Long Way", artist: null, album: long.id, cover: long.cover, parts: expect.arrayContaining([expect.objectContaining({ part: "cover" }), { part: "artist", songs: 3, rows: [["", "Hale"]] }]) })]));
    expect(await finds("waits")).toMatchObject([{ title: "Night Bus", found: { title: "Night Bus", artist: "Kwame", year: 1998 }, parts: [{ part: "year", songs: 3, rows: [["", "1998"]] }] }]);
    expect(await finds("none")).toMatchObject([{ title: "At home", found: null, parts: [] }]);
    // Names went out, and nothing else.
    expect(new Set(asked.map((a) => a.agent))).toEqual(new Set([`GleamSuite/${version} ( https://github.com/Syirrus/gleamsuite )`]));
    expect(asked.every((a) => !/ann|bob|example/i.test(a.url))).toBe(true);
    expect(asked.some((a) => a.url.includes("Full"))).toBe(false);
  });
  it("asks once only", async () => {
    forget();
    asked = [];
    wake();
    await sweepTags();
    expect(asked).toEqual([]);
  });
  it("does what was said yes to, and takes it back", async () => {
    const [w] = await finds("waits");
    expect((await req("POST", `${M}/tags/finds/${w!.id}/yes`, {})).json).toMatchObject({ waits: 0, filled: 2 });
    expect((await req("POST", `${M}/tags/finds/${w!.id}/yes`, {})).status).toBe(409);
    await sweepTags();
    await settled();
    const [mine] = (await finds("in")).filter((f) => f.title === "Night Bus");
    expect(mine!.parts.map((p) => p.part)).toContain("year");
    expect((await req("POST", `${M}/tags/finds/${w!.id}/undo`, {})).json).toMatchObject({ waits: 0, filled: 1, album: w!.album });
    wake();
    await sweepTags();
    await settled();
    expect((await albums()).find((a) => a.title === "Night Bus")).toMatchObject({ year: null, genre: "Techno" });
    // And it stays that way.
    expect((await req("GET", `${M}/tags`)).json).toMatchObject({ waits: 0, filled: 1 });
  });
  it("lets an admin choose for any album, also by other names", async () => {
    const bus = (await albums()).find((a) => a.title === "Night Bus")!;
    const own = (await req("GET", `${M}/tags/albums/${bus.id}`)).json as { choices: musicTags.TagChoice[] };
    expect(own.choices).toMatchObject([{ release: uuid(2), title: "Night Bus", tracks: 3, year: 1998 }]);
    expect(own.choices[0]!.best).toContain("year");
    const other = (await req("GET", `${M}/tags/albums/${bus.id}?title=Long%20Way&artist=Hale`)).json as { choices: musicTags.TagChoice[] };
    expect(other.choices).toMatchObject([{ release: uuid(1), picture: `release/${uuid(1)}` }]);
    const seen = await req("GET", `${M}/tags/picture?name=release/${uuid(1)}`);
    expect([seen.status, seen.headers["content-type"], seen.headers["x-content-type-options"]]).toEqual([200, "image/png", "nosniff"]);
    const chosen = await req("POST", `${M}/tags/albums/${bus.id}`, { release: uuid(1), parts: ["cover"] });
    expect(chosen.status).toBe(200);
    expect((await req("GET", `${M}/albums/${chosen.json.album}`)).json.album).toMatchObject({ title: "Night Bus", year: null, tint: "#7a3fb0" });
    expect((await req("POST", `${M}/tags/albums/${bus.id}`, { release: uuid(2), parts: ["cover"] })).status).toBe(404);
    expect((await req("POST", `${M}/tags/albums/${bus.id}`, { release: "../x", parts: ["year"] })).status).toBe(400);
  });
  it("does not keep a phone waiting while MusicBrainz takes its time", async () => {
    const bus = (await albums()).find((a) => a.title === "Night Bus")!;
    const at = `${M}/tags/albums/${bus.id}?title=Long%20Way&artist=Hale`;
    forget();
    // Asked before with these names, and still kept.
    expect((await req("GET", at)).json).toMatchObject({ more: false, choices: [{ release: uuid(1) }] });
    const other = `${M}/tags/albums/${bus.id}?title=Night%20Bus&artist=Kwame`;
    asked = [];
    slow = 900;
    try {
      const since = Date.now();
      const [first, same] = await Promise.all([req("GET", other), req("GET", other)]);
      expect(Date.now() - since).toBeLessThan(2_500);
      expect([first.status, same.status, first.json.more, first.json.choices]).toEqual([200, 200, true, []]);
      let now = first;
      for (let n = 0; now.json.more && n < 10; n++) now = await req("GET", other);
      expect(now.json).toMatchObject({ more: false, choices: [{ release: uuid(2) }] });
      // Three times asked here, once there.
      expect(asked.map((a) => a.url).filter((u) => u.startsWith("/ws/release/?"))).toHaveLength(1);
      expect(asked.map((a) => a.url).filter((u) => u.startsWith(`/ws/release/${uuid(2)}`))).toHaveLength(1);
    } finally {
      slow = 0;
    }
  });
  it("answers a person before it goes on with the library", async () => {
    forget();
    asked = [];
    slow = 30;
    try {
      await Promise.all([findReleases([{ title: "A", artist: "X" }], 1, 1), releaseOf(uuid(3)), releaseOf(uuid(2)), releaseOf(uuid(1), true)]);
    } finally {
      slow = 0;
    }
    expect(asked.slice(0, 4).map((a) => a.url.slice(0, 24))).toEqual(["/ws/release/?query=relea", `/ws/release/${uuid(1)}`, `/ws/release/${uuid(3)}`, `/ws/release/${uuid(2)}`].map((u) => u.slice(0, 24)));
  });
  it("waits when it asked too often, says for how long, and goes on by itself", async () => {
    const bus = (await albums()).find((a) => a.title === "Night Bus")!;
    const at = `${M}/tags/albums/${bus.id}?title=Night%20Bus&artist=KWAME`;
    forget();
    asked = [];
    refuses = 2;
    services.again = 1_200;
    try {
      const since = Date.now();
      const library = releaseOf(uuid(3));
      let now = await req("GET", at);
      expect(now.json).toMatchObject({ more: true, waits: expect.any(Number), choices: [] });
      expect(now.json.waits).toBeGreaterThan(0);
      for (let n = 0; now.json.more && n < 10; n++) now = await req("GET", at);
      expect(now.json).toMatchObject({ more: false, waits: 0, choices: [{ release: uuid(2) }] });
      expect((await library)?.title).toBe("Third");
      // Nothing was asked while it was shut: 1.2 and 2.4 seconds.
      expect(Date.now() - since).toBeGreaterThan(3_500);
      expect(asked.filter((a) => a.url.startsWith("/ws/"))).toHaveLength(5);
    } finally {
      services.again = 1;
      refuses = 0;
    }
  }, 20_000);
  it("says so when nobody answers, and asks again the next time", async () => {
    const bus = (await albums()).find((a) => a.title === "Night Bus")!;
    const at = `${M}/tags/albums/${bus.id}?title=Third&artist=Marisol`;
    forget();
    down = true;
    const away = await req("GET", at);
    down = false;
    expect([away.status, away.json.error]).toEqual([502, "MusicBrainz takes no more questions for the moment. Try again in a few minutes."]);
    expect((await req("GET", at)).json).toMatchObject({ more: false, choices: [{ release: uuid(3) }] });
  });
  it("gives everything to a container that was set up anew", async () => {
    shelf.lend([]);
    shelf.db.exec("delete from found; delete from facts where name = 'fixes'");
    shelf.arrange();
    expect((await albums()).map((a) => a.title)).toContain("Hale - Long Way");
    wake();
    await sweepTags();
    expect((await albums()).find((a) => a.title === "Long Way")).toMatchObject({ year: 2009, tint: "#7a3fb0" });
  });
  it("says when MusicBrainz is away, and goes on later", async () => {
    for (const [n, [t, f]] of ([["Uno", 200], ["Dos", 300], ["Tres", 400]] as const).entries()) put(`Third/${n + 1}.mp3`, { TIT2: t, TPE1: "Marisol", TPE2: "Marisol", TALB: "Third", TRCK: String(n + 1) }, f);
    await look({ root, shelf, covers: new Covers({ folder: path.join(base, "covers") }) });
    before = files();
    forget();
    down = true;
    wake();
    await sweepTags();
    expect((await req("GET", `${M}/tags`)).json).toMatchObject({ busy: false, trouble: expect.stringMatching(/^MusicBrainz takes no more questions/) });
    down = false;
    wake();
    await sweepTags();
    expect((await req("GET", `${M}/tags`)).json.trouble).toBeNull();
    expect((await albums()).find((a) => a.title === "Third")).toMatchObject({ year: 2001 });
  });
  it("stops at once when Music is switched off, also in the middle", async () => {
    for (const n of [1, 2, 3, 4, 5, 6]) put(`More${n}/1.mp3`, { TIT2: `T${n}`, TPE1: `Band ${n}`, TPE2: `Band ${n}`, TALB: `Album ${n}`, TRCK: "1" }, 90);
    await look({ root, shelf, covers: new Covers({ folder: path.join(base, "covers") }) });
    before = files();
    forget();
    asked = [];
    slow = 60;
    wake();
    const going = sweepTags();
    while (!asked.length) await new Promise((r) => setTimeout(r, 5));
    const was = await settingOf("music");
    expect((await req("PUT", M, { on: false })).status).toBe(200);
    const then = asked.length;
    await going;
    slow = 0;
    // The album it was at may finish its question.
    expect(asked.length - then).toBeLessThanOrEqual(2);
    expect(new Set(asked.flatMap((a) => /Album\D*(\d)/.exec(decodeURIComponent(a.url))?.[1] ?? [])).size).toBe(1);
    await req("PUT", M, { on: true, who: "chosen", people: was!.people });
    wake();
    await sweepTags();
    expect((await req("GET", `${M}/tags`)).json).toMatchObject({ trouble: null, missed: expect.any(Number) });
  });
  it("leaves alone what an admin chose while it was looking", async () => {
    for (const [n, [t, f]] of ([["Uno", 200], ["Dos", 300], ["Tres", 400]] as const).entries()) put(`Again/${n + 1}.mp3`, { TIT2: t, TPE1: "Marisol", TPE2: "Marisol", TALB: "Third", TRCK: String(n + 1), TCON: "Jazz", TPOS: "3" }, f + 60);
    for (const [n, [t, f]] of ([["Mile", 200], ["Porch", 300], ["Rain", 400]] as const).entries()) put(`By hand/${n + 1}.mp3`, { TIT2: t, TPE1: "Hale", TPE2: "Hale", TALB: "Long Way (Live)", TRCK: String(n + 1) }, f);
    await look({ root, shelf, covers: new Covers({ folder: path.join(base, "covers") }) });
    before = files();
    const mine = (await albums()).find((a) => a.title === "Long Way (Live)")!;
    forget();
    asked = [];
    slow = 150;
    wake();
    const going = sweepTags();
    while (!asked.some((a) => a.url.includes("Long"))) await new Promise((r) => setTimeout(r, 5));
    const { mark } = await (await fetch(`${config.music!.url}/tags/${mine.id}`, { headers: { authorization: `Bearer ${(await import("../src/addons")).placeOf("music")!.key}` } })).json() as { mark: string };
    // What a person said a moment ago.
    await db.query("insert into music_tags (id, mark, album, song, state, title, artist, found, wants, parts, fixes, did) values ('byhand', $1, $2, 'x', 'in', 'Long Way (Live)', 'Hale', null, '[]', '[]', '[]', '[{\"part\":\"year\",\"songs\":3,\"rows\":[[\"\",\"2001\"]]}]')", [mark, mine.id]);
    await going;
    slow = 0;
    const [row] = await db.query<{ state: string; fixes: unknown[]; found: unknown; picture: unknown }>("select state, fixes, found, picture from music_tags where mark = $1", [mark]);
    expect(row).toMatchObject({ state: "in", fixes: [], found: null, picture: null });
  });
  it("follows no address that leads elsewhere", async () => {
    await expect(pictureOf(`release/${uuid(9)}`, 250)).rejects.toThrow(/does not answer/);
    expect(await pictureOf("../../etc", 250)).toBeNull();
    expect(releaseIn({ id: "x", title: "y" })).toBeNull();
    expect(releaseIn(null)).toBeNull();
  });
  it("takes all of it back and never touched a file", async () => {
    expect((await req("POST", `${M}/tags/undo`, {})).json).toMatchObject({ on: false, waits: 0, filled: 0, missed: 0 });
    expect((await albums()).map((a) => a.title).filter((t) => !/^Album|Live/.test(t)).sort()).toEqual(["At home", "Full", "Hale - Long Way", "Night Bus", "Third"]);
    expect((await albums()).find((a) => a.title === "Night Bus")).toMatchObject({ cover: null, year: null });
    expect(files()).toEqual(before);
  });
});
