import "./own-data";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { patched, type RunEvent, type RunState } from "@gleamsuite/core/agent";
import { buildApp } from "../src/app";
import { config } from "../src/config";
import { db } from "../src/db";
import { docStateFromMarkdown } from "../src/docState";
import { post, type PushMessage } from "../src/push";

/* Requests the server works on by itself: nobody has to watch, and a restart loses and repeats nothing. */

/** A model that answers by what it is asked. `hold` keeps an answer half written until it is let go. */
const model = { calls: 0, asked: [] as string[], held: [] as (() => void)[], cut: 0, places: [] as string[], searches: [] as string[], heard: [] as string[] };
let server: Server;
let app: FastifyInstance;
let cookie = "";
let port = 0;
const base = () => `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;

type Chunk = { text?: string; calls?: [string, object][] };
const send = (res: ServerResponse, c: Chunk) =>
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { ...(c.text ? { content: c.text } : {}), ...(c.calls ? { tool_calls: c.calls.map(([name, args], index) => ({ index, id: `c${model.calls}_${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) } : {}) } }] })}\n\n`);
const finish = (res: ServerResponse, reason: string) => {
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }], usage: { prompt_tokens: 900, completion_tokens: 40 } })}\n\ndata: [DONE]\n\n`);
  res.end();
};

async function respond(raw: string, res: ServerResponse): Promise<void> {
  const { messages } = JSON.parse(raw) as { messages: { role: string; content: unknown }[] };
  const words = (m: { content: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
  const at = messages.findLastIndex((m) => m.role === "user");
  const ask = words(messages[at]!);
  const results = messages.slice(at + 1).filter((m) => m.role === "tool").length;
  model.calls++;
  model.asked.push(ask);
  model.heard.push(messages.map(words).join("\n"));
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (/long story|Say nothing/.test(ask)) {
    if (!/Say nothing/.test(ask)) send(res, { text: "Once upon a time " });
    let gone = false;
    res.on("close", () => {
      if (!res.writableEnded) model.cut++;
      gone = true;
    });
    await new Promise<void>((r) => model.held.push(r));
    if (gone) return;
    send(res, { text: "there was an end." });
    return finish(res, "stop");
  }
  if (/Sort out my case/.test(ask) && results < 2) {
    send(res, { calls: [results ? ["search_web", { query: "Zorblatt 4821377 treatment" }] : ["read_items", { items: [1] }]] });
    return finish(res, "tool_calls");
  }
  if (/Zorblatt handed/.test(ask) && !results) {
    send(res, { calls: [["search_web", { query: "Zorblatt 4821377 handed" }]] });
    return finish(res, "tool_calls");
  }
  if (/put that in/.test(ask) && !results) {
    send(res, { calls: [["insert_content", { position: "end", markdown: "Buy at shop.example" }]] });
    return finish(res, "tool_calls");
  }
  if (/two files/.test(ask) && !results) {
    send(res, { calls: [["create_folder", { path: "Trip" }], ["create_document", { name: "Plan", content: "# Plan\n\n- One\n- Two", folder: "Trip" }], ["create_spreadsheet", { name: "Costs", rows: [["Item", "Cost"], ["Train", 20]], folder: "Trip" }]] });
    return finish(res, "tool_calls");
  }
  if (/Hand over/.test(ask) && !results) {
    send(res, { calls: [["create_document", { name: "Report", content: "# Report" }], ["continue_in_file", { item: "Report", request: "Write a report about ships" }]] });
    return finish(res, "tool_calls");
  }
  if (/cafe near me/.test(ask) && !results) {
    send(res, { calls: [["search_web", { query: "cafe" }]] });
    return finish(res, "tool_calls");
  }
  if (/Look up my case/.test(ask) && !results) {
    send(res, { calls: [["search_web", { query: "Zorblatt 4821377 treatment" }]] });
    return finish(res, "tool_calls");
  }
  if (/ask me/.test(ask) && !results) {
    send(res, { calls: [["ask_user", { question: "Which year?", options: ["2025", "2026"] }]] });
    return finish(res, "tool_calls");
  }
  send(res, { text: `You said: ${ask.slice(-60)}` });
  finish(res, "stop");
}

const req = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object, as = cookie) => {
  const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: as }, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, json: res.body && /json/.test(String(res.headers["content-type"])) ? res.json() : null };
};
let keys = 0;
const request = (instruction: string, more: object = {}) => ({
  key: `test-key-${++keys}`, folderId: null, title: "Re:Search", page: true, quick: false, instruction, answering: null, turns: [], used: 0, refs: [], alsoScans: [], web: false, webChoice: false, discover: false, depth: "quick",
  verdicts: [], allowed: [], handed: null, autoApply: false, research: null, keep: true, brought: [], person: { language: "en", zone: "Europe/Berlin", miles: false }, ...more,
});
const ask = async (instruction: string, more: object = {}, as = cookie) => {
  const r = await req("POST", "/ai/runs", request(instruction, more), as);
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  return r.json as { id: string; job: string };
};

