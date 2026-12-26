import "./own-data";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createCanvas } from "@napi-rs/canvas";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NAMES_SYSTEM, PHOTO_SYSTEM, type AIReferences, type FileLook, type FileRead, type ScanProgress } from "@gleamsuite/core";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { barsPdf } from "./bars-pdf";

/*
 * With the anonymizer on, scans and photos are read by a model on the person's own network, and only what they looked
 * through in that text goes to the service outside. The stand-in for both writes down what each of them gets.
 */

const heard: { model: string; raw: string }[] = [];
/** What the model on the own network does next with a page. */
let onPage: () => Promise<string> | string = () => "";
let onPhoto = () => "";
let onNames = () => "none";
let away = false;
/** Whether it sees anything. */
let sees = true;
/** Where it sends pictures on to, instead of looking at them itself. */
let onwards = "";
let server: Server;
let app: FastifyInstance;
let cookie = "";
let base = "";
let pages = 0;

const req = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.body, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
const add = async (name: string, bytes: Buffer, mime: string) => {
  const { uploadId, chunkSize, chunks } = (await req("POST", "/uploads", { name, size: bytes.length, mime })).json;
  for (let i = 0; i < chunks; i++) await app.inject({ method: "PUT", url: `/api/uploads/${uploadId}/chunks/${i}`, headers: { cookie, "content-type": "application/octet-stream" }, payload: bytes.subarray(i * chunkSize, (i + 1) * chunkSize) });
  const made = await req("POST", `/uploads/${uploadId}/complete`);
  expect(made.status, made.body).toBeLessThan(300);
  return made.json.file.id as string;
};
const photo = (name: string, shade = "#777") => {
  const c = createCanvas(120, 80);
  c.getContext("2d").fillStyle = shade;
  c.getContext("2d").fillRect(0, 0, 60, 80);
  return add(name, c.toBuffer("image/jpeg"), "image/jpeg");
};
const look = async (id: string) => (await req("POST", "/anonymizer/look", { id })).json as FileLook;
const looked = async (id: string, kept: string[] = []) => expect((await req("POST", "/anonymizer/looked", { id, mark: (await look(id)).mark, kept })).status).toBe(200);
const scan = async (id: string, how: object = {}) => ((await req("POST", "/ai/scans", { ids: [id], ...how })).json.files as { scan: ScanProgress | null }[])[0]!.scan;
const until = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 300; i++) {
    if (await done()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("it did not come to that");
};
const read = (id: string) => until(async () => (await scan(id))?.state === "done");
const info = async (id: string) => ((await req("POST", "/ai/references", { ids: [id] })).json as AIReferences).files[0]!;
const ask = (id: string) => req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", onlyAdded: true, open: false, references: [id], messages: [{ role: "user", content: "What does it say?" }] });
const outside = () => heard.filter((h) => h.model === "m:cloud").map((h) => h.raw).join("\n");
const hide = (...words: [string, string][]) => req("POST", "/anonymizer/words", { words: words.map(([text, kind]) => ({ text, kind })) });

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    const { messages, model } = JSON.parse(raw) as { model: string; messages: unknown[] };
    heard.push({ model, raw });
    const all = JSON.stringify(messages);
    if (model === "eyes" && away) return void res.writeHead(500).end("{}");
    if (model === "eyes" && onwards && /image_url/.test(raw)) return void res.writeHead(307, { location: onwards }).end();
    const text =
      all.includes("What colour is this square") ? (sees || model === "m:cloud" ? "Red" : "I see no picture.")
      : model === "m:cloud" ? (raw.includes("image_url") ? await onPage() : "Done.")
      : all.includes(NAMES_SYSTEM) ? onNames()
      : all.includes(PHOTO_SYSTEM) ? onPhoto()
      : (pages++, await onPage());
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  app = await buildApp();
  const made = await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Ann", email: "ann@example.com", password: "correct horse battery" } });
  cookie = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  // A model named like this is on the internet, whatever its address.
  expect((await req("PUT", "/settings/ai", { provider: "custom", model: "m:cloud", baseUrl: base })).status).toBe(200);
});
beforeEach(() => {
  heard.length = 0;
  pages = 0;
  onPage = () => `Page ${pages} of the contract`;
  onNames = () => "none";
});
afterAll(async () => {
  await app.close();
  server.close();
});

