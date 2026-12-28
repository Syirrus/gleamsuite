import "./own-data";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import * as Y from "yjs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DOC_FRAGMENT, MAX_PDF_MB, type AnonymizerState, type FileLook } from "@gleamsuite/core";
import { handoffText, type DrawingStore, type RunState } from "@gleamsuite/core/agent";
import { DocCopy, docTools, readPageSetup } from "@gleamsuite/core/docs";
import { SheetStore, sheetInput, sheetTools } from "@gleamsuite/core/sheets";
import { DEFAULT_MASTER, addSlide, readMaster, readSlides, setMaster, slideTools } from "@gleamsuite/core/slides";
import { isLocalEndpoint } from "../src/aiConfig";
import { readHtml } from "../src/htmlReader";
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
const step = (body: object) => req("POST", "/ai/agent", { module: "drive", fileId: "drive", context: "", onlyAdded: true, open: false, messages: [{ role: "user", content: "Hello" }], ...body });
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
      context: "3 items that the user added.\n#1 folder: Maria Keller/",
      messages: [
        { role: "user", content: "What is there?" },
        { role: "assistant", content: "", toolCalls: [{ id: "l", name: "find_items", arguments: { text: "pdf" } }] },
        { role: "tool", toolCallId: "l", name: "find_items", content: "#1 Lease Maria Keller.pdf\n#2 Divorce Peter Hoffmann.pdf\n#3 Budget" },
        { role: "assistant", content: "Three files." },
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
  it("covers names that are typed without their capital", async () => {
    await step({ context: "folder: keller", messages: [{ role: "user", content: "whats the rent of keller" }, { role: "assistant", content: "keller pays 900." }, { role: "user", content: "and maria?" }] });
    const sent = (JSON.parse(heard[0]!) as { messages: { role: string; content: string }[] }).messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n");
    expect(sent).not.toMatch(/keller|maria/i);
    expect(sent).toMatch(/rent of \[Person \d+b\.\d+\]/);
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
  it("say what is wrong with a PDF that cannot be looked through", async () => {
    // One empty page: hardly any text, as in a scan.
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\ntrailer\n<< /Size 4 /Root 1 0 R >>\n%%EOF");
    const add = async (name: string, bytes: Buffer) => {
      const { uploadId } = (await req("POST", "/uploads", { name, size: bytes.length, mime: "application/pdf" })).json;
      await app.inject({ method: "PUT", url: `/api/uploads/${uploadId}/chunks/0`, headers: { cookie, "content-type": "application/octet-stream" }, payload: bytes });
      return (await req("POST", `/uploads/${uploadId}/complete`)).json.file.id as string;
    };
    const [scan, large, broken] = [await add("Scan.pdf", pdf), await add("Large.pdf", pdf), await add("Broken.pdf", Buffer.from("not a PDF"))];
    await db.query("update files set size = $2 where id = $1", [large, MAX_PDF_MB * 1024 * 1024 + 1]);
    for (const [id, why] of [[scan, "scan"], [large, "large"], [broken, "broken"]] as const) expect(await look(id)).toMatchObject({ state: "cannot", why, blocks: [] });
    // The AI service hears that it was left out, and why.
    await step({ references: [large] });
    expect(all()).toMatch(new RegExp(`Large\\.pdf[^)]*\\(the PDF is too large to read: the most is ${MAX_PDF_MB} MB\\)`));
    await db.query("update files set size = $2 where id = $1", [large, pdf.length]);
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
    answers = [
      (m) => {
        const line = /#(\d+)[^\n]*Offer/.exec(m.map((x) => x.content).join("\n"));
        return { calls: [["read_items", { items: [Number(line![1])] }]] };
      },
      () => ({ text: "The offer was left out." }),
    ];
    const view = await run("What does the file Offer say?", { refs: [id] });
    expect(all()).not.toMatch(/Solberg|12,000/);
    expect(view.notices).toMatchObject([{ kind: "warn", look: [{ id, name: "Offer", state: "new" }] }]);
    expect(view.notices[0]!.text).toBe("“Offer” was left out: you have not looked through it yet.");
  });
  it("finds nothing in saved passages of files that were not looked through", async () => {
    const id = await makeDoc("Study", "Henrik Solberg measured 77 volts.");
    const made = await req("POST", "/research", { ask: "Volts" });
    const research = (made.json.research ?? made.json).id as string;
    await db.query("insert into research_sources (id, research_id, kind, url, title, text, size, file_id, hash, given) values ('src1', $1, 'file', null, 'Study', 'Henrik Solberg measured 77 volts.', 40, $2, 'x', true)", [research, id]);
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

describe("what is hidden, and where", () => {
  let ann = "";
  beforeAll(async () => {
    ann = cookie;
    cookie = await signIn("dora");
  });
  afterAll(() => {
    cookie = ann;
  });
  const list = async () => (await req("GET", "/anonymizer")).json as { words: { id: string; text: string; kind: string }[]; files: { id: string; name: string; words: string[] }[] };
  const textsIn = async (id: string) => {
    const { words, files } = await list();
    return (files.find((f) => f.id === id)?.words ?? []).map((w) => words.find((x) => x.id === w)?.text).sort();
  };
  const forget = (id: string, words: string[]) => req("POST", "/anonymizer/forget", { id, words });

  let story = "";
  let party = "";
  it("tells which file a word belongs to", async () => {
    await hide(["Rosalind Marsh", "person"], ["Harrow Mill", "place"], ["12,400 euros", "amount"]);
    story = await makeDoc("Story", "Rosalind Marsh lives at Harrow Mill. Call 030 1234567.");
    party = await makeDoc("Party", "Rosalind Marsh comes. It costs 12,400 euros.");
    await looked(story);
    await looked(party);
    expect(await textsIn(story)).toEqual(["030 1234567", "Harrow Mill", "Rosalind Marsh"]);
    expect(await textsIn(party)).toEqual(["12,400 euros", "Rosalind Marsh"]);
  });
  it("finds that out later for files that were looked through before it was kept", async () => {
    await db.query("update file_checks set words = null where file_id = $1", [story]);
    await list();
    await vi.waitFor(async () => expect(await textsIn(story)).toEqual(["030 1234567", "Harrow Mill", "Rosalind Marsh"]));
  });
  it("tells nothing of a file that is no longer shared with the person", async () => {
    const own = cookie;
    cookie = ann;
    const id = await makeDoc("Lent", "About Rosalind Marsh.");
    await db.query("insert into permissions (file_id, user_id, role) values ($1, 'dora', 'viewer')", [id]);
    cookie = own;
    await looked(id);
    expect(await textsIn(id)).toEqual(["Rosalind Marsh"]);
    await db.query("delete from permissions where file_id = $1", [id]);
    expect((await list()).files.map((f) => f.id)).not.toContain(id);
  });
  it("lets the AI know a word by the type the person chose", async () => {
    answers = [() => ({ text: "At [Place 1] for [Amount 1]." })];
    const r = await step({ messages: [{ role: "user", content: "Is Harrow Mill worth 12,400 euros?" }] });
    expect(all()).toContain("Is [Place 1] worth [Amount 1]?");
    expect(textOf(r.body)).toBe("At Harrow Mill for 12,400 euros.");
    // And it says so, for the note above the answer.
    expect((events(r.body) as { type: string; hid?: object[] }[]).flatMap((e) => e.hid ?? [])).toEqual([{ text: "Harrow Mill", kind: "place", n: 1 }, { text: "12,400 euros", kind: "amount", n: 1 }]);
  });
  it("keeps with an answer what the AI only got as labels", async () => {
    answers = [() => ({ text: "[Person 1] lives at [Place 1]." })];
    const view = await run("Who lives there?", { refs: [story] });
    expect(view.hid.map((w) => w.text).sort()).toEqual(["030 1234567", "Harrow Mill", "Rosalind Marsh"]);
    expect(view.turn!.said).toBe("Rosalind Marsh lives at Harrow Mill.");
    expect(view.turn!.hid!.map((w) => w.text).sort()).toEqual(["Harrow Mill", "Rosalind Marsh"]);
    // Nothing hidden in the answer: that there were labels is still told.
    answers = [() => ({ text: "Yes." })];
    expect((await run("Does somebody live there?", { refs: [story] })).turn!.hid).toHaveLength(1);
    answers = [() => ({ text: "Four." })];
    expect((await run("What is two and two?")).turn!.hid).toBeUndefined();
  });

  it("comes off a file, with the words that are only in it", async () => {
    // A run before this may still be giving its conversation a name.
    const always = (text: string) => (answers = Array.from({ length: 4 }, () => () => ({ text })));
    always("[Person 1] lives at [Place 1].");
    const before = await run("Who lives there?", { refs: [story] });
    expect(before.turn!.said).toBe("Rosalind Marsh lives at Harrow Mill.");
    const { words } = await list();
    const of = (text: string) => words.find((w) => w.text === text)!.id;
    expect((await forget(story, [of("Harrow Mill"), of("030 1234567")])).status).toBe(200);
    expect((await list()).words.map((w) => w.text).sort()).toEqual(["12,400 euros", "Rosalind Marsh"]);
    expect((await req("POST", "/anonymizer/files", { ids: [story, party] })).json.files).toEqual({ [party]: "ready" });

    // The AI does not get to read it any more.
    heard.length = 0;
    answers = [() => ({ text: "It was left out." })];
    const after = await run("Who lives there?", { refs: [story] });
    expect(all()).not.toMatch(/Harrow|Marsh|1234567/);
    expect(after.notices).toMatchObject([{ look: [{ id: story, state: "new" }] }]);

    // What was said about it before keeps its labels, whatever is asked next.
    heard.length = 0;
    always("Yes, at [Place 1].");
    const more = await run("And is it nice there?", { turns: [before.turn] });
    expect(all()).toContain("[Person 1] lives at [Place 1].");
    expect(all()).not.toContain("Harrow");
    expect(more.turn!.said).toBe("Yes, at Harrow Mill.");
    // Elsewhere it is a word like any other.
    heard.length = 0;
    await step({ messages: [{ role: "user", content: "Where is Harrow Mill?" }] });
    expect(all()).toContain("Where is Harrow Mill?");
  });
  it("finds what is surely private again, as nobody took it off by itself", async () => {
    heard.length = 0;
    await step({ messages: [{ role: "user", content: "Call 030 1234567" }] });
    expect(all()).toContain("Call [Phone 1]");
    await looked(story);
    expect(await textsIn(story)).toEqual(["030 1234567", "Rosalind Marsh"]);
  });
  it("leaves the anonymizers of others alone", async () => {
    const { words } = await list();
    const own = cookie;
    cookie = ann;
    expect((await forget(party, words.map((w) => w.id))).status).toBe(200);
    cookie = own;
    expect((await list()).words).toHaveLength(words.length);
    expect((await req("POST", "/anonymizer/files", { ids: [party] })).json.files).toEqual({ [party]: "ready" });
  });
});

describe("a word that went off the list with its file", () => {
  let ann = "";
  beforeAll(async () => {
    ann = cookie;
    cookie = await signIn("gus");
    await hide(["Rosalind Marsh", "person"], ["Harrow Mill", "place"]);
    const story = await makeDoc("Story", "It is at Harrow Mill.");
    await looked(story);
    const { words } = (await req("GET", "/anonymizer")).json as { words: { id: string; text: string }[] };
    expect((await req("POST", "/anonymizer/forget", { id: story, words: words.filter((w) => w.text === "Harrow Mill").map((w) => w.id) })).status).toBe(200);
  });
  afterAll(() => {
    cookie = ann;
  });
  it("does not come back because a page of the web has the word", async () => {
    const news = (text: string) => [
      { role: "user", content: "What is going on today?" }, { role: "assistant", content: "", toolCalls: [{ id: "a", name: "search_web", arguments: { query: "news" } }] },
      { role: "tool", toolCallId: "a", name: "search_web", content: text },
    ];
    const hidOf = (body: string) => (events(body) as { hid?: { text: string }[] }[]).flatMap((e) => e.hid ?? []).map((w) => w.text);
    // Off the list, it is a word like any other. One that is still on it stays hidden, and that is told only once it is in the answer.
    answers = [() => ({ text: "Nothing much." })];
    expect(hidOf((await step({ messages: news("Fire at Harrow Mill. Rosalind Marsh wins.") })).body)).toEqual([]);
    expect(all()).toContain("Fire at Harrow Mill. [Person 1] wins.");
    answers = [() => ({ text: "[Person 1] wins, and Harrow Mill burns." })];
    const used = await step({ messages: news("Fire at Harrow Mill. Rosalind Marsh wins.") });
    expect(textOf(used.body)).toBe("Rosalind Marsh wins, and Harrow Mill burns.");
    expect(hidOf(used.body)).toEqual(["Rosalind Marsh"]);
    // Pages that were kept are no different. Files are.
    const kept = (from: string) => [{ role: "user", content: `<saved_sources>\n1. News (read 1 May 2026)\n   ${from}\n   All of its text:\nFire at Harrow Mill.\n</saved_sources>\nRules.\n\nThe user's request:\nAnd then?` }];
    heard.length = 0;
    await step({ messages: kept("https://news.example/fire") });
    expect(all()).toContain("Fire at Harrow Mill.");
    heard.length = 0;
    await step({ messages: kept("a file of the user's own, as it was then") });
    expect(all()).toContain("Fire at [Place 1].");
  });
  it("is hidden in what was said before only where the AI had it as a label", async () => {
    const talk = [{ role: "user", content: "What is going on?" }, { role: "assistant", content: "Harrow Mill burns." }, { role: "user", content: "Since when?" }];
    const sent = async (more: object) => {
      heard.length = 0;
      await step({ messages: talk, ...more });
      return JSON.parse(heard[0]!).messages.map((m: { content: string }) => m.content) as string[];
    };
    expect(await sent({ labels: [] })).toContain("Harrow Mill burns.");
    expect(await sent({ labels: ["Harrow Mill"] })).toContain("[Place 1] burns.");
    // Not known of an answer from before that was kept: it stays hidden.
    expect(await sent({})).toContain("[Place 1] burns.");
  });
  it("goes on in a conversation that began after it was taken off", async () => {
    const always = (text: string) => (answers = Array.from({ length: 4 }, () => () => ({ text })));
    always("Harrow Mill burns.");
    const first = await run("What is going on?");
    expect(first.turn).toMatchObject({ said: "Harrow Mill burns.", labelled: true });
    expect(first.turn!.hid).toBeUndefined();
    heard.length = 0;
    always("Since May.");
    const next = await run("Since when?", { turns: [first.turn] });
    expect(all()).toContain("Harrow Mill burns.");
    expect(next.turn!.hid).toBeUndefined();
    // Written while the anonymizer was off, nothing is known of it.
    const { labelled: _, ...unknown } = first.turn!;
    heard.length = 0;
    always("Since May.");
    await run("Since when?", { turns: [unknown] });
    // The run before may still be asking what could follow, and there the word is a word like any other.
    const own = heard.filter((h) => JSON.parse(h).messages.at(-1).content === "Since when?").join("\n");
    expect(own).toContain("[Place 1] burns.");
    expect(own).not.toContain("Harrow");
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

/** A file of its own shape, as an editor would have stored it. */
const store = async (kind: "doc" | "sheet" | "slides", name: string, doc: Y.Doc) => {
  const made = await req("POST", "/files", { kind, name });
  expect(made.status, made.body).toBeLessThan(300);
  const id = (made.json.file ?? made.json).id as string;
  await db.query("delete from ydocs where file_id = $1", [id]);
  await db.query("insert into ydocs (file_id, state) values ($1, $2)", [id, Buffer.from(Y.encodeStateAsUpdate(doc))]);
  return id;
};
const noDrawings = {} as DrawingStore;
/** What went to the service in place of the person's words: neither these nor any part of them. */
const without = (...words: string[]) => {
  expect(heard.length).toBeGreaterThan(0);
  for (const w of words) expect(all().toLowerCase()).not.toContain(w.toLowerCase());
};

describe("the text of a file as its assistant gets it", () => {
  const PRIVATE: [string, string][] = [["Maria Keller", "person"], ["Lange Str. 12", "address"], ["030 1234567", "phone"], ["harbour project", "detail"]];
  beforeAll(async () => {
    await req("PUT", "/anonymizer", { set: "auto" });
    await hide(...PRIVATE);
  });

  it("covers a document with line breaks inside its paragraphs, and words that are partly bold", async () => {
    const doc = new Y.Doc();
    const p = new Y.XmlElement("paragraph");
    p.insert(0, ["Tenant:", "Maria Keller", "Lange Str. 12", "030 1234567", "Berlin"].flatMap((t, i) => [...(i ? [new Y.XmlElement("hardBreak")] : []), new Y.XmlText(t)]));
    doc.getXmlFragment(DOC_FRAGMENT).insert(0, [p]);
    const id = await store("doc", "Letter", doc);
    await looked(id);
    const text = new DocCopy(doc);
    const tools = docTools({ fileId: id, doc, title: () => "Letter", state: () => text.state, dispatch: () => {}, readHtml, page: { get: () => readPageSetup(doc), set: () => {} }, drawings: noDrawings });
    const { context } = tools.getInput();
    expect(context).toContain("Maria Keller\nLange Str. 12\n030 1234567\nBerlin");
    expect((await step({ module: "docs", fileId: id, context, messages: [{ role: "user", content: "Tidy this" }] })).status).toBe(200);
    without("Maria", "Keller", "Lange", "1234567");
    expect(all()).toContain("Berlin");
    heard.length = 0;
    const html = "[[1]]\n<p>The harbour <strong>project</strong> of <em>Maria</em> Keller &amp; Sons</p>";
    expect((await req("POST", "/ai/complete", { task: "docs.translate", fileId: id, input: { instruction: "", context: html, meta: { language: "German" } } })).status).toBe(200);
    without("harbour", "Maria", "Keller");
  });

  it("covers a presentation: text boxes and notes of several lines, and what is cut short", async () => {
    const doc = new Y.Doc();
    setMaster(doc, DEFAULT_MASTER);
    addSlide(doc, "title-content", 0);
    const tools = slideTools({ fileId: "f", doc, drawings: noDrawings, state: () => ({ slides: readSlides(doc), master: readMaster(doc), currentId: readSlides(doc)[0]?.id ?? null, selection: [], range: null, title: "Deck" }), onApplied: () => {} });
    tools.getInput();
    await tools.apply([
      { id: "1", name: "update_element", arguments: { slide: 1, element: "e2", text: "Contact:\nMaria Keller\nLange Str. 12\n030 1234567" } },
      { id: "2", name: "set_notes", arguments: { slide: 1, notes: `${"About the lease and what it costs. ".repeat(8)}Then call Maria Keller first.` } },
    ]);
    const id = await store("slides", "Deck", doc);
    await looked(id);
    const { context } = tools.getInput();
    expect(context).toContain("\\nMaria Keller\\nLange Str. 12");
    expect((await step({ module: "slides", fileId: id, context, messages: [{ role: "user", content: "Tidy this" }] })).status).toBe(200);
    without("Maria", "Keller", "Lange", "1234567");
  });

  it("covers a spreadsheet the way its cells are shown, and shows the person the same", async () => {
    const doc = new Y.Doc();
    const sheet = new SheetStore({ doc, readOnly: false });
    sheet.writeBlock([["Name", "Phone", "Born", "Both"], ["Xiulan Zhao", "0301234567", "12.03.1985", "=A2&\" / \"&LEN(A2)"]], { row: 0, col: 0 });
    sheet.charts.push([{ id: "c", sheetId: sheet.activeSheet, type: "bar", title: "Overtime of Xiulan Zhao", range: { r1: 0, c1: 0, r2: 1, c2: 1 }, x: 0, y: 0, w: 200, h: 100 }]);
    const id = await store("sheet", "Hours", doc);
    const seen = await look(id);
    const cells = seen.blocks.flatMap((b) => b.cells ?? []);
    expect(cells).toEqual(expect.arrayContaining(["301234567", "1985-03-12"]));
    expect(cells.find((c) => c.startsWith("=A2"))).toMatch(/ → Xiulan Zhao \/ 11$/);
    expect(seen.blocks.map((b) => b.text)).toContain("Overtime of Xiulan Zhao");
    await looked(id);
    // It is still the same file: what formulas give has no part in that.
    expect((await look(id)).state).toBe("ready");
    await hide(["Xiulan Zhao", "person"], ["1985-03-12", "detail"]);
    const tools = sheetTools({ fileId: id, store: sheet, drawings: noDrawings, getInput: () => sheetInput(sheet) });
    expect((await step({ module: "sheets", fileId: id, ...tools.getInput(), messages: [{ role: "user", content: "Sum it up" }] })).status).toBe(200);
    without("Xiulan", "Zhao", "1234567", "1985");
    sheet.destroy();
  });
});

describe("a conversation in which the anonymizer was off", () => {
  let home = "";
  let salaries = "";
  // Each person may ask only so often in a minute.
  let ann = "";
  afterAll(() => {
    cookie = ann;
  });
  beforeAll(async () => {
    home = (await req("POST", "/settings/ai/models", { name: "Home", provider: "custom", model: "home", baseUrl: `http://127.0.0.1:${port}/v1` })).json.id;
    ann = cookie;
    cookie = await signIn("dora");
    salaries = await makeDoc("Salaries", "Henrik Solberg earns 77,000 euros and is on sick leave.");
  });

  it("keeps answers from files at home once a service outside is chosen, and says so", async () => {
    await req("PUT", "/ai/model", { id: home });
    answers = [() => ({ text: "Henrik Solberg earns 77,000 euros." })];
    const first = await run("What does he earn?", { refs: [salaries] });
    expect(all()).toContain("Henrik Solberg earns 77,000");
    expect(first.turn).toMatchObject({ said: "Henrik Solberg earns 77,000 euros.", open: true });
    const plain = await run("What is a lease?");
    expect(plain.turn).toMatchObject({ open: false });

    await req("PUT", "/ai/model", { id: null });
    heard.length = 0;
    const next = await run("Make that shorter", { turns: [first.turn, plain.turn] });
    expect(next.ended).toBe("done");
    without("Solberg", "77,000");
    expect(all()).toContain("held back by the app");
    expect(all()).toContain("What does he earn?");
    expect(next.activity.map((a) => a.text)).toContain("Held back an earlier answer");
    // The conversation itself stays as it was.
    expect(next.turns[0]).toMatchObject({ said: "Henrik Solberg earns 77,000 euros." });
    expect(next.turn).toMatchObject({ open: false });
  });

  it("sends nothing on when the anonymizer comes on in the middle of the work", async () => {
    const r = await step({ open: true, messages: [{ role: "user", content: "What does it say?" }, { role: "assistant", content: "", toolCalls: [{ id: "a", name: "read_items", arguments: { items: [1] } }] }, { role: "tool", toolCallId: "a", name: "read_items", content: "Henrik Solberg earns 77,000 euros." }] });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/switched on while the assistant worked/);
    expect(all()).not.toMatch(/Henrik|Solberg|77,000/);
  });

  it("takes no earlier answers from a page that does not say how they were written", async () => {
    const messages = [{ role: "user", content: "What does he earn?" }, { role: "assistant", content: "Henrik Solberg earns 77,000 euros." }, { role: "user", content: "Shorter" }];
    const r = await step({ open: undefined, messages });
    expect([r.status, r.json.error]).toEqual([409, expect.stringContaining("Reload the page")]);
    expect(all()).not.toMatch(/Henrik|Solberg|77,000/);
    // With nothing said before, there is nothing to ask about.
    expect((await step({ open: undefined, messages: messages.slice(2) })).status).toBe(200);
  });

  it("does not know how older answers were made, so those from files stay here as well", async () => {
    const old = { key: "old", ask: "What does he earn?", said: "Henrik Solberg earns 77,000 euros.", proposed: [], outcome: "none" };
    await run("Shorter", { turns: [{ ...old, from: ["some-source"] }] });
    without("Solberg", "77,000");
    heard.length = 0;
    await run("Shorter", { turns: [{ ...old, said: "A lease is a contract." }] });
    expect(all()).toContain("A lease is a contract.");
  });
});

describe("a name that was covered without asking", () => {
  let ann = "";
  beforeAll(async () => {
    ann = cookie;
    cookie = await signIn("bea");
  });
  afterAll(() => {
    cookie = ann;
  });
  const DETAILS = [{ role: "user", content: "Who owns item 1?" }, { role: "assistant", content: "", toolCalls: [{ id: "a", name: "read_details", arguments: { items: [1] } }] }, { role: "tool", toolCallId: "a", name: "read_details", content: "Owner: Ingrid Solheim, shared with nobody" }];

  it("stays covered in what follows", async () => {
    answers = [() => ({ text: "The owner is [Person 100001], and [Person 100001b] pays." })];
    const r = await step({ messages: DETAILS });
    without("Ingrid", "Solheim");
    const said = textOf(r.body);
    expect(said).toBe("The owner is Ingrid Solheim, and Solheim pays.");
    const told = events(r.body) as { type: string; on?: boolean; loose?: { text: string; kind: string }[] }[];
    expect(told[0]).toEqual({ type: "guard", on: true });
    const loose = told.flatMap((e) => e.loose ?? []);
    expect(loose).toEqual([{ text: "Ingrid Solheim", kind: "person" }]);
    heard.length = 0;
    await step({ loose, messages: [{ role: "user", content: "Who owns item 1?" }, { role: "assistant", content: said }, { role: "user", content: "Thanks. Anything else?" }] });
    without("Ingrid", "Solheim");
    // What the person writes themselves is theirs to send.
    heard.length = 0;
    await step({ loose, messages: [{ role: "user", content: "Write to Ingrid Solheim" }] });
    expect(all()).toContain("Ingrid Solheim");
  });

  it("is remembered with the answer, and in the next request", async () => {
    // The name stands in the name of a file that nobody was asked about.
    const id = await makeDoc("Letter to Mrs Birgit Halvorsen", "Hello.");
    answers = [() => ({ text: "One, to Mrs [Person 100001]." })];
    const one = await run("Which letters are there?", { page: false, title: "My Drive", refs: [id] });
    without("Halvorsen");
    expect(one.turn).toMatchObject({ said: "One, to Mrs Birgit Halvorsen.", loose: [{ text: "Birgit Halvorsen", kind: "person" }], open: false });
    heard.length = 0;
    await run("What is a letter?", { turns: [one.turn] });
    without("Halvorsen");
    expect(all()).toContain("One, to Mrs [Person 100001].");
  });
});

describe("work that was handed over", () => {
  let ann = "";
  beforeAll(async () => {
    ann = cookie;
    cookie = await signIn("cleo");
  });
  afterAll(() => {
    cookie = ann;
  });

  it("to bring a translation up to date needs the original to be looked through", async () => {
    const source = await makeDoc("Vertrag", "Astrid Nyberg bekommt 5.000 Euro.");
    const copy = await makeDoc("Contract", "Nothing new.");
    await looked(copy);
    const text = handoffText("Update this translation so it matches.", "Paragraphs that changed:\n1. Now: \"Astrid Nyberg bekommt 5.000 Euro.\"");
    const body = { module: "docs", fileId: copy, context: "[1] (paragraph) Nothing new.", uses: [source], messages: [{ role: "user", content: text }] };
    const r = await step(body);
    expect([r.status, r.json.look]).toEqual([409, [{ id: source, name: "Vertrag", state: "new" }]]);
    expect(heard).toEqual([]);
    await hide(["Astrid Nyberg", "person"]);
    await looked(source);
    expect((await step(body)).status).toBe(200);
    without("Astrid", "Nyberg");
  });
});

describe("where a model is", () => {
  it("goes by the address, not by a name that looks like one", () => {
    const local = (baseUrl: string) => isLocalEndpoint({ provider: "custom", baseUrl, model: "m" });
    for (const at of ["http://192.168.1.5:1234/v1", "http://10.0.0.2/v1", "http://127.0.0.1/v1", "http://localhost:11434/v1", "http://ollama:11434/v1", "http://nas.local/v1", "http://[::1]/v1", "http://[fd12:3456::1]/v1", "http://[::ffff:192.168.1.5]/v1", "http://172.20.0.3/v1"]) expect(local(at), at).toBe(true);
    for (const at of ["https://[2606:4700:4700::1111]/v1", "https://10.example.com/v1", "https://192.168.example.com/v1", "https://127.0.0.1.example.com/v1", "https://fd12.example.com/v1", "http://[::ffff:8.8.8.8]/v1", "http://172.32.0.1/v1", "https://api.openai.com/v1"]) expect(local(at), at).toBe(false);
  });

  it("is told to admins only, also when a picture cannot be described", async () => {
    const dead = (await req("POST", "/settings/ai/models", { name: "Dead", provider: "custom", model: "dead", baseUrl: "http://dead.internal:9/secret-path/v1" })).json.id;
    const as = await signIn("member");
    await req("PUT", "/ai/model", { id: dead }, as);
    const file = await req("POST", "/files", { kind: "doc", name: "x", state: await docStateFromMarkdown("x") }, as);
    const r = await req("POST", "/ai/look", { id: (file.json.file ?? file.json).id, image: `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64")}` }, as);
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(r.body).not.toContain("dead.internal");
  });

  it("never gets the server's own key for another service", async () => {
    const got: unknown[] = [];
    const other = createServer((q, r) => {
      got.push(q.headers["x-api-key"] ?? "", q.headers.authorization ?? "");
      r.writeHead(401, { "content-type": "application/json" }).end("{}");
    });
    await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
    process.env.ANTHROPIC_API_KEY = "sk-ant-of-the-server";
    try {
      const m = await req("POST", "/settings/ai/models", { name: "Elsewhere", provider: "anthropic", model: "m", baseUrl: `http://127.0.0.1:${(other.address() as AddressInfo).port}` });
      await req("POST", "/settings/ai/test", { model: m.json.id });
      expect(got.length).toBeGreaterThan(0);
      expect(got.join()).not.toContain("sk-ant");
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
      await new Promise((ok) => other.close(ok));
    }
  });
});