/** Someone who watches a run over the network, as a browser does. */
class Watcher {
  state: RunState | null = null;
  last = 0;
  full = 0;
  patches = 0;
  ended = false;
  readonly done: Promise<void>;
  private readonly ctl = new AbortController();
  constructor(id: string, after = 0, state: RunState | null = null, as = cookie) {
    this.state = state;
    this.last = after;
    this.done = (async () => {
      const res = await fetch(`${base()}/api/ai/runs/${id}/events?after=${after}`, { headers: { cookie: as }, signal: this.ctl.signal });
      if (!res.ok) throw new Error(String(res.status));
      let rest = "";
      for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
        rest += part;
        const lines = rest.split("\n\n");
        rest = lines.pop()!;
        for (const l of lines) if (l.startsWith("data: ")) this.take(JSON.parse(l.slice(6)) as RunEvent);
      }
    })().catch((err: Error) => {
      if (err.name !== "AbortError" && !this.ctl.signal.aborted) throw err;
    });
  }
  private take(e: RunEvent) {
    expect(e.n).toBeGreaterThanOrEqual(this.last);
    this.last = e.n;
    if ("end" in e) this.ended = true;
    else if ("state" in e) {
      this.full++;
      this.state = e.state;
    } else {
      this.patches++;
      this.state = patched(this.state!, e.patch);
    }
  }
  leave() {
    this.ctl.abort();
    return this.done;
  }
}
const until = async <T>(what: () => T | Promise<T>, name = "it", ms = 12_000): Promise<NonNullable<T>> => {
  for (const end = Date.now() + ms; ; ) {
    const v = await what();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Waited too long for ${name}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};
const stateOf = async (id: string) => (await db.query<{ view: RunState; phase: string }>("select view, phase from ai_runs where id = $1", [id]))[0]!;
const settled = (id: string) => until(async () => { const r = await stateOf(id); return r.phase === "ended" ? r.view : null; }, `run ${id} to end`);
const jobOf = async (id: string) => (await req("GET", "/ai/jobs")).json.jobs.find((j: { id: string }) => j.id === id);
const tree = async () => ((await req("GET", "/drive/tree")).json.items as { id: string; name: string; kind: string; parentId: string | null }[]);
const letGo = () => model.held.splice(0).forEach((r) => r());

/** Someone of their own for each group of tests: a person may ask only so much a minute. */
async function person(name: string): Promise<void> {
  await db.query("insert into users (id, email, name, password_hash, quota_bytes, is_admin) select $1, $1 || '@example.com', $1, password_hash, quota_bytes, true from users where email = 'ann@example.com' on conflict do nothing", [name]);
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${name}@example.com`, password: "correct horse battery" } });
  cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}

/** A second start of the server on the same data, after a clean stop or a crash. */
async function restart(how: "stop" | "crash"): Promise<void> {
  if (how === "crash") {
    app.runner.vanish();
    // With a database of its own, another server waits until the lease has run out.
    await db.query("update ai_runs set beat_at = now() - interval '1 minute' where phase <> 'ended'");
  } else await app.runner.close();
  const { Runner } = await import("../src/runner");
  app.runner = new Runner(app);
  await app.runner.open();
}

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.url!.startsWith("/osm/")) {
      model.places.push(q.url!);
      const cafe = { osm_type: "node", osm_id: 7, name: "Cafe Noir", lat: "52.3801", lon: "4.9002", boundingbox: ["52.38", "52.3802", "4.9001", "4.9003"], address: { amenity: "Cafe Noir", road: "Damrak", city: "Amsterdam", country: "Netherlands" } };
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([cafe]));
    }
    if (q.url!.startsWith("/search")) {
      model.searches.push(new URL(q.url!, "http://x").searchParams.get("q")!);
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "Cafes", url: "https://cafes.example/", content: "Cafe Noir is open late.", engine: "x" }] }));
    }
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    await respond(raw, res);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  const made = await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Ann", email: "ann@example.com", password: "correct horse battery" } });
  cookie = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  await req("PUT", "/settings/ai", { provider: "custom", model: "m", baseUrl: `http://127.0.0.1:${port}/v1` });
});
afterEach(letGo);
afterAll(async () => {
  letGo();
  await app.close();
  server.close();
});

describe("the switch", () => {
  it("is off to begin with, and then nothing runs on the server", async () => {
    expect((await req("GET", "/ai/config")).json.serverRuns).toBe(false);
    expect((await req("POST", "/ai/runs", request("Hello"))).status).toBe(403);
    expect((await req("PUT", "/settings/ai/mode", { serverRuns: true })).json.serverRuns).toBe(true);
  });
});

describe("a run nobody watches", () => {
  it("answers, saves the answer once, and is listed as a task", async () => {
    const { id, job } = await ask("What is a lighthouse?");
    const s = await settled(id);
    expect(s).toMatchObject({ ended: "done", status: "done", output: "You said: What is a lighthouse?" });
    const { research } = (await req("GET", "/research")).json;
    expect(research).toHaveLength(1);
    const { turns } = (await req("GET", `/research/${research[0].id}`)).json;
    expect(turns).toHaveLength(1);
    expect(turns[0].turn).toMatchObject({ ask: "What is a lighthouse?", said: "You said: What is a lighthouse?" });
    expect(await jobOf(job)).toMatchObject({ status: "done", run: id });
  });

  it("goes on in a topic whose facts were checked, and tells the model what was corrected", async () => {
    await ask("Write it again, please", { verdicts: [["Lettuce likes it cool.", "checked"], ["Peas are blue.", "wrong"], ["Radishes take 2 weeks.", { note: "They take 3 to 4 weeks.", source: "https://garden.example/radish", sent: true }]] });
    await vi.waitFor(() => expect(model.heard.some((h) => h.includes("Write it again, please") && h.includes("They take 3 to 4 weeks."))).toBe(true), { timeout: 10_000 });
    expect((await req("POST", "/ai/runs", request("And now?", { verdicts: [["Peas are blue.", "nonsense"]] }))).status).toBe(400);
  });

  it("asks once, however often the request arrives", async () => {
    const q = request("Only once please");
    const before = model.asked.filter((a) => /Only once/.test(a)).length;
    const got = await Promise.all([1, 2, 3].map(() => req("POST", "/ai/runs", q)));
    expect(new Set(got.map((g) => g.json.id)).size).toBe(1);
    await settled(got[0]!.json.id);
    expect(model.asked.filter((a) => /Only once/.test(a) && !/could do next|suggest/i.test(a)).length - before).toBe(1);
  });
});