describe("without a model on the own network that sees", () => {
  it("scans and photos stay here, and nothing is asked of the service outside", async () => {
    const [pic, pdf] = [await photo("Letter.jpg"), await add("Scan.pdf", barsPdf([2, 3]), "application/pdf")];
    expect((await req("GET", "/anonymizer")).json).toMatchObject({ on: true, reads: false });
    expect(await look(pic)).toMatchObject({ state: "cannot", photo: true, blocks: [] });
    expect(await look(pdf)).toMatchObject({ state: "cannot", why: "scan", blocks: [] });
    for (const id of [pic, pdf]) {
      expect(await info(id)).toMatchObject({ held: "cannot", readable: false });
      await scan(id);
      await until(async () => (await scan(id))?.problem === "covered");
      await ask(id);
    }
    expect(outside()).not.toMatch(/image_url|base64/);
    expect(heard.every((h) => h.model === "m:cloud")).toBe(true);
  });

  it("nor with one that turns out to be blind", async () => {
    const r = await req("POST", "/settings/ai/models", { name: "Home", provider: "custom", model: "eyes", baseUrl: base });
    expect(r.status, r.body).toBe(200);
    // Nobody knows yet whether it sees.
    expect((await req("GET", "/anonymizer")).json.reads).toBe(true);
    sees = false;
    const id = await photo("Dark.jpg", "#111");
    expect(await info(id)).toMatchObject({ held: "new", photo: true });
    await scan(id);
    await until(async () => (await scan(id))?.problem === "covered");
    expect(await info(id)).toMatchObject({ held: "cannot", picture: true });
    expect(outside()).toBe("");
    // It is another one now, with eyes.
    await req("DELETE", `/settings/ai/models/${r.json.id}`);
    sees = true;
    expect((await req("POST", "/settings/ai/models", { name: "Eyes", provider: "custom", model: "eyes", baseUrl: `${base}/` })).status).toBe(200);
  });
});

describe("a photo", () => {
  let id = "";
  it("is read on the own network, with what may be private in it", async () => {
    onPhoto = () => "Photo: A letter on a wooden table.\nDear Henrik Solberg,\nyour contract with Nordlicht ends in May.\nCall 0151 23456789.";
    onNames = () => "person | Henrik Solberg\n- company: Nordlicht\nperson | Somebody Else\nnonsense";
    id = await photo("Letter 2.jpg", "#a33");
    expect(await look(id)).toMatchObject({ state: "new", photo: true, blocks: [], scan: { total: 1, done: 0, whole: true } });
    await read(id);
    const l = await look(id);
    expect(l).toMatchObject({ state: "new", photo: true, scan: { state: "done" } });
    expect(l.blocks.map((b) => b.text)).toEqual(["Letter 2.jpg", "Photo: A letter on a wooden table.", "Dear Henrik Solberg,", "your contract with Nordlicht ends in May.", "Call 0151 23456789."]);
    // What does not stand in the text is not a suggestion.
    expect(l.spotted).toEqual([{ text: "Henrik Solberg", kind: "person" }, { text: "Nordlicht", kind: "company" }]);
    expect(heard.length).toBeGreaterThan(1);
    expect(heard.every((h) => h.model === "eyes")).toBe(true);
  });

  it("stays here until the person looked through its text", async () => {
    expect(await info(id)).toMatchObject({ held: "new", photo: true, readable: false });
    await ask(id);
    expect(outside()).toContain("Letter 2.jpg");
    expect(outside()).not.toMatch(/Henrik|Nordlicht|wooden|image_url/);
    const image = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64")}`;
    const said = await req("POST", "/ai/look", { id, image });
    expect(said.status).toBe(403);
    expect(said.body).not.toMatch(/Henrik|wooden/);
  });

  it("goes as text with labels after that, never as a picture", async () => {
    await hide(["Henrik Solberg", "person"], ["Nordlicht", "company"]);
    await looked(id);
    expect(await info(id)).toMatchObject({ photo: true, readable: true });
    expect(await info(id)).not.toHaveProperty("picture");
    await req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", onlyAdded: true, open: false, references: [id], photos: [id], messages: [{ role: "user", content: "What does it say?", images: ["data:image/jpeg;base64,AAAA"] }] });
    await ask(id);
    const out = outside();
    expect(out).toMatch(/Dear \[Person \d\],/);
    expect(out).toMatch(/contract with \[Company \d\] ends/);
    expect(out).toContain("wooden table");
    expect(out).not.toMatch(/Henrik|Nordlicht|23456789|image_url|base64/);
    const { files } = (await req("POST", "/ai/read", { ids: [id] })).json as { files: FileRead[] };
    expect(files[0]).toMatchObject({ readable: true, photo: true });
    expect((await req("POST", "/ai/look", { id, image: "data:image/jpeg;base64,AAAA" })).json.text).toContain("wooden table");
  });

  it("goes as the picture again once the anonymizer is off", async () => {
    await req("PUT", "/anonymizer", { set: "off" });
    expect(await info(id)).toMatchObject({ picture: true });
    await req("PUT", "/anonymizer", { set: "auto" });
  });
});

