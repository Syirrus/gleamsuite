import "./own-data";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AnonymizerState, FileLook } from "@gleamsuite/core";
import type { RunState } from "@gleamsuite/core/agent";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { docStateFromMarkdown } from "../src/docState";

/*
 * With the anonymizer on, nothing the person hid and nothing they have not looked at may reach the AI service. The
 * stand-in for that service writes down every byte it gets.
 */

const heard: string[] = [];
const searches: string[] = [];
/** What the stand-in answers next: text, or tool calls. Then it says "Done." */
let answers: ((messages: { role: string; content: string }[]) => { text?: string | string[]; calls?: [string, object][] })[] = [];
let server: Server;
let app: FastifyInstance;
let cookie = "";
let port = 0;

const send = (res: ServerResponse, delta: object, more: object = {}) => res.write(`data: ${JSON.stringify({ choices: [{ delta, ...more }] })}\n\n`);
const req = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, as = cookie) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.body, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
const signIn = async (name: string) => {
  await db.query("insert into users (id, email, name, password_hash, quota_bytes, is_admin) select $1, $1 || '@example.com', $1, password_hash, quota_bytes, false from users where email = 'ann@example.com' on conflict do nothing", [name]);
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${name}@example.com`, password: "correct horse battery" } });
  return res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
};
const makeDoc = async (name: string, markdown: string) => {
  const made = await req("POST", "/files", { kind: "doc", name, state: await docStateFromMarkdown(markdown) });
  expect(made.status, made.body).toBeLessThan(300);
  return (made.json.file ?? made.json).id as string;
};
const look = async (id: string) => (await req("POST", "/anonymizer/look", { id })).json as FileLook;
const looked = async (id: string, kept: string[] = []) => {
  const { mark } = await look(id);
  const r = await req("POST", "/anonymizer/looked", { id, mark, kept });
  expect(r.status, r.body).toBe(200);
};
const hide = (...words: [string, string][]) => req("POST", "/anonymizer/words", { words: words.map(([text, kind]) => ({ text, kind })) });
/** One step of the Drive assistant, as text of the stream it answers with. */
const step = (body: object) => req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", messages: [{ role: "user", content: "Hello" }], ...body });
const events = (body: string) => body.split("\n\n").flatMap((l) => (l.startsWith("data: {") ? [JSON.parse(l.slice(6)) as { type: string; text?: string; call?: { name: string; arguments: Record<string, unknown> } }] : []));
const textOf = (body: string) => events(body).flatMap((e) => (e.type === "delta" ? [e.text] : [])).join("");
const all = () => heard.join("\n");

let keys = 0;
const run = async (instruction: string, more: object = {}) => {
  const r = await req("POST", "/ai/runs", {
    key: `anonymizer-${++keys}`, folderId: null, title: "Re:Search", page: true, quick: false, instruction, answering: null, turns: [], used: 0, refs: [], alsoScans: [], web: false, webChoice: false, discover: false, depth: "quick",
    verdicts: [], allowed: [], handed: null, autoApply: false, research: null, keep: true, brought: [], person: { language: "en", zone: "Europe/Berlin", miles: false }, ...more,
  });
  expect(r.status, r.body).toBe(200);
  for (const end = Date.now() + 12_000; ; ) {
    const [row] = await db.query<{ view: RunState; phase: string }>("select view, phase from ai_runs where id = $1", [r.json.id]);
    if (row?.phase === "ended") return row.view;
    if (Date.now() > end) throw new Error("the run did not end");
    await new Promise((r) => setTimeout(r, 25));
  }
};

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.url!.startsWith("/search")) {
      searches.push(new URL(q.url!, "http://x").searchParams.get("q")!);
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "Leases", url: "https://leases.example/", content: "About leases.", engine: "x" }] }));
    }
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    heard.push(raw);
    const { messages } = JSON.parse(raw) as { messages: { role: string; content: string }[] };
    const { text = "Done.", calls } = answers.shift()?.(messages) ?? {};
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (!calls) for (const t of [text].flat()) send(res, { content: t });
    if (calls) send(res, { tool_calls: calls.map(([name, args], index) => ({ index, id: `c${heard.length}_${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) });
    send(res, {}, { finish_reason: calls ? "tool_calls" : "stop" });
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const made = await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Ann", email: "ann@example.com", password: "correct horse battery" } });
  cookie = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  // A model named like this is on the internet, whatever its address.
  expect((await req("PUT", "/settings/ai", { provider: "custom", model: "m:cloud", baseUrl: `http://127.0.0.1:${port}/v1` })).status).toBe(200);
});
beforeEach(() => {
  heard.length = 0;
  answers = [];
});
afterAll(async () => {
  await app.close();
  server.close();
});