describe("watching", () => {
  it("follows live, may leave without stopping anything, and gets the rest on coming back", async () => {
    const { id } = await ask("Tell me a long story");
    const one = new Watcher(id);
    await until(() => one.state?.output.trim() === "Once upon a time", "the first words");
    await one.leave();
    expect(model.cut).toBe(0);
    letGo();
    const s = await settled(id);
    expect(s.output).toBe("Once upon a time there was an end.");
    // Back with the last number: at the same state as if it had never left.
    const two = new Watcher(id, one.last, one.state);
    await two.done;
    expect(two.ended).toBe(true);
    expect(two.state).toMatchObject({ output: "Once upon a time there was an end.", status: "done" });
    const late = new Watcher(id);
    await late.done;
    expect(late.state!.output).toBe(s.output);
  });

  it("sends only what changed to someone who was away for a moment", async () => {
    const { id } = await ask("Another long story");
    const one = new Watcher(id);
    await until(() => one.state?.output, "the first words");
    await one.leave();
    const two = new Watcher(id, one.last, one.state);
    letGo();
    await two.done;
    expect(two.full).toBe(0);
    expect(two.state!.output).toBe("Once upon a time there was an end.");
  });

  it("sends something small after the last event, as Safari's engine may keep a part of it back until then", async () => {
    const { id } = await ask("A long story with a pause");
    const ctl = new AbortController();
    const res = await fetch(`${base()}/api/ai/runs/${id}/events`, { headers: { cookie }, signal: ctl.signal });
    let got = "";
    const reading = (async () => {
      for await (const p of res.body!.pipeThrough(new TextDecoderStream())) got += p;
    })().catch(() => {});
    await until(() => /Once upon a time/.test(got) && /\n\n:\n\n$/.test(got), "the line after it", 3_000);
    ctl.abort();
    await reading;
    letGo();
    await settled(id);
  });

  it("gives what there is and lets go of the connection, for a page out of sight", async () => {
    const { id } = await ask("A long story in the background");
    await until(async () => (await req("GET", "/ai/jobs")).json && model.held.length, "the model");
    const events = async (after: number) => {
      const res = await app.inject({ url: `/api/ai/runs/${id}/events?once=1&after=${after}`, headers: { cookie } });
      return res.body.split("\n\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as RunEvent);
    };
    const [first] = await events(0);
    expect(first).toMatchObject({ state: { id, ended: null } });
    expect((await events(first!.n)).some((e) => "end" in e)).toBe(false);
    letGo();
    await settled(id);
    // It may still think of what to ask next for a moment.
    const rest = await until(async () => {
      const got = await events(first!.n);
      return "end" in got.at(-1)! ? got : null;
    }, "the end");
    expect(await events(rest.at(-1)!.n)).toHaveLength(1);
  });

  it("is only for the person who asked", async () => {
    const { id } = await ask("Something private");
    await db.query("insert into users (id, email, name, password_hash, quota_bytes) select 'bob', 'bob@example.com', 'Bob', password_hash, quota_bytes from users limit 1");
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "bob@example.com", password: "correct horse battery" } });
    const bob = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    for (const [method, url, body] of [["GET", "events"], ["POST", "stop", {}], ["POST", "decide", { apply: true }], ["POST", "answer", { text: "x" }], ["POST", "say", { say: "enough" }]] as const) {
      expect((await req(method, `/ai/runs/${id}/${url}`, body, bob)).status, url).toBe(404);
      expect((await req(method, `/ai/runs/${id}/${url}`, body, "")).status, url).toBe(401);
    }
    expect((await req("POST", "/ai/runs", request("Go on", { research: (await settled(id)).research!.id }), bob)).status).toBe(404);
    // The header a run shows to its own server is worth nothing from outside.
    expect((await app.inject({ url: "/api/research", headers: { "x-gs-run": "guess" } })).statusCode).toBe(401);
  });
});

describe("stopping", () => {
  it("stops the model at once and keeps what was written", async () => {
    const { id, job } = await ask("A long story to stop");
    const w = new Watcher(id);
    await until(() => w.state?.output, "the first words");
    const cut = model.cut;
    await req("POST", `/ai/jobs/${job}/stop`);
    const s = await settled(id);
    expect(s).toMatchObject({ ended: "stopped", status: "stopped" });
    expect(s.output.trim()).toBe("Once upon a time");
    await until(() => model.cut > cut, "the model to be cut off");
    await w.done;
  });

  it("stops the runs of someone whose account is switched off", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email: "bob@example.com", password: "correct horse battery" } });
    const bob = res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const { id } = await ask("A long story by Bob", {}, bob);
    await until(() => model.held.length, "the model");
    await db.query("update users set disabled_at = now() where id = 'bob'");
    expect((await settled(id)).ended).not.toBe("done");
  });
});

describe("a restart in the middle", () => {
  beforeAll(() => person("cleo"));
  for (const how of ["stop", "crash"] as const) {
    it(`goes on after a ${how}, and the whole answer is there once`, async () => {
      const { id } = await ask(`A long story with a ${how}`);
      const w = new Watcher(id);
      await until(() => w.state?.output, "the first words");
      await w.leave();
      await restart(how);
      // The step that was cut off is asked again from its start.
      await until(() => model.held.length >= 2, "the model to be asked again");
      letGo();
      const s = await settled(id);
      expect(s).toMatchObject({ ended: "done", output: "Once upon a time there was an end." });
      const { turns } = (await req("GET", `/research/${s.research!.id}`)).json;
      expect(turns.map((t: { turn: { said: string } }) => t.turn.said)).toEqual(["Once upon a time there was an end."]);
      const named = (await req("GET", "/research")).json.research.filter((r: { title: string }) => r.title.includes(how));
      expect(named).toHaveLength(1);
    });
  }
});