describe("a scan", () => {
  it("can be looked through before all of it is read, and stays that way", async () => {
    let go = () => {};
    const slow = new Promise<void>((r) => (go = r));
    onPage = async () => {
      if (pages > 1) await slow;
      return `Page ${pages}: rent for Olga Petrova`;
    };
    onNames = () => "person | Olga Petrova";
    const id = await add("Lease.pdf", barsPdf([2, 3, 4]), "application/pdf");
    await until(async () => (await scan(id))?.done === 1);
    expect(await info(id)).toMatchObject({ held: "new", scan: { done: 1, total: 3 } });
    await scan(id, { stop: true });
    const l = await look(id);
    expect(l).toMatchObject({ state: "new", unread: "2-3", spotted: [{ text: "Olga Petrova" }], scan: { done: 1, whole: true } });
    await hide(["Olga Petrova", "person"]);
    await looked(id);
    // The page that was at the model just then does not change what they saw.
    go();
    await new Promise((r) => setTimeout(r, 300));
    expect(await look(id)).toMatchObject({ state: "ready", scan: { enough: true } });
    expect(await info(id)).toMatchObject({ readable: true, scan: { done: 1, total: 3, enough: true } });
    await ask(id);
    expect(outside()).toMatch(/Page 1: rent for \[Person \d\]/);
    expect(outside()).toContain("2-3: pictures or scans that have not been read");
    // The rest, later: it has to be looked at first.
    await read(id);
    expect(await info(id)).toMatchObject({ held: "changed", readable: false });
    expect((await look(id)).blocks.filter((b) => b.fresh).length).toBeGreaterThan(0);
    expect(outside()).not.toContain("Olga");
  });

  it("is not tried over and over when the model does not answer, but again when asked", async () => {
    const id = await add("Away.pdf", barsPdf([5]), "application/pdf");
    away = true;
    await scan(id);
    await until(async () => (await scan(id))?.problem === "away");
    const tries = heard.length;
    for (let i = 0; i < 4; i++) await scan(id);
    await new Promise((r) => setTimeout(r, 200));
    expect(heard.length).toBe(tries);
    away = false;
    expect(await scan(id, { again: true })).not.toHaveProperty("problem");
    await read(id);
    expect((await look(id)).blocks.length).toBeGreaterThan(1);
  });

  it("is started by a list of files only when it is nothing but pictures", async () => {
    const id = await add("Whole.pdf", barsPdf([6]), "application/pdf");
    expect(await scan(id, { whole: true })).toMatchObject({ total: 1, whole: true });
    await read(id);
  });

  it("leaves nothing behind when it is deleted", async () => {
    const id = await photo("Gone.jpg", "#3a3");
    await read(id);
    const [row] = await db.query<{ blob_key: string }>("select blob_key from files where id = $1", [id]);
    const kept = () => db.query("select page from scan_pages where blob_key = $1", [row!.blob_key]);
    expect(await kept()).toHaveLength(1);
    await db.query("update files set trashed_at = now() where id = $1", [id]);
    expect((await req("DELETE", `/files/${id}`)).status).toBeLessThan(300);
    await until(async () => !(await kept()).length);
  });
});