describe("on and off", () => {
  it("is on for a service outside the network, and off for one inside, until the person says otherwise", async () => {
    const state = async () => (await req("GET", "/anonymizer")).json as AnonymizerState;
    expect(await state()).toMatchObject({ on: true, set: "auto", outside: true, words: [] });
    expect((await req("GET", "/ai/config")).json.anonymizer).toEqual({ on: true, set: "auto" });
    expect((await req("PUT", "/anonymizer", { set: "off" })).json).toMatchObject({ on: false, set: "off" });
    // Moved to a model inside the network and back, "off" is not carried over to the outside.
    await req("PUT", "/settings/ai", { provider: "custom", model: "m", baseUrl: `http://127.0.0.1:${port}/v1` });
    expect(await state()).toMatchObject({ on: false, set: "auto", outside: false });
    await req("PUT", "/settings/ai", { provider: "custom", model: "m:cloud", baseUrl: `http://127.0.0.1:${port}/v1` });
    expect(await state()).toMatchObject({ on: true, set: "auto", outside: true });
  });
  it("keeps the number of a word that was taken off the list, and never gives it to another", async () => {
    const as = await signIn("numbers");
    const words = async (r: Promise<{ json: { words: { id: string; text: string; kind: string; n: number }[] } }>) => (await r).json.words.map((w) => `${w.text}:${w.kind}:${w.n}`);
    const add = (text: string, kind: string) => req("POST", "/anonymizer/words", { words: [{ text, kind }] }, as);
    expect(await words(add("Maria Keller", "person"))).toEqual(["Maria Keller:person:1"]);
    const { words: now } = (await add("Bob Stone", "person")).json;
    await req("DELETE", `/anonymizer/words/${now[0].id}`, undefined, as);
    expect(await words(add("Eve Moor", "person"))).toEqual(["Bob Stone:person:2", "Eve Moor:person:3"]);
    expect(await words(add("maria keller", "person"))).toEqual(["maria keller:person:1", "Bob Stone:person:2", "Eve Moor:person:3"]);
    // Nobody else can take a word off, or see it.
    await req("DELETE", `/anonymizer/words/${now[0].id}`);
    expect((await req("GET", "/anonymizer", undefined, as)).json.words).toHaveLength(3);
    expect((await req("GET", "/anonymizer")).json.words).toHaveLength(0);
  });
});