// The built-in database is never open in two servers.
describe.skipIf(!config.databaseUrl)("two servers with one database", () => {
  it("leave each other's requests alone, and take over from one that is gone", async () => {
    await person("ivy");
    const { Runner } = await import("../src/runner");
    const { id } = await ask("A long story between two servers");
    await until(() => model.held.length, "the model");
    const first = app.runner;
    const second = new Runner(app);
    await second.open();
    expect(second.get(id)).toBeUndefined();
    // The first one hangs, and comes to when the second has it already.
    await db.query("update ai_runs set beat_at = now() - interval '1 minute' where id = $1", [id]);
    await (second as unknown as { beat(): Promise<void> }).beat();
    expect(second.get(id)).toBeDefined();
    await (first as unknown as { beat(): Promise<void> }).beat();
    await until(() => !first.get(id), "the first to let go");
    await until(() => model.held.length >= 2, "the second to ask again");
    letGo();
    const s = await settled(id);
    expect(s).toMatchObject({ ended: "done", output: "Once upon a time there was an end." });
    expect((await req("GET", `/research/${s.research!.id}`)).json.turns).toHaveLength(1);
    await second.close();
  });
});

describe("changes in Drive", () => {
  beforeAll(() => person("dan"));
  const inTrip = async () => {
    const all = await tree();
    return all.map((f) => f.name).filter((n) => ["Trip", "Plan", "Costs"].includes(n)).sort();
  };
  const clear = async () => {
    for (const f of await tree()) await req("PATCH", `/files/${f.id}`, { trashed: true });
  };

  it("wait for the person, and are made once however often they agree", async () => {
    const { id, job } = await ask("Make two files", { autoApply: true });
    const s = await settled(id);
    expect(s).toMatchObject({ status: "review", waits: "always" });
    expect(s.staged).toHaveLength(3);
    expect(await inTrip()).toEqual([]);
    const w = new Watcher(id);
    await until(() => w.state, "what there is to see");
    await Promise.all([1, 2, 3].map(() => req("POST", `/ai/runs/${id}/decide`, { apply: true })));
    await w.done;
    expect(w.state).toMatchObject({ status: "done", staged: [], settled: { kind: "applied" }, turn: { outcome: "applied" } });
    expect(await inTrip()).toEqual(["Costs", "Plan", "Trip"]);
    const plan = (await tree()).find((f) => f.name === "Plan")!;
    expect((await req("POST", "/ai/read", { ids: [plan.id] })).json.files[0].text).toMatch(/Plan[\s\S]*One[\s\S]*Two/);
    // The task can take them back.
    expect((await jobOf(job)).outcome).toMatchObject({ count: 3, undo: "ready" });
    expect((await req("GET", `/ai/jobs/${job}/undo`)).json.steps).toHaveLength(3);
    await clear();
  });

  it("are made once when the server goes away at any moment", async () => {
    // Cut off before the save it is up to, and once more for good measure.
    for (const at of [1, 2, 3, 4, 5, 6, 7]) {
      if (at % 4 === 1) await person(`dan${at}`);
      const { id, job } = await ask(`Make two files, try ${at}`);
      await settled(id);
      const query = db.query;
      let saves = 0;
      let gone = false;
      db.query = (async (sql: string, params?: unknown[]) => {
        if (/update ai_runs set log/.test(sql) && ++saves === at && !gone) {
          gone = true;
          app.runner.vanish();
          throw new Error("the power went out");
        }
        return query(sql, params);
      }) as typeof db.query;
      // The seventh moment: the task knows what was changed, and the run does not say yet that it is done.
      const tx = db.tx;
      if (at === 7) {
        db.tx = async (run) => {
          await tx(run);
          gone = true;
          app.runner.vanish();
          throw new Error("the power went out");
        };
      }
      try {
        await req("POST", `/ai/runs/${id}/decide`, { apply: true });
        await until(() => gone, `the break at ${at}`);
      } finally {
        db.query = query;
        db.tx = tx;
      }
      await restart("crash");
      const s = await until(async () => ((await stateOf(id)).view.settled ? (await stateOf(id)).view : null), `the changes after a break at ${at}`);
      expect(s.settled!.kind).toBe("applied");
      expect(await inTrip(), `break at ${at}`).toEqual(["Costs", "Plan", "Trip"]);
      await until(async () => (await stateOf(id)).phase === "ended");
      expect((await jobOf(job)).outcome, `break at ${at}`).toMatchObject({ count: 3 });
      await clear();
    }
  });

  it("hand work on to a new file's assistant, which works on this server", async () => {
    await person("gwen");
    const { id } = await ask("Hand over the writing");
    await settled(id);
    await req("POST", `/ai/runs/${id}/decide`, { apply: true });
    await until(async () => (await stateOf(id)).view.settled && (await stateOf(id)).phase === "ended", "the changes");
    const { handoffs, runs } = (await stateOf(id)).view.settled!;
    expect(handoffs).toEqual([]);
    expect(runs).toMatchObject([{ file: { name: "Report", kind: "doc" } }]);
    await settled(runs![0]!.run);
  });

  it("hand work that could not be begun here to one browser, whoever looks first", async () => {
    await person("gus");
    const { id } = await ask("Hand over the writing");
    await settled(id);
    const refuse = vi.spyOn(app.runner, "ask").mockRejectedValue(new Error("Too much is going on"));
    await req("POST", `/ai/runs/${id}/decide`, { apply: true });
    await until(async () => (await stateOf(id)).view.settled && (await stateOf(id)).phase === "ended", "the changes");
    refuse.mockRestore();
    const got = await Promise.all([1, 2, 3].map(async () => (await req("POST", `/ai/runs/${id}/handoffs`, {})).json.handoffs));
    expect(got.filter((l) => l.length)).toHaveLength(1);
    expect(got.flat()[0]).toMatchObject({ name: "Report", kind: "doc" });
    expect((await stateOf(id)).view.settled!.handoffs).toEqual([]);
  });

  it("can be discarded, once", async () => {
    await person("fay");
    const { id, job } = await ask("Make two files after all");
    await settled(id);
    await req("POST", `/ai/runs/${id}/decide`, { apply: false });
    await req("POST", `/ai/runs/${id}/decide`, { apply: true });
    expect((await stateOf(id)).view).toMatchObject({ settled: { kind: "discarded" }, staged: [] });
    expect(await inTrip()).toEqual([]);
    expect(await jobOf(job)).toMatchObject({ status: "done" });
  });
});

