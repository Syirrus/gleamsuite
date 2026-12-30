import "./own-data";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import type { RunState } from "@gleamsuite/core/agent";
import { DOC_FRAGMENT, DOC_PAGE, docBlockTexts } from "@gleamsuite/core";
import { DocCopy, docTools, readPageSetup, writePageSetup } from "@gleamsuite/core/docs";
import { SheetStore } from "@gleamsuite/core/sheets";
import { readSlides, slidesArray } from "@gleamsuite/core/slides";
import { ASSISTANT_ORIGIN, MESSAGE_YOURS } from "@gleamsuite/core/sync";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { docStateFromMarkdown } from "../src/docState";
import { readHtml } from "../src/htmlReader";
import { currentState } from "../src/rooms";

/* The assistants inside files, worked by the server: nobody has the file open, and nothing changes unless it is approved. */

type Calls = [name: string, args: object][];
/** What the model does for a request that matches: one list of tool calls for each of its turns, then it is done. */
const script: [RegExp, Calls[]][] = [
  [/Name the deck (\w+)/, [[["update_element", { slide: 1, element: "e1", text: "Named $1" }]]]],
  [/Add a slide about (\w+)/, [[["add_slide", { after_slide: 1, layout: "title-content", title: "$1", body: "- One\n- Two" }]]]],
  [/Chart the season/, [[["add_slide", { after_slide: 1, layout: "title-content", title: "The season" }], ["add_chart", { slide: 2, type: "ring", title: "{top}", file: "Season", numbers: { data: {}, source: { fileId: "made up" } } }]]]],
  [/Draw a square/, [[["add_drawing", { slide: 1, svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>', description: "A red square" }]]]],
  [/copy for (\w+)/, [[["update_element", { slide: 1, element: "e1", text: "Original" }], ["create_file", { name: "Deck for $1", from: "copy", request: "Name the deck Copied" }]]]],
  [/Ask the deck/, [[["continue_in_file", { item: 1, request: "Add a slide about otters" }]]]],
  [/New deck, filled/, [[["create_presentation", { name: "Fresh" }], ["continue_in_file", { item: "Fresh", request: "Name the deck Fresh" }]]]],
  [/A sales deck, filled/, [[["create_from_template", { template: "sales-results", name: "Spring.pptx" }], ["continue_in_file", { item: "Spring", request: "Name the deck Spring" }]]]],
  [/Add a total/, [[["set_cells", { cells: [{ cell: "A4", value: "Total" }, { cell: "B4", value: "=SUM(B2:B3)" }, { cell: "B5", value: "=TODAY()" }] }, ], ["format_cells", { range: "A4:B4", bold: true }]]]],
  [/Say yes in the list/, [[["set_cells", { cells: [{ cell: "A1", value: "Yes" }, { cell: "A2", value: "Perhaps" }] }]]]],
  [/On the other tab/, [[["set_cells", { cells: [{ cell: "C3", value: "here" }] }]]]],
  [/Ask the budget/, [[["continue_in_file", { item: 1, request: "Add a total" }]]]],
  [/Make it Friday/, [[["replace_text", { find: "Monday", replace: "Friday" }], ["insert_content", { position: "end", markdown: "See **you** there." }], ["set_page_setup", { header: "Plan" }]]]],
  [/Ask the letter/, [[["continue_in_file", { item: 1, request: "Make it Friday" }]]]],
  [/Which colour/, [[["ask_user", { question: "Which colour?", options: ["Red", "Blue"] }]]]],
];
const heard: string[] = [];
let server: Server;
let app: FastifyInstance;
let cookie = "";
let port = 0;

function respond(raw: string, res: ServerResponse): void {
  const { messages } = JSON.parse(raw) as { messages: { role: string; content: unknown }[] };
  const words = (m: { content: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
  heard.push(messages.map(words).join("\n"));
  const at = messages.findLastIndex((m) => m.role === "user");
  const turn = new Set(messages.slice(at + 1).map((m, i) => (m.role === "assistant" ? i : -1)).filter((i) => i >= 0)).size;
  // What is asked stands last: a file, or research that goes with it, may hold any of these words before that.
  const ask = words(messages[at]!);
  const [hit] = script.flatMap(([re, steps]) => [...ask.matchAll(new RegExp(re, "g"))].map((found) => ({ found, steps }))).sort((a, b) => b.found.index - a.found.index);
  const calls = hit?.steps[turn];
  res.writeHead(200, { "content-type": "text/event-stream" });
  const put = (delta: object, more: object = {}) => res.write(`data: ${JSON.stringify({ choices: [{ delta, ...more }], usage: { prompt_tokens: 900, completion_tokens: 40 } })}\n\n`);
  if (calls) {
    const filled = (args: object) => JSON.stringify(args).replaceAll("$1", hit?.found[1] ?? "");
    put({ tool_calls: calls.map(([name, args], index) => ({ index, id: `c${heard.length}_${index}`, type: "function", function: { name, arguments: filled(args) } })) });
    put({}, { finish_reason: "tool_calls" });
  } else {
    put({ content: "That is it." });
    put({}, { finish_reason: "stop" });
  }
  res.end("data: [DONE]\n\n");
}

const req = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, payload?: object, as = cookie) => {
  const res = await app.inject({ method, url: `/api${path}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
let keys = 0;
const request = (instruction: string, more: object = {}) => ({
  key: `file-key-${++keys}`, folderId: null, title: "x", page: false, quick: false, instruction, answering: null, turns: [], used: 0, refs: [], alsoScans: [], web: false, webChoice: false, discover: false, depth: "quick",
  verdicts: [], allowed: [], handed: null, autoApply: false, research: null, keep: true, brought: [], person: { language: "en", zone: "Europe/Berlin", miles: false }, ...more,
});
const ask = async (instruction: string, more: object = {}, as = cookie) => {
  const r = await req("POST", "/ai/runs", request(instruction, more), as);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json as { id: string; job: string };
};
const until = async <T>(what: () => T | Promise<T>, name = "it", ms = 12_000): Promise<NonNullable<T>> => {
  for (const end = Date.now() + ms; ; ) {
    const v = await what();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Waited too long for ${name}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
const stateOf = async (id: string) => (await db.query<{ view: RunState; phase: string }>("select view, phase from ai_runs where id = $1", [id]))[0]!;
const ended = (id: string) => until(async () => { const r = await stateOf(id); return r.phase === "ended" ? r.view : null; }, `run ${id} to end`);
const decide = async (id: string, apply = true) => {
  const r = await req("POST", `/ai/runs/${id}/decide`, { apply });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return ended(id);
};
const jobOf = async (id: string) => (await req("GET", "/ai/jobs")).json.jobs.find((j: { id: string }) => j.id === id);
const deck = async (name = "Talk", as = cookie): Promise<string> => (await req("POST", "/files", { name, kind: "slides", parentId: null }, as)).json.file.id;
const slidesOf = async (id: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, (await currentState(id))!);
  return readSlides(doc);
};
/** A spreadsheet as it is saved, with its formulas worked out. */
const sheetOf = async (id: string) => {
  const doc = new Y.Doc();
  const state = await currentState(id);
  if (state?.length) Y.applyUpdate(doc, state);
  return new SheetStore({ doc, readOnly: true });
};
const budget = async (name = "Budget"): Promise<string> => {
  const file = (await req("POST", "/files", { name, kind: "sheet", parentId: null })).json.file.id as string;
  const there = await open(file);
  new SheetStore({ doc: there.doc, readOnly: false }).batch(() => {});
  new SheetStore({ doc: there.doc, readOnly: false }).writeBlock([["Item", "Cost"], ["Rent", "900"], ["Food", "350"]], { row: 0, col: 0 });
  await until(async () => (await sheetOf(file)).getRaw(2, 1) === "350", "the budget to be saved");
  there.close();
  return file;
};
const firstText = async (id: string) => (await slidesOf(id))[0]!.elements[0]!.text;
const versions = async (id: string) => (await req("GET", `/files/${id}/versions`)).json.versions as { id: string; label: string | null }[];

async function person(name: string): Promise<string> {
  await db.query("insert into users (id, email, name, password_hash, quota_bytes, is_admin) select $1, $1 || '@example.com', $1, password_hash, quota_bytes, true from users where email = 'ann@example.com' on conflict do nothing", [name]);
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${name}@example.com`, password: "correct horse battery" } });
  return res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/** Someone who has the file open, as an editor does. */
async function open(fileId: string, as = cookie) {
  const { ticket } = (await req("POST", `/files/${fileId}/ticket`, undefined, as)).json;
  const ws = new WebSocket(`ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws/${fileId}?ticket=${encodeURIComponent(ticket)}`);
  ws.binaryType = "nodebuffer";
  const doc = new Y.Doc();
  const origins: unknown[] = [];
  let closed = 0;
  let synced = false;
  const send = (write: (enc: encoding.Encoder) => void) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    write(enc);
    ws.send(encoding.toUint8Array(enc));
  };
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    origins.push(origin);
    if (origin !== ws && origin !== ASSISTANT_ORIGIN) send((enc) => syncProtocol.writeUpdate(enc, update));
  });
  ws.on("message", (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const type = decoding.readVarUint(decoder);
    if (type === MESSAGE_YOURS) return Y.applyUpdate(doc, decoding.readVarUint8Array(decoder), ASSISTANT_ORIGIN);
    if (type !== 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    if (syncProtocol.readSyncMessage(decoder, enc, doc, ws) === syncProtocol.messageYjsSyncStep2) synced = true;
    if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
  });
  ws.on("close", (code: number) => (closed = code));
  await new Promise((r) => ws.on("open", r));
  send((enc) => syncProtocol.writeSyncStep1(enc, doc));
  await until(() => synced, `the file to open (${closed})`, 3_000);
  return { doc, origins, closed: () => closed, close: () => ws.close(), texts: () => readSlides(doc).map((s) => s.elements[0]?.text) };
}

async function restart(): Promise<void> {
  app.runner.vanish();
  await db.query("update ai_runs set beat_at = now() - interval '1 minute' where phase <> 'ended'");
  const { Runner } = await import("../src/runner");
  app.runner = new Runner(app);
  await app.runner.open();
}

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    respond(raw, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const made = await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Ann", email: "ann@example.com", password: "correct horse battery" } });
  cookie = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  await req("PUT", "/settings/ai", { provider: "custom", model: "m", baseUrl: `http://127.0.0.1:${port}/v1` });
  await req("PUT", "/settings/ai/mode", { serverRuns: true });
});
afterAll(async () => {
  await app.close();
  server.close();
});

describe("the assistant of a presentation, with nobody there", () => {
  it("makes a chart of an attached spreadsheet, with the numbers its cells show", async () => {
    const [file, season] = [await deck(), await budget("Season")];
    const { id } = await ask("Chart the season", { file: { id: file }, refs: [season] });
    expect(await ended(id)).toMatchObject({ status: "review" });
    await decide(id);
    const made = (await slidesOf(file))[1]!.elements.find((e) => e.chart)!;
    expect(made.chart).toMatchObject({ kind: "ring", data: { categories: ["Rent", "Food"], series: [{ name: "Cost", values: [900, 350] }] }, source: { fileId: season, name: "Season", range: "A1:B3", whole: true } });

    // Without it attached the numbers stay where they are.
    const alone = await deck();
    const s = await ended((await ask("Chart the season", { file: { id: alone } })).id);
    expect((s.staged ?? []).map((x) => x.call.name)).toEqual(["add_slide"]);
    expect(heard.at(-1)).toContain("No spreadsheet is attached");

    // The page asks for the same numbers, and only who may open the spreadsheet gets them.
    const got = await req("GET", `/files/${season}/numbers?range=A1:B2`);
    expect(got.json).toMatchObject({ name: "Season", sheets: [{ range: "A1:B3" }], charts: [], found: { range: "A1:B2", data: { categories: ["Rent"] } } });
    expect((await req("GET", `/files/${season}/numbers?range=nowhere`)).status).toBe(400);
    expect((await req("GET", `/files/${file}/numbers`)).status).toBe(400);
    expect((await req("GET", `/files/${season}/numbers`, undefined, await person("evan"))).status).toBe(404);
  });

  it("proposes, waits, and makes the changes once they are approved", async () => {
    const file = await deck();
    const before = await firstText(file);
    const { id, job } = await ask("Name the deck Rivers", { file: { id: file } });
    const s = await ended(id);
    expect(s).toMatchObject({ status: "review", title: "Talk", file: { id: file, kind: "slides", name: "Talk" } });
    expect(s.file!.basis).not.toBe("");
    expect(heard.at(-1)).toContain("Slide 1");
    expect(await firstText(file)).toBe(before);
    expect(await jobOf(job)).toMatchObject({ module: "slides", fileId: file, status: "review", title: "Talk" });
    expect((await req("GET", `/ai/runs?file=${file}`)).json.run).toBe(id);
    const now = await decide(id);
    expect(now).toMatchObject({ status: "done", staged: [], settled: { kind: "applied" } });
    expect(await firstText(file)).toBe("Named Rivers");
    // It can be taken back from the task list, and the file's assistant knows what it did.
    expect((await jobOf(job)).outcome).toMatchObject({ count: 1, undo: "ready" });
    const [step] = (await req("GET", `/ai/jobs/${job}/undo`)).json.steps;
    expect(step).toMatchObject({ op: "revert", id: file });
    expect((await versions(file))[0]).toMatchObject({ id: step.version, label: "Before the assistant: Name the deck Rivers" });
    expect((await req("GET", `/files/${file}/changes`)).json.batches).toMatchObject([{ by: "assistant", ask: "Name the deck Rivers" }]);
    await req("POST", `/files/${file}/versions/${step.version}/restore`);
    expect(await firstText(file)).toBe(before);
    // What it went by is not kept any longer than that.
    await req("GET", "/ai/jobs");
    expect(await db.query("select 1 from ai_run_files where run_id = $1", [id])).toHaveLength(0);
  });

  it("keeps what others do in the meantime, and is the person's own to undo", async () => {
    const file = await deck();
    const [mine, theirs] = [await open(file), await (async () => {
      const bob = await person("bob");
      await req("PUT", `/files/${file}/permissions`, { email: "bob@example.com", role: "editor" });
      return open(file, bob);
    })()];
    const { id } = await ask("Add a slide about bees", { file: { id: file } });
    await ended(id);
    // Someone puts a slide in front while it waits: the changes were counted before that.
    const { createSlide } = await import("@gleamsuite/core");
    theirs.doc.transact(() => slidesArray(theirs.doc).insert(0, [createSlide("section", { title: "In front", body: "", notes: "" })]));
    await until(() => mine.texts().length === 2, "the slide to arrive");
    const undo = new Y.UndoManager(slidesArray(mine.doc), { trackedOrigins: new Set([ASSISTANT_ORIGIN]) });
    await decide(id);
    await until(() => theirs.texts().length === 3 && mine.texts().length === 3, "the change to arrive");
    expect(theirs.texts()).toEqual(mine.texts());
    expect(mine.texts()[0]).toBe("In front");
    expect(mine.texts()[2]).toBe("bees");
    expect(mine.origins).toContain(ASSISTANT_ORIGIN);
    expect(theirs.origins).not.toContain(ASSISTANT_ORIGIN);
    undo.undo();
    expect(mine.texts()).toHaveLength(2);
    undo.destroy();
    mine.close();
    theirs.close();
  });

  it("makes a change once when the server goes away at any moment", async () => {
    for (const at of [1, 2, 3, 4]) {
      const file = await deck(`Break ${at}`);
      const { id, job } = await ask("Add a slide about foxes", { file: { id: file } });
      await ended(id);
      const [query, tx] = [db.query, db.tx];
      let [saves, gone] = [0, false];
      const cut = () => {
        gone = true;
        app.runner.vanish();
        throw new Error("the power went out");
      };
      db.query = (async (sql: string, params?: unknown[]) => {
        const last = /update ai_runs set log/.test(sql) && ++saves === at;
        // Before it is written down that the change was made, and right after.
        if (last && at !== 3) cut();
        const rows = await query(sql, params);
        if (last || (at === 3 && saves === 2)) cut();
        return rows;
      }) as typeof db.query;
      if (at === 4) db.tx = async (run) => { await tx(run); cut(); };
      try {
        await req("POST", `/ai/runs/${id}/decide`, { apply: true });
        await until(() => gone, `the break at ${at}`);
      } finally {
        db.query = query;
        db.tx = tx;
      }
      await restart();
      const s = await until(async () => ((await stateOf(id)).view.settled ? (await stateOf(id)).view : null), `the change after a break at ${at}`);
      expect(s.settled!.kind).toBe("applied");
      expect((await slidesOf(file)).map((x) => x.elements[0]!.text), `break at ${at}`).toHaveLength(2);
      expect((await versions(file)).filter((v) => v.label?.startsWith("Before the assistant"))).toHaveLength(1);
      expect((await jobOf(job)).outcome, `break at ${at}`).toMatchObject({ count: 1 });
    }
  });

  it("goes on after a restart with the file it began with", async () => {
    const file = await deck("Kept");
    const { id } = await ask("Add a slide about owls", { file: { id: file } });
    await ended(id);
    await restart();
    expect(await decide(id)).toMatchObject({ settled: { kind: "applied" } });
    expect(await slidesOf(file)).toHaveLength(2);
  });

  it("does not put changes into a file that was taken back to an earlier version", async () => {
    const file = await deck("Back");
    await req("POST", `/files/${file}/versions`, { label: "First" });
    const [first] = await versions(file);
    const { id } = await ask("Add a slide about cats", { file: { id: file } });
    await ended(id);
    await req("POST", `/files/${file}/versions/${first!.id}/restore`);
    const s = await decide(id);
    expect(s).toMatchObject({ status: "review", settled: null });
    expect(s.notices.at(-1)!.text).toMatch(/earlier version/);
    expect(await slidesOf(file)).toHaveLength(1);
    expect((await decide(id, false)).settled!.kind).toBe("discarded");
    expect(await db.query("select 1 from ai_run_files where run_id = $1", [id])).toHaveLength(0);
  });

  it("is only for someone who may change the file, also when it comes to that", async () => {
    const file = await deck("Shared");
    const cas = await person("cas");
    const refused = await req("POST", "/ai/runs", request("Name the deck Mine", { file: { id: file } }), cas);
    expect(refused.status).toBe(404);
    await req("PUT", `/files/${file}/permissions`, { email: "cas@example.com", role: "viewer" });
    expect((await req("POST", "/ai/runs", request("Name the deck Mine", { file: { id: file } }), cas)).status).toBe(403);
    await req("PUT", `/files/${file}/permissions`, { email: "cas@example.com", role: "editor" });
    const { id } = await ask("Name the deck Mine", { file: { id: file } }, cas);
    await ended(id);
    await req("PUT", `/files/${file}/permissions`, { email: "cas@example.com", role: "viewer" });
    const before = await firstText(file);
    expect((await req("POST", `/ai/runs/${id}/decide`, { apply: true }, cas)).status).toBe(200);
    expect(await ended(id)).toMatchObject({ status: "review", settled: null });
    expect(await firstText(file)).toBe(before);
    // Nobody else finds it, not even the owner of the file.
    expect((await req("GET", `/ai/runs?file=${file}`)).json.run).toBeNull();
  });

  it("keeps a drawing with the file, and can read it again", async () => {
    const file = await deck("Drawn");
    const { id } = await ask("Draw a square", { file: { id: file } });
    await ended(id);
    expect(await db.query("select 1 from media where file_id = $1", [file])).toHaveLength(0);
    expect(await decide(id)).toMatchObject({ settled: { kind: "applied" } });
    const src = (await slidesOf(file))[0]!.elements.find((e) => e.type === "image")!.src!;
    expect(src).toMatch(new RegExp(`^/api/files/${file}/media/`));
    expect((await app.inject({ method: "GET", url: src, headers: { cookie } })).body).toContain("<rect");
  });

  it("makes a copy for someone and has its assistant go on in it", async () => {
    const file = await deck("Source");
    const { id, job } = await ask("Make a copy for Zoe", { file: { id: file }, autoApply: true });
    // Another file always waits for the person.
    expect(await ended(id)).toMatchObject({ status: "review", waits: "always" });
    const s = await decide(id);
    expect(s.settled!.runs).toMatchObject([{ file: { name: "Deck for Zoe", kind: "slides" } }]);
    const next = await ended(s.settled!.runs![0]!.run);
    expect(next).toMatchObject({ status: "review", from: { run: id, research: null }, asked: { text: "Name the deck Copied" } });
    await decide(next.id);
    expect(await firstText(next.file!.id)).toBe("Named Copied");
    expect(await firstText(file)).toBe("Original");
    expect((await req("GET", `/ai/jobs/${job}/undo`)).json.steps).toMatchObject([{ op: "trash", id: next.file!.id }, { op: "revert", id: file }]);
  });

  it("asks back, and goes on with the answer in the same file", async () => {
    const file = await deck("Asking");
    const { id, job } = await ask("Which colour do you want", { file: { id: file } });
    expect(await ended(id)).toMatchObject({ status: "asking", question: { text: "Which colour?" } });
    const { id: next } = (await req("POST", `/ai/runs/${id}/answer`, { text: "Name the deck Red" })).json;
    expect(await ended(next)).toMatchObject({ status: "review", job, file: { id: file } });
    expect((await req("GET", `/ai/runs?file=${file}`)).json.run).toBe(next);
  });
});

describe("the assistant of a spreadsheet, with nobody there", () => {
  beforeAll(async () => void (cookie = await person("finn")));

  it("adds a total once that is approved, and the person can undo it", async () => {
    const file = await budget();
    const { id, job } = await ask("Add a total", { file: { id: file, here: { at: "s1", selection: ["B2:B3"] } } });
    const s = await ended(id);
    expect(s).toMatchObject({ status: "review", file: { id: file, kind: "sheet" }, staged: [{ summary: "Set 3 cells: A4, B4, B5" }, { summary: "Format A4:B4: bold" }] });
    expect(heard.join("\n")).toContain("Rent,900");
    // What the new formulas show was worked out before it finished.
    expect(heard.at(-1)).toContain("B4: =SUM(B2:B3) shows 1250");
    expect((await sheetOf(file)).getRaw(3, 1)).toBe("");
    const mine = await open(file);
    const store = new SheetStore({ doc: mine.doc, readOnly: false });
    // Someone changes a price while it waits.
    store.setRaw(1, 1, "1000");
    await until(async () => (await sheetOf(file)).getRaw(1, 1) === "1000", "the price");
    expect(await decide(id)).toMatchObject({ status: "done", settled: { kind: "applied" } });
    await until(() => store.getRaw(3, 1), "the total");
    expect(store.display(3, 1).text).toBe("1350");
    expect((await sheetOf(file)).display(3, 1).text).toBe("1350");
    expect((await req("GET", `/files/${file}/changes`)).json.batches).toContainEqual(expect.objectContaining({ by: "assistant", ask: "Add a total" }));
    store.undo();
    expect([store.getRaw(3, 1), store.getRaw(1, 1)]).toEqual(["", "1000"]);
    expect((await jobOf(job)).outcome).toMatchObject({ count: 2, undo: "ready" });
    mine.close();
  });

  it("works in a spreadsheet that nobody has opened yet", async () => {
    const file = (await req("POST", "/files", { name: "Blank", kind: "sheet", parentId: null })).json.file.id;
    const { id } = await ask("On the other tab", { file: { id: file } });
    await ended(id);
    // It is opened for the first time while the changes wait, which gives it its first tab.
    const mine = await open(file);
    const store = new SheetStore({ doc: mine.doc, readOnly: false });
    await decide(id);
    await until(() => store.getRaw(2, 2), "the change");
    expect(store.sheets).toHaveLength(1);
    expect((await sheetOf(file)).sheets).toHaveLength(1);
    expect((await sheetOf(file)).getRaw(2, 2)).toBe("here");
    mine.close();
  });

  it("writes on the tab the person is on, and says what a rule left out", async () => {
    const file = await budget("Tabs");
    const mine = await open(file);
    const store = new SheetStore({ doc: mine.doc, readOnly: false });
    store.addSheet("Second");
    const at = store.activeSheet;
    store.setValidation({ r1: 0, c1: 0, r2: 5, c2: 0 }, { kind: "list", values: ["Yes", "No"], strict: true });
    await until(async () => (await sheetOf(file)).sheets.length === 2, "the tab");
    mine.close();
    const { id } = await ask("Say yes in the list", { file: { id: file, here: { at } } });
    await ended(id);
    const s = await decide(id);
    expect(s).toMatchObject({ status: "done", notices: [{ kind: "warn", text: "One cell was left as it was: only one of: Yes, No is accepted there." }] });
    const now = await sheetOf(file);
    expect([now.getRaw(0, 0, at), now.getRaw(1, 0, at), now.getRaw(0, 0, "s1")]).toEqual(["Yes", "", "Item"]);
  });

  it("is given work from Drive", async () => {
    const [first] = (await req("GET", "/files")).json.files as { id: string; kind: string }[];
    expect(first).toBeTruthy();
    await person("gwen").then((c) => (cookie = c));
    const file = await budget();
    const { id } = await ask("Ask the budget for a total", { chat: true });
    const s = await ended(id);
    const child = await ended(s.settled!.runs![0]!.run);
    expect(child).toMatchObject({ status: "review", file: { id: file, kind: "sheet" } });
    await decide(child.id);
    expect((await sheetOf(file)).display(3, 1).text).toBe("1250");
  });
});

describe("the assistant of a document, with nobody there", () => {
  beforeAll(async () => void (cookie = await person("hana")));
  const letter = async (): Promise<string> =>
    (await req("POST", "/files", { name: "Letter", kind: "doc", parentId: null, state: await docStateFromMarkdown("# Plan\n\nWe meet on Monday in the large room.") })).json.file.id;
  const saved = async (id: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, (await currentState(id))!);
    return doc;
  };
  const lines = (doc: Y.Doc) => docBlockTexts(doc).filter(Boolean);

  it("makes approved changes, also in a paragraph that someone changed meanwhile", async () => {
    const file = await letter();
    const { id, job } = await ask("Make it Friday", { file: { id: file } });
    const s = await ended(id);
    expect(s).toMatchObject({ status: "review", title: "Letter", file: { kind: "doc" }, staged: [{}, {}, { summary: "Page setup: header \"Plan\"" }] });
    expect(heard.join("\n")).toContain("[2] (paragraph) We meet on Monday");
    const mine = await open(file);
    const text = new DocCopy(mine.doc);
    await docTools({
      fileId: file, doc: mine.doc, title: () => "", state: () => text.state, dispatch: (tr) => text.dispatch(tr), readHtml, drawings: { save: async () => "", load: async () => null },
      page: { get: () => readPageSetup(mine.doc), set: (patch) => writePageSetup(mine.doc, patch) },
    }).apply([{ id: "x", name: "replace_text", arguments: { find: "large", replace: "small" } }]);
    await until(async () => lines(await saved(file)).join().includes("small"), "the other change");
    const undo = new Y.UndoManager([mine.doc.getXmlFragment(DOC_FRAGMENT), mine.doc.getMap(DOC_PAGE)], { trackedOrigins: new Set([ASSISTANT_ORIGIN]) });
    expect(await decide(id)).toMatchObject({ status: "done", settled: { kind: "applied" } });
    const wanted = ["Plan", "We meet on Friday in the small room.", "See you there."];
    await until(() => lines(mine.doc).length === 3, "the change");
    expect(lines(mine.doc)).toEqual(wanted);
    expect(lines(await saved(file))).toEqual(wanted);
    expect(readPageSetup(await saved(file)).header).toBe("Plan");
    undo.undo();
    expect(lines(mine.doc)).toEqual(["Plan", "We meet on Monday in the small room."]);
    undo.destroy();
    expect((await jobOf(job)).outcome).toMatchObject({ count: 3, undo: "ready" });
    mine.close();
  });

  it("goes on after a restart, and is given work from Drive", async () => {
    cookie = await person("ivo");
    const file = await letter();
    const { id } = await ask("Ask the letter", { chat: true });
    const s = await ended(id);
    const child = await ended(s.settled!.runs![0]!.run);
    expect(child).toMatchObject({ status: "review", file: { id: file, kind: "doc" } });
    await restart();
    expect(await decide(child.id)).toMatchObject({ settled: { kind: "applied" } });
    expect(lines(await saved(file))).toContain("We meet on Friday in the large room.");
  });
});

describe("work that Drive hands to a presentation", () => {
  // A person may ask only so much a minute, and starts with an empty Drive.
  beforeAll(async () => void (cookie = await person("dora")));

  it("begins at once in a file that is there already, and waits with its changes", async () => {
    const file = await deck("Talk");
    const { id } = await ask("Ask the deck for a slide", { chat: true });
    const s = await ended(id);
    expect(s).toMatchObject({ status: "done", settled: { kind: "applied", handoffs: [], runs: [{ file: { id: file, name: "Talk" } }] } });
    const child = await ended(s.settled!.runs![0]!.run);
    expect(child).toMatchObject({ status: "review", file: { id: file }, from: { run: id, research: s.research!.id } });
    expect(await slidesOf(file)).toHaveLength(1);
    // The chat finds it again, with the file as it was, and nobody else does.
    const list = () => req("GET", `/ai/runs?research=${s.research!.id}`).then((r) => r.json.handed as object[]);
    expect(await list()).toEqual([{ at: 0, run: { run: child.id, job: child.job, file: { id: file, kind: "slides", name: "Talk" } } }]);
    const base = (as: string) => app.inject({ method: "GET", url: `/api/ai/runs/${child.id}/file`, headers: { cookie: as } });
    const was = new Y.Doc();
    Y.applyUpdate(was, new Uint8Array((await base(cookie)).rawPayload));
    expect(readSlides(was)).toHaveLength(1);
    expect((await base(await person("evan"))).statusCode).toBe(404);
    await decide(child.id);
    expect((await slidesOf(file)).map((x) => x.elements[0]!.text)[1]).toBe("otters");
    expect(await list()).toEqual([]);
  });

  it("waits until a new file is approved", async () => {
    const { id } = await ask("New deck, filled", { chat: true });
    expect(await ended(id)).toMatchObject({ status: "review" });
    const s = await decide(id);
    expect(s.settled!.runs).toHaveLength(1);
    const child = await ended(s.settled!.runs![0]!.run);
    await decide(child.id);
    expect(await firstText(child.file!.id)).toBe("Named Fresh");
  });

  it("starts from a template, and puts the person's own in place of the examples", async () => {
    const { id } = await ask("A sales deck, filled", { chat: true });
    expect(await ended(id)).toMatchObject({ status: "review" });
    const s = await decide(id);
    const child = await ended(s.settled!.runs![0]!.run);
    expect(child.file).toMatchObject({ name: "Spring", kind: "slides" });
    expect(await firstText(child.file!.id)).toBe("Sales results");
    await decide(child.id);
    expect(await firstText(child.file!.id)).toBe("Named Spring");
  });
});