describe("what reaches the AI service", () => {
  beforeAll(async () => void (await hide(["Maria Keller", "person"], ["Acme Widgets", "company"])));

  it("gets labels for hidden words, and the person gets the words back", async () => {
    answers = [() => ({ text: ["Dear [Per", "son 1], [Company 1", "] thanks you. [Person 1]"] })];
    const r = await step({ messages: [{ role: "user", content: "Write to Maria Keller of ACME Widgets. Ms Keller's number is +49 30 1234567." }] });
    expect(all()).not.toMatch(/Keller|Maria|acme|1234567/i);
    // Written in another way it has a label of its own, so that it comes back as it was.
    expect(all()).toContain("[Person 1] of [Company 1.1]");
    expect(all()).toContain("[Phone 1]");
    expect(textOf(r.body)).toBe("Dear Maria Keller, Acme Widgets thanks you. Maria Keller");
    // The number was hidden without asking, from then on.
    expect((await req("GET", "/anonymizer")).json.words.map((w: { text: string }) => w.text)).toContain("+49 30 1234567");
  });
  it("covers the conversation, tool calls, the system message and names of files it was not asked about", async () => {
    answers = [() => ({ calls: [["create_document", { name: "Letter to [Person 1]", content: "Dear [Person 1]" }]] })];
    const r = await step({
      context: "#1 Lease Maria Keller.pdf\n#2 Divorce Peter Hoffmann.pdf\n#3 Budget",
      messages: [
        { role: "user", content: "Who is Maria Keller?" },
        { role: "assistant", content: "Maria Keller works at Acme Widgets.", toolCalls: [{ id: "a", name: "find_items", arguments: { text: "Maria Keller" } }] },
        { role: "tool", toolCallId: "a", name: "find_items", content: "Items with \"Maria Keller\": #1 Lease Maria Keller.pdf, #2 Divorce Peter Hoffmann.pdf" },
        { role: "user", content: "Write to them" },
      ],
    });
    expect(all()).not.toMatch(/Keller|Hoffmann|Acme/i);
    expect(all()).toContain("Budget");
    expect(events(r.body).find((e) => e.type === "tool_call")!.call!.arguments).toEqual({ name: "Letter to Maria Keller", content: "Dear Maria Keller" });
  });
  it("does not put hidden words into a search of the web", async () => {
    await req("PUT", "/settings/ai/web", { url: `http://127.0.0.1:${port}`, enabled: true });
    answers = [() => ({ calls: [["search_web", { query: "[Person 1] lease law" }]] })];
    const r = await step({ web: true, messages: [{ role: "user", content: "Search for Maria Keller" }] });
    expect(JSON.stringify(events(r.body).find((e) => e.type === "tool_call")!.call!.arguments)).not.toMatch(/Keller|Person 1/);
    const direct = await req("POST", "/ai/search", { query: "Maria Keller lease law" });
    expect(direct.status, direct.body).toBe(200);
    expect(searches.at(-1)).toBe("lease law");
    expect((await req("POST", "/ai/search", { query: "Maria Keller" })).status).toBe(400);
  });
  it("covers a single task as well", async () => {
    answers = [() => ({ text: "[Person 1] wrote." })];
    const r = await req("POST", "/ai/complete", { task: "docs.rewrite", input: { instruction: "Shorter", selection: "Maria Keller wrote a long letter." } });
    expect(r.status, r.body).toBe(200);
    expect(all()).not.toMatch(/Keller/);
    expect(textOf(r.body)).toBe("Maria Keller wrote.");
  });
  it("sends everything as it is when it is off", async () => {
    await req("PUT", "/anonymizer", { set: "off" });
    await step({ messages: [{ role: "user", content: "Write to Maria Keller" }] });
    expect(all()).toContain("Maria Keller");
    await req("PUT", "/anonymizer", { set: "auto" });
  });
});