describe("a conversation", () => {
  beforeAll(() => person("eve"));
  it("answers a question from the task list, in the same task", async () => {
    const { id, job } = await ask("Please ask me something");
    const s = await settled(id);
    expect(s).toMatchObject({ status: "asking", question: { text: "Which year?", options: ["2025", "2026"] } });
    expect(await jobOf(job)).toMatchObject({ status: "asking", live: { question: { text: "Which year?" } } });
    const got = await Promise.all(["2026", "2025"].map((text) => req("POST", `/ai/jobs/${job}/answer`, { text })));
    const next = got.find((g) => g.status === 200)!.json.run as string;
    const after = await settled(next);
    expect(after.turns).toHaveLength(1);
    expect(after.asked.answering).toBe("Which year?");
    expect(after.research!.id).toBe(s.research!.id);
    expect((await jobOf(job)).run).toBe(next);
    expect((await stateOf(id)).view.next).toBe(next);
  });

  it("takes everyone who looks at the last request along to the next one", async () => {
    const first = await ask("Make two files, then something else");
    await settled(first.id);
    const elsewhere = new Watcher(first.id);
    await until(() => elsewhere.state?.staged.length, "the changes");
    const second = await ask("Something else instead", { previous: first.id });
    await until(() => elsewhere.state?.next === second.id, "the way to the next request");
    // The changes went away with the new request, on every device.
    expect(elsewhere.state).toMatchObject({ staged: [], status: "done" });
    expect((await req("POST", `/ai/runs/${first.id}/decide`, { apply: true })).status).toBe(409);
    await elsewhere.leave();
    await settled(second.id);
  });

  it("is found again by its research while it is open, and not after", async () => {
    const { id } = await ask("A long story to come back to");
    const research = await until(async () => (await stateOf(id)).view.research?.id, "its research");
    expect((await req("GET", `/ai/runs?research=${research}`)).json).toEqual({ run: id, handed: [] });
    expect((await req("GET", `/ai/runs/${id}`)).json).toMatchObject({ research: { id: research }, page: true });
    // Listed before the model is asked: only from then on is there something to let go.
    await until(() => model.held.length, "the model");
    letGo();
    await settled(id);
    expect((await req("GET", `/ai/runs?research=${research}`)).json).toEqual({ run: null, handed: [] });
  });

  it("in Drive's own panel is no research unless something was looked up", async () => {
    const before = (await req("GET", "/research")).json.research.length;
    const { id } = await ask("Which of my files is the largest?", { page: false });
    expect(await settled(id)).toMatchObject({ status: "done", research: null });
    expect((await req("GET", "/research")).json.research).toHaveLength(before);
  });

  it("takes messages while it works, and asks those that waited afterwards", async () => {
    const { id } = await ask("A long story with more to come");
    await until(() => model.held.length, "the model");
    expect((await req("POST", `/ai/runs/${id}/say`, { say: "message", id: "m1", text: "And what about ships?", now: false })).status).toBe(200);
    expect((await req("POST", `/ai/runs/${id}/say`, { say: "message", id: "m1", text: "And what about ships?", now: false })).status).toBe(200);
    letGo();
    const next = await until(async () => (await stateOf(id)).view.next, "the next request");
    const s = await settled(next);
    expect(s.output).toContain("And what about ships?");
    expect(s.turns.map((t) => t.said)).toEqual(["Once upon a time there was an end."]);
  });
});