describe("once somebody was told that the pages stay on the network", () => {
  const pictures = (model: string) => heard.filter((h) => h.model === model && /image_url/.test(h.raw) && !/What colour/.test(h.raw)).length;
  /** Holds the model back at the first page until it is let go. */
  const hold = () => {
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    onPage = async () => (await wait, `Page ${pages}`);
    return () => go();
  };

  it("they do, also when somebody else had begun with a model outside", async () => {
    const id = await add("Shared.pdf", barsPdf([2, 3, 4, 5]), "application/pdf");
    await req("POST", "/users", { email: "bob@example.com", name: "Bob", password: "correct horse" });
    const ann = cookie;
    const made = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "bob@example.com", password: "correct horse" } });
    const bob = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const as = async <T,>(who: string, fn: () => Promise<T>) => {
      cookie = who;
      return fn().finally(() => (cookie = ann));
    };
    expect((await req("PUT", `/files/${id}/permissions`, { email: "bob@example.com", role: "viewer" })).status).toBeLessThan(300);
    await as(bob, () => req("PUT", "/anonymizer", { set: "off" }));
    const go = hold();
    await as(bob, () => scan(id));
    await until(() => pictures("m:cloud") === 1);
    await scan(id);
    await as(bob, () => scan(id, { stop: true }));
    go();
    await read(id);
    // The one page that had gone for the other person already, and none after it.
    expect([pictures("m:cloud"), pictures("eyes")]).toEqual([1, 3]);
  });

  it("they do, also when the anonymizer is switched off for something else meanwhile", async () => {
    const id = await add("Own.pdf", barsPdf([2, 3, 4, 6]), "application/pdf");
    const go = hold();
    await scan(id);
    await until(() => pictures("eyes") === 1);
    await req("PUT", "/anonymizer", { set: "off" });
    go();
    await until(async () => (await db.query("select 1 from scan_pages s join files f on f.blob_key = s.blob_key where f.id = $1", [id])).length === 4);
    await req("PUT", "/anonymizer", { set: "auto" });
    expect([pictures("eyes"), pictures("m:cloud")]).toEqual([4, 0]);
  });

  it("they do, also when the model's address sends them on to another machine", async () => {
    let got = 0;
    const other = createServer((q, res) => (got++, q.resume(), res.writeHead(200).end("{}")));
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
    onwards = `http://localhost:${(other.address() as AddressInfo).port}/v1/chat/completions`;
    const id = await add("Onwards.pdf", barsPdf([7]), "application/pdf");
    await scan(id);
    await until(async () => (await scan(id))?.problem === "away");
    onwards = "";
    other.close();
    expect(got).toBe(0);
  });

  it("does not take something huge into memory that is only called a photo", async () => {
    const id = await photo("Huge.jpg", "#33a");
    await db.query("update files set size = $2 where id = $1", [id, 700 * 1024 ** 2]);
    await scan(id);
    await until(async () => (await scan(id))?.problem === "unopened");
    expect(pictures("eyes")).toBe(0);
    await db.query("update files set size = 100 where id = $1", [id]);
  });

  it("says so when something was read while the anonymizer was off", async () => {
    const id = await add("Plain.txt", Buffer.from("Rent for Olga Petrova"), "text/plain");
    expect((await req("POST", "/ai/read", { ids: [id] })).json).not.toHaveProperty("open");
    await req("PUT", "/anonymizer", { set: "off" });
    expect((await req("POST", "/ai/read", { ids: [id] })).json).toMatchObject({ open: true });
    await req("PUT", "/anonymizer", { set: "auto" });
  });
});