describe("files", () => {
  it("stay here until they were looked through as they are now", async () => {
    const id = await makeDoc("Lease", "# Lease\n\nThe tenant Greta Lindqvist pays 900 euros.\n\nCall 030 9988776.");
    const read = async () => (await req("POST", "/ai/read", { ids: [id] })).json.files[0] as { text: string; held?: string };
    expect(await read()).toMatchObject({ text: "", held: "new" });
    expect((await req("POST", "/ai/references", { ids: [id] })).json.files[0]).toMatchObject({ held: "new", readable: false, words: 0 });
    await step({ references: [id], messages: [{ role: "user", content: "What is the rent?" }] });
    expect(all()).not.toMatch(/Lindqvist|900 euros/);
    expect(all()).toContain("have not looked through this file yet");

    const seen = await look(id);
    expect(seen).toMatchObject({ state: "new", name: "Lease" });
    expect(seen.blocks.map((b) => b.text)).toEqual(["Lease", "Lease", "The tenant Greta Lindqvist pays 900 euros.", "Call 030 9988776."]);
    await hide(["Greta Lindqvist", "person"]);
    await looked(id);
    expect((await read()).text).toContain("Greta Lindqvist");
    heard.length = 0;
    await step({ references: [id], messages: [{ role: "user", content: "What is the rent?" }] });
    expect(all()).toContain("900 euros");
    // The phone number was sure to be private, so it was hidden along the way.
    expect(all()).not.toMatch(/Lindqvist|Greta|9988776/);
    expect((await req("POST", "/anonymizer/files", { ids: [id] })).json.files).toEqual({ [id]: "ready" });
  });
  it("have to be looked at again after a change, and what is new is marked", async () => {
    const id = (await req("POST", "/files", { kind: "doc", name: "Minutes", state: await docStateFromMarkdown("First.\n\nSecond.") })).json;
    const fileId = (id.file ?? id).id as string;
    await looked(fileId);
    await db.query("update files set name = 'Minutes with Olga Petrova', updated_at = now() + interval '1 second' where id = $1", [fileId]);
    expect((await req("POST", "/ai/read", { ids: [fileId] })).json.files[0]).toMatchObject({ held: "changed", text: "" });
    const again = await look(fileId);
    expect(again.state).toBe("changed");
    expect(again.blocks.filter((b) => b.fresh).map((b) => b.text)).toEqual(["Minutes with Olga Petrova"]);
    expect((await req("POST", "/anonymizer/files", { ids: [fileId] })).json.files).toEqual({ [fileId]: "changed" });
    // Said to be looked at, but as it was before.
    expect((await req("POST", "/anonymizer/looked", { id: fileId, mark: "0".repeat(64), kept: [] })).status).toBe(409);
  });
  it("cannot be looked through by somebody who may not open them", async () => {
    const id = await makeDoc("Secret", "Nothing.");
    const other = await signIn("other");
    expect((await req("POST", "/anonymizer/look", { id }, other)).status).toBeGreaterThanOrEqual(403);
    const { mark } = await look(id);
    expect((await req("POST", "/anonymizer/looked", { id, mark, kept: [] }, other)).status).toBeGreaterThanOrEqual(403);
  });
  it("are forgotten with the file", async () => {
    const id = await makeDoc("Gone soon", "Nothing.");
    await looked(id);
    await db.query("delete from files where id = $1", [id]);
    expect(await db.query("select 1 from file_checks where file_id = $1", [id])).toHaveLength(0);
  });
  it("that are open are held back only for a new likely name, and the answer says which file", async () => {
    const id = await makeDoc("Plan", "Meeting on Monday.");
    const ask = () => step({ module: "docs", fileId: id, context: "[1] Meeting on Monday.", messages: [{ role: "user", content: "Tidy this up" }] });
    const first = await ask();
    expect(first.status).toBe(409);
    expect(first.json.look).toEqual([{ id, name: "Plan", state: "new" }]);
    await looked(id);
    expect((await ask()).status).toBe(200);
    await db.query("update files set name = 'Plan B' where id = $1", [id]);
    expect((await ask()).status).toBe(200);
    await db.query("update files set name = 'Plan with Olga Petrova' where id = $1", [id]);
    expect(await ask()).toMatchObject({ status: 409, json: { look: [{ id, state: "changed" }] } });
    // Let stand, it is not asked about again.
    await looked(id, ["Olga Petrova"]);
    expect((await ask()).status).toBe(200);
    expect((await req("POST", "/ai/complete", { task: "docs.rewrite", fileId: await makeDoc("Other", "Text"), input: { instruction: "Shorter", selection: "Text" } })).status).toBe(409);
  });
  it("keep their pictures, comments and what they record inside to themselves", async () => {
    const id = await makeDoc("Annual", "Text");
    expect((await req("POST", "/ai/history", { id, what: "comments" })).status).toBe(403);
    expect((await req("POST", "/ai/look", { id, image: `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64")}` })).status).toBeGreaterThanOrEqual(400);
    expect(heard).toHaveLength(0);
  });
});