describe("a chat in the app", () => {
  /** As a phone asks: only what is new goes along. */
  const chat = (text: string, more: object = {}) => ask(text, { page: false, chat: true, title: "Chat", ...more });
  const chats = async (query = "") => (await req("GET", `/chats${query}`)).json as { on: boolean; chats: { id: string; title: string; chat: boolean; state: string | null; found?: string }[]; next: string | null };
  beforeAll(() => person("jo"));

  it("needs the app or the switch to be on", async () => {
    expect((await req("GET", "/settings/branding")).json.app).toBe(false);
    await req("PUT", "/settings/ai/mode", { serverRuns: false });
    expect((await req("POST", "/ai/runs", request("Hello", { page: false, chat: true }))).status).toBe(403);
    expect((await req("PUT", "/settings/app", { on: true })).json).toEqual({ on: true });
    expect((await req("GET", "/settings/branding")).json.app).toBe(true);
    await settled((await chat("Hello there")).id);
    expect((await req("PUT", "/settings/app", { on: "yes" })).status).toBe(400);
  });

  it("is kept from its first question on, in a list of its own", async () => {
    const { id } = await chat("Tell me a long story about otters");
    const working = await until(async () => (await chats()).chats.find((c) => /otters/.test(c.title)), "the chat to be listed");
    expect(working).toMatchObject({ chat: true, state: "working" });
    await until(() => model.held.length, "the model");
    letGo();
    const s = await settled(id);
    expect(s.research!.id).toBe(working.id);
    expect((await chats()).chats[0]).toMatchObject({ id: working.id, state: null });
    // Not among the research.
    expect((await req("GET", "/research")).json.research).toEqual([]);
    expect((await req("GET", `/research/${working.id}`)).json.info.chat).toBe(true);
  });

  it("keeps an answer that was broken off, and the question when nothing came of it", async () => {
    const said = async (research: string) => ((await req("GET", `/research/${research}`)).json.turns as { turn: { ask: string; said: string } }[]).map((t) => [t.turn.ask, t.turn.said.trim()]);
    const half = await chat("A long story to break off");
    const w = new Watcher(half.id);
    await until(() => w.state?.output, "the first words");
    await req("POST", `/ai/jobs/${half.job}/stop`);
    const id = (await settled(half.id)).research!.id;
    expect(await said(id)).toEqual([["A long story to break off", "Once upon a time"]]);
    const none = await chat("Say nothing until I stop you", { research: id });
    await until(() => model.asked.some((a) => /Say nothing/.test(a)), "the model to be asked");
    await req("POST", `/ai/jobs/${none.job}/stop`);
    const s = await settled(none.id);
    expect(s).toMatchObject({ ended: "stopped", output: "" });
    expect((await said(id))[1]).toEqual(["Say nothing until I stop you", ""]);
    // Going on after it works as ever.
    expect((await settled((await chat("And now?", { research: id })).id)).ended).toBe("done");
    expect(await said(id)).toHaveLength(3);
  });

  it("goes on from what the server knows was said", async () => {
    const first = await settled((await chat("My cat is called Miso")).id);
    const second = await settled((await chat("What is her name", { research: first.research!.id, previous: first.id })).id);
    expect(second.turns.map((t) => t.ask)).toEqual(["My cat is called Miso"]);
    // The model heard it too, with a word about where it is asked.
    const heard = model.heard.find((h) => /What is her name/.test(h))!;
    expect(heard).toContain("My cat is called Miso");
    expect(heard).toContain("A chat, often read on a phone.");
    const saved = (await req("GET", `/research/${first.research!.id}`)).json.turns as { turn: { ask: string } }[];
    expect(saved.map((t) => t.turn.ask)).toEqual(["My cat is called Miso", "What is her name"]);
  });

  it("finds words in chats and in research, taken as they are", async () => {
    await settled((await ask("Research about 100% wool")).id);
    const both = await chats("?q=wool");
    expect(both.chats).toMatchObject([{ chat: false, title: "100% wool" }]);
    expect((await chats("?q=miso")).chats[0]!.found).toMatch(/Miso/);
    expect((await chats("?q=" + encodeURIComponent("100%"))).chats).toHaveLength(1);
    expect((await chats("?q=" + encodeURIComponent("%"))).chats).toHaveLength(1);
  });

  it("comes a page at a time, each chat once", async () => {
    await db.query("insert into research (id, user_id, title, kind, updated_at) select 'c' || n, 'jo', 'Old chat ' || n, 'chat', '2020-01-01' from generate_series(1, 90) n");
    await db.query("insert into research_turns (id, research_id, key, n, turn, size) select 't' || n, 'c' || n, 'key', 1, '{\"ask\":\"a\",\"said\":\"b\"}', 1 from generate_series(1, 90) n");
    const seen: string[] = [];
    for (let next: string | null = ""; next !== null; ) {
      const page = await chats(next ? `?before=${encodeURIComponent(next)}` : "");
      seen.push(...page.chats.map((c) => c.id));
      next = page.next;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBeGreaterThan(90);
    expect((await req("GET", "/chats?before=nonsense")).status).toBe(400);
  });

  it("goes to the trash and back, and is nobody else's", async () => {
    const id = (await chats("?q=otters")).chats[0]!.id;
    await req("PATCH", `/research/${id}`, { trashed: true });
    expect((await chats("?q=otters")).chats).toEqual([]);
    expect((await req("GET", "/research?trash=1")).json.research).toMatchObject([{ id, chat: true }]);
    await req("PATCH", `/research/${id}`, { trashed: false });
    const mine = cookie;
    await person("kim");
    expect((await chats()).chats).toEqual([]);
    expect((await req("POST", "/ai/runs", request("Go on", { page: false, chat: true, research: id }))).status).toBe(404);
    cookie = mine;
    expect((await chats("?q=otters")).chats).toHaveLength(1);
  });

  it("becomes research when that is asked for, and a quick question becomes a chat", async () => {
    const one = await settled((await chat("What is moss")).id);
    const deeper = await settled((await chat("Look deeper into moss", { page: true, research: one.research!.id, previous: one.id })).id);
    expect(deeper.turns.map((t) => t.ask)).toEqual(["What is moss"]);
    expect((await req("GET", "/research")).json.research.map((r: { id: string }) => r.id)).toContain(one.research!.id);
    const quick = await settled((await ask("Quick one about ferns", { quick: true })).id);
    expect((await chats()).chats.map((c) => c.id)).not.toContain(quick.research!.id);
    await settled((await chat("And in winter", { research: quick.research!.id })).id);
    expect((await chats()).chats[0]!.id).toBe(quick.research!.id);
  });

  it("goes on without being kept where nothing is", async () => {
    await req("PUT", "/settings/research", { on: false });
    try {
      const first = await settled((await chat("My dog is called Pepper")).id);
      expect(first).toMatchObject({ research: null, problem: null, status: "done" });
      const second = await settled((await chat("And his name", { previous: first.id })).id);
      expect(second.turns.map((t) => t.ask)).toEqual(["My dog is called Pepper"]);
      expect((await chats()).on).toBe(false);
    } finally {
      await req("PUT", "/settings/research", { on: true });
      await req("PUT", "/settings/app", { on: false });
      await req("PUT", "/settings/ai/mode", { serverRuns: true });
    }
  });

  it("keeps how answers come in, how a voice is drawn, and Ramble with the account", async () => {
    expect((await req("GET", "/auth/me")).json.user.prefs).toEqual({});
    await req("PATCH", "/auth/me", { prefs: { effect: "rain" } });
    expect((await req("PATCH", "/auth/me", { prefs: { ramble: true } })).json.user.prefs).toEqual({ effect: "rain", ramble: true });
    expect((await req("PATCH", "/auth/me", { prefs: { voice: "bars" } })).json.user.prefs).toEqual({ effect: "rain", ramble: true, voice: "bars" });
    expect((await req("PATCH", "/auth/me", { prefs: { squish: "side" } })).json.user.prefs).toMatchObject({ voice: "bars", squish: "side" });
    for (const prefs of [{ effect: "confetti" }, { voice: "sparks" }, { squish: "round" }]) expect((await req("PATCH", "/auth/me", { prefs })).status).toBe(400);
  });
});

describe("what it asks on the way", () => {
  beforeAll(async () => {
    await person("hal");
    (config.maps as { places: string }).places = `http://127.0.0.1:${port}/osm`;
    await req("PUT", "/settings/ai/web", { url: `http://127.0.0.1:${port}`, enabled: true });
  });

  it("where the person is: used for the answer, and written down nowhere", async () => {
    const { id } = await ask("Find a cafe near me", { web: true });
    const w = new Watcher(id);
    await until(() => w.state?.where, "the question where they are");
    // Not a guess, and nothing left the server so far.
    expect(model.places).toEqual([]);
    const point = { lat: 52.3712345, lon: 4.8934567 };
    expect((await req("POST", `/ai/runs/${id}/say`, { say: "where", point })).status).toBe(200);
    const s = await settled(id);
    await w.done;
    expect(s.status).toBe("done");
    expect(w.state!.map?.places.map((p) => p.name)).toEqual(["Cafe Noir"]);
    // The map service hears of the neighbourhood only.
    expect(model.places.length).toBeGreaterThan(0);
    expect(model.places.join()).not.toMatch(/52\.3712|4\.8934/);
    for (const table of ["ai_runs", "ai_jobs", "research_turns", "research"]) {
      const [row] = await db.query<{ all: string }>(`select coalesce(string_agg(t::text, ' '), '') as all from ${table} t`);
      // Without the times: a row written at 20:48:52.371 is no place.
      expect(row!.all.replace(/\d\d:\d\d:\d\d(\.\d+)?/g, ""), table).not.toMatch(/52\.371|4\.893/);
    }
  });

  it("before a search that holds details of an attached file", async () => {
    const { file } = (await req("POST", "/files", { name: "Letter", kind: "doc", state: await docStateFromMarkdown("# Letter\n\nDear Mx Zorblatt, your case number is 4821377 and the clinic will call.") })).json;
    const { id } = await ask("Look up my case", { web: true, refs: [file.id] });
    const held = await until(async () => {
      const w = new Watcher(id);
      await until(() => w.state, "the state");
      await w.leave();
      return w.state!.held;
    }, "the question before the search");
    expect(held.name).toBe("Letter");
    const searches = model.searches.length;
    await req("POST", `/ai/runs/${id}/say`, { say: "search", choice: "without" });
    expect((await settled(id)).status).toBe("done");
    expect(model.searches).toHaveLength(searches);
    expect(model.searches.join()).not.toMatch(/Zorblatt/);
  });

  it("also when the assistant opened that file by itself, or was sent into it with words of its own", async () => {
    const before = cookie;
    await person("bea");
    const { file } = (await req("POST", "/files", { name: "Letter", kind: "doc", state: await docStateFromMarkdown("# Letter\n\nDear Mx Zorblatt, your case number is 4821377 and the clinic will call.") })).json;
    const searches = model.searches.length;
    for (const [words, more] of [["Sort out my case", { page: false, chat: true }], ["Look up Zorblatt handed 4821377", { page: false, file: { id: file.id }, handed: "review" }]] as const) {
      const { id } = await ask(words, { web: true, ...more });
      const held = await until(async () => {
        const w = new Watcher(id);
        await until(() => w.state, "the state");
        await w.leave();
        return w.state!.held ?? (w.state!.ended ? { name: JSON.stringify(w.state) } : null);
      }, "the question before the search");
      expect(held.name).toBe("Letter");
      await req("POST", `/ai/runs/${id}/say`, { say: "search", choice: "without" });
      await settled(id);
    }
    expect(model.searches).toHaveLength(searches);
    cookie = before;
  });

  it("goes on without an answer when nobody gives one", async () => {
    app.runner.patience = 300;
    const { id } = await ask("Another cafe near me", { web: true });
    expect(await settled(id)).toMatchObject({ status: "done", where: null, map: null });
  });
});

it("gives up on a document made to keep it busy, and answers others meanwhile", async () => {
  // Quotes in quotes, and more paragraphs than a minute is enough for.
  const [nested, endless] = [">".repeat(50_000) + " x", "a\n\n".repeat(60_000)];
  const refused = Promise.all([expect(docStateFromMarkdown(nested)).rejects.toThrow(/too long or too deeply/), expect(docStateFromMarkdown(endless, 1_500)).rejects.toThrow(/too long or too deeply/)]);
  let slowest = 0;
  for (let i = 0; i < 20; i++) {
    const at = performance.now();
    await req("GET", "/auth/me");
    slowest = Math.max(slowest, performance.now() - at);
    await new Promise((r) => setTimeout(r, 50));
  }
  await refused;
  expect(slowest).toBeLessThan(700);
  expect(await docStateFromMarkdown("Fine again")).toBeTruthy();
});

it("turns Markdown into the same kind of document as the browser does", async () => {
  const { file } = (await req("POST", "/files", { name: "Made", kind: "doc", state: await docStateFromMarkdown("# Title\n\nSome **bold** words.\n\n- [x] done\n- [ ] open\n\n| A | B |\n| --- | --- |\n| 1 | 2 |") })).json;
  expect((await req("POST", "/ai/read", { ids: [file.id] })).json.files[0].text).toMatch(/Title[\s\S]*bold[\s\S]*done[\s\S]*open/);
});

describe("telling the person's devices", () => {
  const told: PushMessage[] = [];
  const send = post.send;
  beforeAll(async () => {
    await person("tom");
    post.send = async (_, text) => void told.push(JSON.parse(text) as PushMessage);
    const { publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const p256dh = Buffer.from(publicKey.export({ type: "spki", format: "der" }).subarray(-65)).toString("base64url");
    const keys = { p256dh, auth: randomBytes(16).toString("base64url") };
    expect((await req("PUT", "/push", { address: { endpoint: "https://web.push.apple.com/tom", keys } })).status).toBe(200);
  });
  afterAll(() => void (post.send = send));
  afterEach(() => void (told.length = 0));
  const quiet = () => new Promise((r) => setTimeout(r, 250));

  it("when an answer is there, and not when the person stopped it", async () => {
    const { id } = await ask("Hello there", { chat: true });
    const { research } = await settled(id);
    await until(() => told.length, "the notification");
    const stopped = await ask("Tell me a long story");
    await until(() => model.held.length, "the model");
    await req("POST", `/ai/runs/${stopped.id}/stop`, {});
    await settled(stopped.id);
    await quiet();
    expect(told).toMatchObject([{ title: "Your answer is ready", body: "", url: `/m/c/${research!.id}` }]);
  });

  it("when a change needs their OK, and when it is asking something", async () => {
    await settled((await ask("Make two files")).id);
    await until(() => told.length, "the notification");
    await settled((await ask("Please ask me")).id);
    await until(() => told.length > 1, "the second one");
    expect(told.map((t) => t.title)).toEqual(["Something needs your OK", "The assistant has a question"]);
  });

  it("when it waits for them on the way", async () => {
    await req("PUT", "/settings/ai/web", { url: `http://127.0.0.1:${port}`, enabled: true });
    app.runner.patience = 60_000;
    const { id } = await ask("Find a cafe near me", { web: true });
    const w = new Watcher(id);
    await until(() => w.state?.where, "the question where they are");
    await until(() => told.length, "the notification");
    expect(told).toMatchObject([{ title: "The assistant has a question", body: "" }]);
    await req("POST", `/ai/runs/${id}/stop`, {});
    await settled(id);
    await w.done;
  });

  it("once for messages that wait in line: with the last answer", async () => {
    const first = await ask("Tell me a long story", { queue: [{ id: "q1", text: "And hello again" }] });
    await until(() => model.held.length, "the model");
    letGo();
    const { next } = await until(async () => { const v = (await stateOf(first.id)).view; return v.next ? v : null; }, "the next one");
    await settled(next!);
    await until(() => told.length, "the notification");
    await quiet();
    expect(told).toHaveLength(1);
  });
});

it("leaves changes for the person when an earlier answer came from the web", async () => {
  const { file } = (await req("POST", "/files", { name: "Notes", kind: "doc", state: await docStateFromMarkdown("# Notes") })).json;
  const page = { title: "Shop", url: "https://shop.example/" };
  const turns = (sources: object[]) => [{ key: "abc12345", ask: "What is best?", said: "Buy at shop.example", proposed: [], ...(sources.length ? { sources } : {}), outcome: "none" }];
  for (const [sources, waits] of [[[page], "web"], [[], null]] as const) {
    const { id } = await ask("put that in", { page: false, file: { id: file.id }, autoApply: true, keep: false, turns: turns([...sources]) });
    const s = await settled(id);
    expect(s.status, JSON.stringify(s.notices)).toBe(waits ? "review" : "done");
    expect(s.waits).toBe(waits);
  }
});

it("cuts an answer short when the lock closes", async () => {
  const before = cookie;
  await person("dan");
  await req("PUT", "/auth/lock", { after: 0 });
  const res = await fetch(`${base()}/api/ai/agent`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ module: "drive", fileId: "", messages: [{ role: "user", content: "long story" }] }) });
  let got = "";
  const reading = (async () => {
    for await (const p of res.body!.pipeThrough(new TextDecoderStream())) got += p;
  })().catch(() => "cut");
  await until(() => got.includes("Once"), "the first words");
  expect((await req("POST", "/auth/lock")).status).toBe(200);
  expect(await reading).toBe("cut");
  letGo();
  expect(got).not.toMatch(/there was an end/);
  cookie = before;
});

