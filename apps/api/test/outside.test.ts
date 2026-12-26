import "./own-data";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { RunState } from "@gleamsuite/core/agent";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { docStateFromMarkdown } from "../src/docState";

/*
 * An AI service outside the network, with the anonymizer off: of Drive it gets only what the person added, names
 * included, and nothing from inside a file deeper in an added folder before the person said yes. The stand-in for that service
 * writes down every byte it gets.
 */

type Message = { role: string; content: string };
type Answer = { text?: string; calls?: [string, object][] };
const heard: string[] = [];
const notes: string[] = [];
let answers: ((messages: Message[]) => Answer)[] = [];
let server: Server;
let app: FastifyInstance;
let cookie = "";
let port = 0;
let letter = "";
/** The folder that the letter lies in, two levels down. */
let health = "";

const send = (res: ServerResponse, delta: object, more: object = {}) => res.write(`data: ${JSON.stringify({ choices: [{ delta, ...more }] })}\n\n`);
const req = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, as = cookie) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.body, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
let keys = 0;
const ask = async (instruction: string, more: object = {}) => {
  const r = await req("POST", "/ai/runs", {
    key: `outside-${++keys}`, folderId: null, title: "Chat", page: false, chat: true, quick: false, instruction, answering: null, turns: [], used: 0, refs: [], alsoScans: [], web: false, webChoice: false, discover: false,
    depth: "quick", verdicts: [], allowed: [], handed: null, autoApply: false, research: null, keep: true, brought: [], person: { language: "en", zone: "Europe/Berlin", miles: false }, ...more,
  });
  expect(r.status, r.body).toBe(200);
  return r.json.id as string;
};
/** How a run is once this holds for it. A run that waits is written down as such a little later. */
const when = async (id: string, holds: (s: RunState) => unknown) => {
  for (const end = Date.now() + 12_000; ; ) {
    const s = app.runner["active"].get(id)?.state ?? (await db.query<{ view: RunState }>("select view from ai_runs where id = $1", [id]))[0]!.view;
    if (holds(s)) return s;
    if (Date.now() > end) throw new Error(`the run stayed ${JSON.stringify(s).slice(0, 600)}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const ended = (id: string) => when(id, (s) => s.ended && s.turn);
const opening = async (id: string) => (await when(id, (s) => s.opening)).opening!;
const say = (id: string, files: string[], yes: boolean, as = cookie) => req("POST", `/ai/runs/${id}/say`, { say: "open", files, yes }, as);

/** Reads the letter, by the number it has in the list. */
const read = (m: Message[]): Answer => ({ calls: [["read_items", { items: [Number(/#(\d+)[^\n]*Letter from the clinic/.exec(m.map((x) => x.content).join("\n"))![1])] }]] });
const done = (): Answer => ({ text: "That is what I found." });

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    const { messages } = JSON.parse(raw) as { messages: Message[] };
    // Once an answer stands, the app asks for next steps to offer.
    const after = messages.at(-1)!.content.startsWith("[A note from the app");
    (after ? notes : heard).push(raw);
    const { text = "Done.", calls } = (!after && answers.shift()?.(messages)) || {};
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (calls) send(res, { tool_calls: calls.map(([name, args], index) => ({ index, id: `c${heard.length}_${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) });
    else send(res, { content: text });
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
  await req("PUT", "/settings/ai/mode", { serverRuns: true });
  await furnish();
});
/** Two files, and no anonymizer. */
async function furnish(): Promise<void> {
  expect((await req("PUT", "/anonymizer", { set: "off" })).json).toMatchObject({ on: false, outside: true });
  health = (await req("POST", "/files", { kind: "folder", name: "Health" })).json.file.id;
  const post = (await req("POST", "/files", { kind: "folder", name: "Post", parentId: health })).json.file.id;
  letter = (await req("POST", "/files", { kind: "doc", name: "Letter from the clinic", parentId: post, state: await docStateFromMarkdown("Your appointment is on 14 May.") })).json.file.id;
  await req("POST", "/files", { kind: "doc", name: "Shopping", state: await docStateFromMarkdown("Bread.") });
}
/** Someone else: a person may ask only so much a minute. */
async function person(name: string): Promise<string> {
  await db.query("insert into users (id, email, name, password_hash, quota_bytes, is_admin) select $1, $1 || '@example.com', $1, password_hash, quota_bytes, true from users where email = 'ann@example.com'", [name]);
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${name}@example.com`, password: "correct horse battery" } });
  return res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}
beforeEach(() => {
  heard.length = notes.length = 0;
  answers = [];
});
afterAll(async () => {
  await app.close();
  server.close();
});

describe("the names in Drive", () => {
  it("stay here, in every place where something can be asked", async () => {
    for (const more of [{}, { chat: undefined }, { page: true }]) await ended(await ask("What time is it in Lima, and which files do I have?", more));
    await req("POST", "/ai/complete", { task: "chat", input: { instruction: "What time is it in Lima?", context: "#1 document: Letter from the clinic" } });
    expect(heard.length).toBeGreaterThanOrEqual(4);
    expect(heard.join()).toContain("Lima");
    expect([...heard, ...notes].join()).not.toMatch(/clinic|Shopping|Health|Post\//);
  });
  it("stay here also when the model looks for them", async () => {
    answers = [() => ({ calls: [["find_items", { text: "appointment" }], ["read_items", { items: [1, 2, 3, 4] }], ["open_item", { item: 3 }], ["trash_items", { items: [4] }]] }), done];
    const s = await ended(await ask("When is my appointment?"));
    expect([...heard, ...notes].join()).not.toMatch(/clinic|Shopping|Health|Post\/|14 May/);
    expect(s).toMatchObject({ opening: null, staged: [], ended: "done" });
  });
  it("go along with a folder that the person added, and with nothing beside it or from inside the files", async () => {
    answers = [done];
    await ended(await ask("What is in here?", { refs: [health] }));
    expect(heard[0]).toContain("Health/Post/Letter from the clinic");
    expect(heard[0]).not.toMatch(/14 May|Shopping/);
  });
  it("are refused when a page from before sends them along", async () => {
    const body = { module: "drive", fileId: "drive", open: false, messages: [{ role: "user", content: "Hello" }] };
    for (const old of [{ context: "#1 document: Letter from the clinic" }, { context: "Not listed.", unlisted: true }, {}]) {
      const r = await req("POST", "/ai/agent", { ...body, ...old });
      expect([r.status, r.json.error]).toEqual([409, expect.stringContaining("names of your files")]);
    }
    expect(heard).toEqual([]);
    expect((await req("POST", "/ai/agent", { ...body, context: "No items", onlyAdded: true })).status).toBe(200);
  });
});

describe("a file deeper in a folder that was added", () => {
  beforeAll(async () => {
    cookie = await person("bob");
    await furnish();
  });
  it("is read after a yes, and not asked about again in the conversation", async () => {
    answers = [read, done];
    const id = await ask("When is my appointment?", { refs: [health] });
    expect(await opening(id)).toEqual([{ id: letter, name: "Letter from the clinic", kind: "doc", where: "Health/Post" }]);
    // Only an answer to this very question counts.
    await say(id, ["another"], true);
    await say(id, [letter, "another"], true);
    await new Promise((r) => setTimeout(r, 100));
    expect(heard.join()).not.toContain("14 May");
    expect((await say(id, [letter], true)).status).toBeLessThan(300);
    const s = await ended(id);
    expect(heard.at(-1)).toContain("14 May");
    expect(s).toMatchObject({ opening: null, opens: [letter] });

    heard.length = 0;
    answers = [read, done];
    await ended(await ask("And at what time?", { turns: [s.turn], opens: s.opens }));
    expect(heard.at(-1)).toContain("14 May");
  });
  it("stays closed after a no", async () => {
    answers = [read, done];
    const id = await ask("When is my appointment?", { refs: [health] });
    await say(id, (await opening(id)).map((f) => f.id), false);
    const s = await ended(id);
    expect(heard).toHaveLength(2);
    expect(heard.join()).not.toContain("14 May");
    expect(s).toMatchObject({ opening: null, opens: [], ended: "done" });
    expect(s.activity.at(-1)).toMatchObject({ text: "Did not open Letter from the clinic" });
  });
  it("is not opened by somebody else's yes", async () => {
    const eve = await person("eve");
    answers = [read, done];
    const id = await ask("When is my appointment?", { refs: [health] });
    await opening(id);
    expect((await say(id, [letter], true, eve)).status).toBe(404);
    await say(id, [letter], false);
    await ended(id);
    expect(heard.join()).not.toContain("14 May");
  });
  it("is asked about again after the server stopped in the middle, and stays closed when nobody answers", async () => {
    answers = [read, read, done];
    const id = await ask("When is my appointment?", { refs: [health] });
    await opening(id);
    await app.runner.close();
    const { Runner } = await import("../src/runner");
    app.runner = new Runner(app);
    app.runner.patience = 400;
    await app.runner.open();
    expect(await opening(id)).toHaveLength(1);
    const s = await ended(id);
    expect(s.activity.at(-1)).toMatchObject({ text: "Did not open Letter from the clinic", detail: expect.stringContaining("You did not answer") });
    expect(heard).toHaveLength(3);
    expect(heard.join()).not.toContain("14 May");
  });
  it("goes along with follow-ups only where the person gave it, also after a change of model", async () => {
    cookie = await person("cara");
    await furnish();
    const model = (name: string) => req("PUT", "/settings/ai", { provider: "custom", model: name, baseUrl: `http://127.0.0.1:${port}/v1` });
    // Read by a model at home, without a question.
    await model("m");
    answers = [read, done];
    const one = await ended(await ask("When is my appointment?"));
    expect(heard.at(-1)).toContain("14 May");
    const research = one.research!.id;
    const passages = async (more: object = {}) => (await req("POST", "/research/passages", { own: research, ask: "When is the appointment?", chars: 4_000, ...more })).body;
    expect(await passages()).toContain("14 May");
    // The conversation goes on with one outside.
    await model("m:cloud");
    await req("PUT", "/anonymizer", { set: "off" });
    expect(await passages()).not.toContain("14 May");
    expect(await passages({ looking: true })).not.toContain("14 May");
    heard.length = 0;
    answers = [done];
    const two = await ended(await ask("Is the appointment early?", { research, turns: [one.turn] }));
    expect(heard[0]).toContain("Is the appointment early");
    expect(heard[0]).not.toContain("14 May");
    expect(two.opens).toEqual([]);
    // Given once, it stays given, also for someone who opened the conversation again and knows nothing of that.
    answers = [read, done];
    const id = await ask("So when is the appointment?", { refs: [health], research, turns: [one.turn, two.turn] });
    await opening(id);
    await say(id, [letter], true);
    const three = await ended(id);
    expect(await passages()).toContain("14 May");
    heard.length = 0;
    answers = [read, done];
    expect(await ended(await ask("When was the appointment again?", { research, turns: [one.turn, two.turn, three.turn] }))).toMatchObject({ opens: [letter] });
    expect(heard.at(-1)).toContain("14 May");
    // A conversation of its own begins with nothing.
    answers = [done];
    expect((await ended(await ask("When is the appointment?"))).opens).toEqual([]);
  });
  it("is not asked about when it is attached, or the model is on the person's own network", async () => {
    answers = [done];
    await ended(await ask("When is my appointment?", { refs: [letter] }));
    expect(heard[0]).toContain("14 May");
    heard.length = 0;
    await req("PUT", "/settings/ai", { provider: "custom", model: "m", baseUrl: `http://127.0.0.1:${port}/v1` });
    answers = [read, done];
    await ended(await ask("When is my appointment?"));
    expect(heard[0]).toContain("Letter from the clinic");
    expect(heard[1]).toContain("14 May");
  });
});