describe("a request the server works on", () => {
  beforeAll(async () => void (await req("PUT", "/settings/ai/mode", { serverRuns: true })));

  it("names what was left out, with the way to look through it", async () => {
    const id = await makeDoc("Offer", "Offer for Henrik Solberg, 12,000 euros.");
    const listed = (await req("GET", "/drive/tree")).json.items as { id: string }[];
    const n = listed.findIndex((i) => i.id === id);
    expect(n).toBeGreaterThanOrEqual(0);
    answers = [
      (m) => {
        const line = /#(\d+)[^\n]*Offer/.exec(m.map((x) => x.content).join("\n"));
        return { calls: [["read_items", { items: [Number(line?.[1] ?? 1)] }]] };
      },
      () => ({ text: "The offer was left out." }),
    ];
    const view = await run("What does the file Offer say?");
    expect(all()).not.toMatch(/Solberg|12,000/);
    expect(view.notices).toMatchObject([{ kind: "warn", look: [{ id, name: "Offer", state: "new" }] }]);
    expect(view.notices[0]!.text).toBe("“Offer” was left out: you have not looked through it yet.");
  });
  it("finds nothing in saved passages of files that were not looked through", async () => {
    const id = await makeDoc("Study", "Henrik Solberg measured 77 volts.");
    const made = await req("POST", "/research", { ask: "Volts" });
    const research = (made.json.research ?? made.json).id as string;
    await db.query("insert into research_sources (id, research_id, kind, url, title, text, size, file_id, hash) values ('src1', $1, 'file', null, 'Study', 'Henrik Solberg measured 77 volts.', 40, $2, 'x')", [research, id]);
    const find = async () => {
      const r = await req("POST", "/research/passages", { own: research, ask: "Who measured volts?", chars: 2_000 });
      expect(r.status, r.body).toBe(200);
      return r.body;
    };
    expect(await find()).not.toContain("77 volts");
    await looked(id);
    expect(await find()).toContain("77 volts");
  });
});

describe("other models", () => {
  it("are offered by the admin and chosen by each person, and the anonymizer follows", async () => {
    const r = await req("POST", "/settings/ai/models", { name: "Home", provider: "custom", model: "home", baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "sk-secret" });
    expect(r.status, r.body).toBe(200);
    expect(r.body).not.toContain("sk-secret");
    expect(r.json.models[0]).toMatchObject({ name: "Home", local: true, hasApiKey: true });
    const { id } = r.json as { id: string };
    const as = await signIn("chooser");
    expect((await req("POST", "/settings/ai/models", { provider: "custom", model: "x", baseUrl: "http://x" }, as)).status).toBe(403);
    const before = (await req("GET", "/ai/config", undefined, as)).json;
    expect(before).toMatchObject({ model: "m:cloud", chosen: null, anonymizer: { on: true }, models: [{ id: null, name: "m:cloud", local: false }, { id, name: "Home", local: true }] });
    expect((await req("PUT", "/anonymizer", { set: "off" }, as)).json.on).toBe(false);
    expect((await req("PUT", "/ai/model", { id }, as)).json).toMatchObject({ model: "home", chosen: id, baseUrl: null, anonymizer: { on: false, set: "auto" } });
    await req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", messages: [{ role: "user", content: "Hello" }] }, as);
    expect(JSON.parse(heard.at(-1)!).model).toBe("home");
    // A request goes on with the model it began with, but not outside once the person chose one inside.
    await req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", model: null, messages: [{ role: "user", content: "Hello" }] }, as);
    expect(JSON.parse(heard.at(-1)!).model).toBe("home");
    // Back outside, it is on again although it was switched off before.
    expect((await req("PUT", "/ai/model", { id: null }, as)).json).toMatchObject({ chosen: null, anonymizer: { on: true, set: "auto" } });
    await req("PUT", "/ai/model", { id }, as);
    expect((await req("PUT", "/ai/model", { id: "nope" }, as)).status).toBe(404);
    expect((await req("DELETE", `/settings/ai/models/${id}`)).json.models).toEqual([]);
    expect((await req("GET", "/ai/config", undefined, as)).json).toMatchObject({ model: "m:cloud", chosen: null, models: [{ id: null, name: "m:cloud", by: "Own service" }], anonymizer: { on: true } });
  });
});