it("works on ten requests of one person at most, also when they all come at once", async () => {
  const before = cookie;
  await person("eve");
  const got = await Promise.all(Array.from({ length: 25 }, () => req("POST", "/ai/runs", request("Say nothing"))));
  const taken = got.filter((g) => g.status === 200);
  expect(taken).toHaveLength(10);
  expect(new Set(got.map((g) => g.status))).toEqual(new Set([200, 429]));
  await Promise.all(taken.map((g) => req("POST", `/ai/runs/${g.json.id}/stop`)));
  letGo();
  cookie = before;
});

describe("programs", () => {
  const page = (n: number) => `<!doctype html>\n<title>Tips</title>\n<p>${n}</p>\n<script>\nlet add = ${n};\n</script>`;
  const turn = (key: string, ask: string, text: string) => ({ key, ask, said: `Here it is.\n\n\`\`\`html\n${text}\n\`\`\``, proposed: [], outcome: "none" });
  const turns = [turn("turn-aaaa", "Make a tip counter", page(1)), turn("turn-bbbb", "Now by two", page(2))];
  const heard = async (instruction: string, more: object = {}) => {
    const from = model.heard.length;
    await settled((await ask(instruction, { turns, ...more })).id);
    return model.heard.slice(from).find((h) => h.includes(instruction))!;
  };

  it("go along once, as they are now or as the version that is on", async () => {
    const before = cookie;
    await person("fay");
    const now = await heard("Make the button bigger");
    expect(now).toContain("<code_now>");
    expect(now).toContain("let add = 2;");
    expect(now).not.toContain("let add = 1;");
    expect(now).toContain("The program stood here");
    const older = await heard("Make the button smaller", { on: "turn-aaaa" });
    expect(older).toContain("let add = 1;");
    expect(older).not.toContain("let add = 2;");
    cookie = before;
  });

  it("are switched on and off by an admin only, and then nobody is told how to write them", async () => {
    const before = cookie;
    await person("gil");
    expect((await req("GET", "/ai/config")).json.runCode).toBe(true);
    await db.query("update users set is_admin = false where id = 'gil'");
    expect((await req("PUT", "/settings/ai/mode", { runCode: false })).status).toBe(403);
    await db.query("update users set is_admin = true where id = 'gil'");
    expect((await req("PUT", "/settings/ai/mode", { runCode: false })).json.runCode).toBe(false);
    const off = await heard("Make the button round");
    expect(off).not.toContain("<code_now>");
    expect(off).not.toContain("so it has to work as it stands");
    await req("PUT", "/settings/ai/mode", { runCode: true });
    expect(await heard("Make the button square")).toContain("so it has to work as it stands");
    cookie = before;
  });
});
