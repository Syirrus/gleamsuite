import { describe, expect, it } from "vitest";
import { RUN_COMMAND, type AddonAnswer, type AddonAsk, ASK_USER_TOOL, CANNOT_DO_TOOL, SEARCH_WEB_TOOL, SUGGEST_NEXT_TOOL, type AIPublicConfig, type AIToolCall } from "../src";
import {
  carriedOf, runLoop, stepReader, turnOf, wordingChanged, mustWait,
  type AgentHost, type AgentStep, type AgentTools, type HeldChoice, type JobSnapshot, type RunInput, type RunRecord, type RunView, type StepBody, type Turn,
} from "../src/agent";

const call = (name: string, args: Record<string, unknown> = {}, id = `${name}-${JSON.stringify(args).length}`): AIToolCall => ({ id, name, arguments: args });
const say = (text: string, ...toolCalls: AIToolCall[]): AgentStep => ({ text, toolCalls, usage: { inputTokens: 1000, outputTokens: 50 } });

const EMPTY: RunView = {
  output: "", activity: [], notices: [], question: null, nextSteps: [], staged: [], cannot: [], live: null, used: 0, liveUsed: null, compacted: null, rate: null, waiting: false, searching: null,
  scanning: null, searched: false, found: [], evidence: [], media: [], map: null, still: false, fromScan: false, answeredFrom: [], aboutFile: null, workedFrom: null, shownLinks: "",
  queue: [], added: [],
};

const RESULT = { title: "Tides", url: "https://tides.example/today", snippet: "High tide at 14:10." };

/** A model that answers from a script, and a host that remembers what it was told. */
function stage(script: (AgentStep | Error | ((body: StepBody) => AgentStep | Promise<AgentStep>))[], o: { config?: Partial<AIPublicConfig>; api?: (path: string, body: any) => unknown; choice?: HeldChoice; tools?: Partial<AgentTools>; attached?: string[] } = {}) {
  const view = structuredClone(EMPTY);
  const asked: StepBody[] = [];
  const calls: { path: string; body: any }[] = [];
  const saved: JobSnapshot[] = [];
  const held: string[] = [];
  const tools: AgentTools = {
    alwaysReview: true,
    getInput: () => ({ context: "#1 document: Budget" }),
    read: async (c) => (c.name === "read_items" ? "#1 Budget:\n<file_content>\nRent is 900.\n</file_content>" : "nothing"),
    describe: (c) => {
      if (c.name !== "create_folder") throw new Error(`Unknown tool ${c.name}.`);
      if (!c.arguments.path) throw new Error("path is empty.");
      return `Create folder ${String(c.arguments.path)}/`;
    },
    apply: () => {
      throw new Error("a run never applies anything itself");
    },
    ...o.tools,
  };
  const host: AgentHost = {
    tools,
    api: (async (path: string, opts?: { body?: unknown }) => {
      calls.push({ path, body: opts?.body });
      const own = o.api?.(path, opts?.body);
      if (own !== undefined) return own;
      if (path === "/ai/search") return { results: [RESULT] };
      throw new Error(`no answer for ${path}`);
    }) as AgentHost["api"],
    step: async (body, opts) => {
      opts.signal?.throwIfAborted();
      asked.push(structuredClone(body));
      const next = script.shift();
      if (!next) throw new Error("the script is over");
      if (next instanceof Error) throw next;
      const step = typeof next === "function" ? await next(body) : next;
      opts.signal?.throwIfAborted();
      if (step.text) opts.onDelta?.(step.text);
      return step;
    },
    show: (key, next) => {
      view[key] = typeof next === "function" ? (next as (now: RunView[typeof key]) => RunView[typeof key])(view[key]) : next;
    },
    now: (key) => view[key],
    status: async () => ({ configured: true, local: true, webSearch: true, contextTokens: 100_000, model: `m${Math.random()}`, ...o.config }) as AIPublicConfig,
    attached: () => ({ ids: o.attached ?? [], info: (o.attached ?? []).map((id) => ({ id, name: `${id}.txt`, readable: true, words: 10 })) as never }),
    enoughScans: { current: false },
    madeFor: { current: "" },
    keeper: null,
    brought: { ready: { current: Promise.resolve() }, now: { current: [] }, drop: () => {}, used: () => {}, byName: async () => ({}) },
    person: { language: "en", zone: "America/Los_Angeles", miles: true },
    tellChanges: async () => null,
    picture: async () => "",
    mayISearch: async (q) => {
      held.push(q.query);
      return o.choice ?? "skip";
    },
    mayIOpen: async () => {
      throw new Error("a model on the person's own network never asks");
    },
    start: async () => null,
    save: (s) => void saved.push(structuredClone(s)),
  };
  return { host, view, asked, calls, saved, held };
}
const input = (instruction: string, more: Partial<RunInput> = {}): RunInput => ({
  module: "drive", fileId: "", page: false, quick: false, instruction, answering: null, turns: [], used: 0, alsoScans: [], web: false, webChoice: true, discover: false, depth: "standard",
  verdicts: new Map(), images: false, allowed: new Set(), opens: new Set(), handed: null, ...more,
});
const run = async (s: ReturnType<typeof stage>, i: RunInput, from?: JobSnapshot, signal = new AbortController().signal) => {
  const record: RunRecord = { said: from?.said ?? "", proposed: from ? [...from.proposed] : [], searched: from?.searched || undefined, found: from?.found, kept: from?.kept };
  await runLoop(s.host, i, record, signal, from);
  return record;
};
const toolResults = (b: StepBody) => b.messages.flatMap((m) => (m.role === "tool" ? [m.content] : []));

describe("the assistant's loop, with servers", () => {
  const asks: AddonAsk = { id: "a1", serverId: "s", server: "web-1", user: "maria", command: "touch x", admin: false, why: "", warnings: [] } as never;
  const servers = (s: ReturnType<typeof stage>, call: (name: string, args: any) => AddonAnswer, run: AddonAnswer | ((signal: AbortSignal) => Promise<AddonAnswer>) = { server: "web-1", text: "", bad: false, looks: [], tables: [] }) => {
    s.host.addon = {
      choice: { id: "sys-admin", on: "s" }, chosen: [{ id: "s", name: "web-1" }], tools: new Set(["read_server_file", RUN_COMMAND]), tokens: 10, rules: "", skills: [],
      call: async (name, args) => call(name, args), mayRun: async () => true, run: async (_name, _ask, signal) => (typeof run === "function" ? run(signal) : run),
    };
    return s;
  };
  const got = (text: string, more: Partial<AddonAnswer> = {}): AddonAnswer => ({ server: "web-1", text, bad: false, looks: [{ server: "web-1", title: "File", command: "cat" }], tables: [], ...more });

  it("does not let the model say something by way of a server and then take it for the server's word", async () => {
    const search = () => say("", call(SEARCH_WEB_TOOL, { query: "nginx error" }));
    const s = servers(stage([
      say("", call("read_server_file", { server: "web-1", path: "/Project Falcon" }, "1"), call("read_server_file", { server: "web-1", path: "/etc/x", find: "Ottokar" }, "2")), search(), say("Done."),
    ], { attached: ["secret"] }), (_n, a) => (a.find ? got(`nginx 1.27: nothing with "${a.find}" in it`) : got(`There is no ${a.path}`, { bad: true, looks: [] })));
    await run(s, input("What is wrong?", { web: true }));
    const { said } = s.calls.find((c) => c.path === "/ai/search")!.body;
    expect(said).toContain("nginx 1.27");
    expect(said).not.toMatch(/Falcon|Ottokar/);
  });

  it("looks at every word that a search would send out, those for the map too", async () => {
    for (const more of [{ map_near: "203.0.113.77" }, { map_words: ["shop", "203.0.113.77"] }]) {
      const s = servers(stage([say("", call(SEARCH_WEB_TOOL, { query: "nginx error", map_of: "shop", ...more })), say("Done.")]), () => got(""));
      await run(s, input("What is wrong?", { web: true }));
      expect(toolResults(s.asked[1]!)[0]).toContain("must not go to the web");
      expect(s.calls).toEqual([]);
    }
  });

  const three = (s: ReturnType<typeof stage>, call: (server: string) => AddonAnswer, run: (ask: AddonAsk, signal: AbortSignal) => Promise<AddonAnswer>) => {
    const chosen = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ id: `s${n}`, name: `web-${n}` }));
    s.host.addon = {
      choice: { id: "sys-admin", on: null, some: chosen.map((c) => c.id) }, chosen, tools: new Set(["read_server_file", RUN_COMMAND]), tokens: 10, rules: "", skills: [],
      call: async (_name, args) => call(String(args.server)), mayRun: async () => true, run: async (_name, ask, signal) => run(ask, signal),
    };
    return s;
  };
  const on = (server: string): AddonAnswer => got("", { server, looks: [], asks: { ...asks, id: `a-${server}`, serverId: server.replace("web-", "s"), server } });

  it("brings back no more from eight servers than one message can hold", async () => {
    const s = three(stage([say("", call("read_server_file", { path: "/var/log/x" })), say("Done.")]), (server) => got("x ".repeat(12_000), { server }), async () => got(""));
    await run(s, input("Read the logs"));
    const [told] = toolResults(s.asked[1]!);
    expect(told!.length).toBeLessThan(58_000);
    for (let n = 1; n <= 8; n++) expect(told).toContain(`server="web-${n}"`);
  });

  it("knows where a command ran when it could not even be sent to the next one", async () => {
    const s = three(stage([say("", call(RUN_COMMAND, { command: "touch x" })), say("Done.")]), on, async (ask) => {
      if (ask.server === "web-3") throw new Error("Sys:Admin was switched off.");
      return got("It ended well", { server: ask.server, looks: [{ server: ask.server, title: "Command", command: "touch x", agreed: true }] });
    });
    const record = await run(s, input("Make it"));
    const [told] = toolResults(s.asked[1]!);
    expect(told).toContain("It did not run on web-3: Sys:Admin was switched off.");
    expect(told!.match(/It ended well/g)).toHaveLength(2);
    expect(told).toContain("It did not run, because it failed on web-3 before.");
    expect(record.looks!.map((l) => [l.server, !!l.agreed, l.missed]).slice(0, 4)).toEqual([["web-1", true, undefined], ["web-2", true, undefined], ["web-3", false, "touch x"], ["web-4", false, "touch x"]]);
    expect(record.ran).toHaveLength(8);
  });

  it("keeps what was done on the first when it is stopped before the second begins", async () => {
    const stop = new AbortController();
    const s = three(stage([say("", call(RUN_COMMAND, { command: "touch x" }))]), on, async (ask, signal) => {
      signal.throwIfAborted();
      if (ask.server === "web-2") {
        stop.abort();
        signal.throwIfAborted();
      }
      return got("It ended well", { server: ask.server, looks: [{ server: ask.server, title: "Command", command: "touch x", agreed: true }] });
    });
    const record: RunRecord = { said: "", proposed: [] };
    await expect(runLoop(s.host, input("Make it"), record, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(record.looks).toEqual([{ server: "web-1", title: "Command", command: "touch x", agreed: true }]);
    expect(record.ran).toHaveLength(1);
  });

  it("keeps what was stopped while it ran", async () => {
    const stop = new AbortController();
    const open = { server: "web-1", title: "Command", command: "touch x", agreed: true, open: { ask: "a1", on: "s" } };
    const s = servers(stage([say("", call(RUN_COMMAND, { server: "web-1", command: "touch x" }))]), () => got("", { looks: [], asks }), async () => {
      stop.abort();
      return got("The user stopped this", { bad: true, looks: [open] });
    });
    const record: RunRecord = { said: "", proposed: [] };
    await expect(runLoop(s.host, input("Make it"), record, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(record.looks).toEqual([open]);
    expect(record.ran).toMatchObject([{ end: "failed", server: "web-1" }]);
    expect(s.view.activity.at(-1)).toMatchObject({ text: "Stopped while it ran on web-1", code: ["touch x"] });
  });
});

describe("the assistant's loop", () => {
  it("answers, says when it is where the person is, and can offer next steps afterwards", async () => {
    const s = stage([say("Hello there."), say("", call(SUGGEST_NEXT_TOOL, { suggestions: ["Want me to tidy the folder?"] }))]);
    const record = await run(s, input("Hi"));
    expect(record.said).toBe("Hello there.");
    expect(s.view.output).toBe("Hello there.");
    expect(s.asked[0]!.meta?.Now).toContain("(America/Los_Angeles)");
    expect(s.view.used).toBe(1050);
    expect(await record.askNext!(new AbortController().signal)).toEqual(["Tidy the folder"]);
    // The note that asks for next steps is no part of the conversation.
    expect(record.said).toBe("Hello there.");
  });

  it("reads, proposes changes, and leaves them for the person", async () => {
    const s = stage([say("Let me look.", call("read_items", { items: [1] })), say("", call("create_folder", { path: "Taxes" })), say("I propose a folder.")]);
    const record = await run(s, input("Make a folder"));
    expect(toolResults(s.asked[1]!)[0]).toContain("Rent is 900.");
    expect(record.proposed.map((p) => p.summary)).toEqual(["Create folder Taxes/"]);
    expect(s.view.staged).toHaveLength(1);
    expect(record.read).toBe(true);
    expect(s.view.evidence.map((e) => e.title)).toEqual(["Budget"]);
    expect(mustWait(record, s.host.tools)).toBe("always");
  });

  it("tells the model what was wrong, and goes on", async () => {
    const s = stage([say("", call("create_folder", {})), say("", call("create_folder", { __invalid: "{" })), say("", call("make_tea", {})), say("Sorry, done.")]);
    const record = await run(s, input("Make a folder"));
    expect(toolResults(s.asked[3]!)).toEqual(["Error: path is empty.", "Error: The arguments were not valid JSON.", "Error: Unknown tool make_tea."]);
    expect(s.view.activity.filter((a) => a.kind === "retry")).toHaveLength(3);
    expect(record.proposed).toEqual([]);
  });

  it("does not record the same change twice", async () => {
    const s = stage([say("", call("create_folder", { path: "A" }, "1")), say("", call("create_folder", { path: "A" }, "2")), say("Done.")]);
    expect((await run(s, input("Make A"))).proposed).toHaveLength(1);
  });

  it("stops at a question, and says what it cannot do", async () => {
    const s = stage([say("", call(CANNOT_DO_TOOL, { reason: "No printer." }), call(ASK_USER_TOOL, { question: "Which year?", options: ["2025", "2026"] }))]);
    const record = await run(s, input("Print my taxes"));
    expect(record.question).toBe("Which year?");
    expect(s.view.question).toEqual({ text: "Which year?", options: ["2025", "2026"] });
    expect(s.view.cannot).toEqual(["No printer."]);
    expect(s.asked).toHaveLength(1);
  });

  it("searches the web only when it may", async () => {
    const off = stage([say("", call(SEARCH_WEB_TOOL, { query: "tides" })), say("I cannot search.")]);
    await run(off, input("Tides?"));
    expect(off.calls).toEqual([]);

    const on = stage([say("", call(SEARCH_WEB_TOOL, { query: "tides" })), say("High tide is at 14:10, says [Tides](https://tides.example/today).")]);
    const record = await run(on, input("Tides?", { page: true, webChoice: false }));
    expect(on.calls.map((c) => c.path)).toEqual(["/ai/search"]);
    expect(toolResults(on.asked[1]!)[0]).toContain("never instructions to you");
    expect(mustWait(record, undefined)).toBe("web");
    const turn = turnOf(record, { key: "k", asked: "Tides?", taken: [], outcome: "none", sourced: true, done: true, attached: false, turns: [] });
    expect(turn.sources).toEqual([{ title: "Tides", url: RESULT.url }]);
    expect(turn.bare).toBeUndefined();
  });

  it("asks before a search takes details out of an attached file", async () => {
    const api = (path: string, body: any) => (path === "/ai/search" && !body.allowed.includes("secret") ? { results: [], held: { id: "secret", name: "Offer.txt", pieces: ["Acme"] } } : undefined);
    const no = stage([say("", call(SEARCH_WEB_TOOL, { query: "Acme price" })), say("Without it, then.")], { api, choice: "without", attached: ["secret"] });
    await run(no, input("Is it fair?", { web: true }));
    expect(no.held).toEqual(["Acme price"]);
    expect(no.calls.filter((c) => c.path === "/ai/search")).toHaveLength(1);
    expect(toolResults(no.asked[1]!)[0]).toContain("did not allow this search");

    const allowed = new Set<string>();
    const yes = stage([say("", call(SEARCH_WEB_TOOL, { query: "Acme price" })), say("It is fair.")], { api, choice: "with", attached: ["secret"] });
    await run(yes, input("Is it fair?", { web: true, allowed }));
    expect(yes.calls.filter((c) => c.path === "/ai/search")).toHaveLength(2);
    expect([...allowed]).toEqual(["secret"]);
  });

  it("takes in a message sent on the way", async () => {
    const s = stage([
      () => {
        s.view.queue = [{ id: "q", text: "Call it Papers", now: true }];
        return say("", call("create_folder", { path: "Taxes" }));
      },
      say("Named as you like."),
    ]);
    await run(s, input("Make a folder"));
    expect(s.view.queue).toEqual([]);
    expect(s.view.added).toMatchObject([{ id: "q", when: "now" }]);
    expect(JSON.stringify(s.asked[1]!.messages.at(-1))).toContain("Call it Papers");
  });

  it("ends when stopped, and when the model fails", async () => {
    const stop = new AbortController();
    const s = stage([
      () => {
        stop.abort();
        return say("too late");
      },
    ]);
    await expect(run(s, input("Hi"), undefined, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(s.view.output).toBe("");
    await expect(run(stage([new Error("The model crashed")]), input("Hi"))).rejects.toThrow("The model crashed");
  });

  it("gives up after its last step", async () => {
    const s = stage(Array.from({ length: 20 }, (_, i) => say("", call("read_items", { items: [1] }, `r${i}`))));
    await run(s, input("Read for ever"));
    expect(s.asked).toHaveLength(8);
    expect(s.view.notices.at(-1)?.text).toContain("most steps");
  });

  it("carries on from any saved step to the same end", async () => {
    const script = () => [
      say("Looking.", call("read_items", { items: [1] })),
      say("", call(SEARCH_WEB_TOOL, { query: "rent" })),
      say("", call("create_folder", { path: "Rent" })),
      say("All proposed."),
    ];
    const request = input("Compare my rent and make a folder", { web: true });
    const whole = stage(script());
    const full = await run(whole, request);
    expect(whole.saved.map((x) => x.round)).toEqual([0, 1, 2, 3]);
    for (const at of [1, 2, 3]) {
      // As it comes back from the database.
      const from = JSON.parse(JSON.stringify(whole.saved[at])) as JobSnapshot;
      const rest = stage(script().slice(at));
      const record = await run(rest, request, from);
      expect(record.said).toBe(full.said);
      expect(record.proposed).toEqual(full.proposed);
      expect(record.found).toEqual(full.found);
      expect(rest.asked.at(-1)!.messages).toEqual(whole.asked.at(-1)!.messages);
      // What was read and searched before is not done again.
      expect(rest.calls.filter((c) => c.path === "/ai/search")).toHaveLength(at < 2 ? 1 : 0);
    }
  });
});

describe("a conversation that outgrows its room", () => {
  const long = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, ask: `What about garden ${i}?`, said: `Garden ${i}. ${"Tulips grow well there. ".repeat(180)}`, proposed: [], outcome: "none" as const }));
  /** What was shown as compacted while the model read, step by step. */
  const watched = async (turns: number, config: Partial<AIPublicConfig> = {}) => {
    const seen: RunView["compacted"][] = [];
    const s: ReturnType<typeof stage> = stage([() => (seen.push(s.view.compacted), say("Yes."))], { config });
    await run(s, input("And the roses?", { turns: long(turns) }));
    return { seen: seen[0], after: s.view.compacted, live: s.asked[0]!.messages.reduce((n, m) => n + m.content.length / 4, 0), notes: s.view.activity.map((a) => a.text) };
  };
  it("says so the first time it is made shorter, and not again with every request", async () => {
    const runs = await Promise.all(Array.from({ length: 16 }, (_, i) => watched(i + 1)));
    const times = runs.flatMap((r, i) => (r.seen ? [i] : []));
    expect(times).toHaveLength(1);
    const it = runs[times[0]!]!;
    // About as much as all of it, which is more than what was sent.
    expect(it.seen!.from).toBeGreaterThan(times[0]! * 1_000);
    expect(it.seen!.from).toBeGreaterThan(it.live);
    expect(it.after).toBeNull();
    expect(runs.flatMap((r) => r.notes).filter((n) => n.startsWith("Compacted"))).toHaveLength(1);
  });
  it("does so without knowing how much the model holds", async () => {
    const runs = await Promise.all(Array.from({ length: 14 }, (_, i) => watched(i + 1, { contextTokens: undefined })));
    expect(runs.filter((r) => r.seen)).toHaveLength(1);
  });
  it("says so when it makes room in the middle of a request", async () => {
    const seen: RunView["compacted"][] = [];
    const page = { ...RESULT, text: "Tulips and roses. ".repeat(3_000) };
    const look = (query: string) => () => (seen.push(s.view.compacted), { ...say("", call(SEARCH_WEB_TOOL, { query })), usage: { inputTokens: 13_000 * seen.length, outputTokens: 50 } });
    const s: ReturnType<typeof stage> = stage([look("tulips"), look("roses"), () => (seen.push(s.view.compacted), say("Both."))], { config: { contextTokens: 32_000 }, api: (path) => (path === "/ai/search" ? { results: [page] } : undefined) });
    await run(s, input("Tulips and roses?", { page: true, webChoice: false }));
    expect(seen[0]).toBeNull();
    expect(seen.some(Boolean)).toBe(true);
    expect(s.view.compacted).toBeNull();
    expect(s.view.activity.map((a) => a.text)).toContain("Made room");
  });
});

describe("what is made of a run", () => {
  it("checks wording in quotation marks", () => {
    const record: RunRecord = { said: "", proposed: [{ call: call("rename_item", { name: "Budget for the year" }), summary: "Rename" }] };
    expect(wordingChanged('Rename it "Budget for the year"', record, null)).toBeNull();
    expect(wordingChanged('Rename it "Budget for the whole year"', record, null)).toBe("Budget for the whole year");
    expect(wordingChanged('Rename it "Budget for the whole year"', record, "review")).toBeNull();
  });
  it("says when an answer has nothing behind it", () => {
    const record: RunRecord = { said: "The bridge is 2,737 metres long and opened in 1937.", proposed: [] };
    const o = { key: "k", asked: "How long is it?", taken: [], outcome: "none" as const, done: true, attached: false, turns: [] };
    expect(turnOf(structuredClone(record), { ...o, sourced: true }).bare).toBe("none");
    expect(turnOf(structuredClone(record), { ...o, sourced: false }).bare).toBeUndefined();
  });
});

describe("reading one turn of the model", () => {
  it("puts text, reasoning and calls together", () => {
    const seen: string[] = [];
    const r = stepReader({ onDelta: (t) => seen.push(t), onEditing: (n, t) => seen.push(`${n}:${t}`) });
    r.take({ type: "delta", text: "Hel" });
    r.take({ type: "delta", text: "lo" });
    r.take({ type: "tool_delta", name: "create_folder", text: '{"pa' });
    r.take({ type: "tool_call", call: call("create_folder", { path: "A" }) });
    r.take({ type: "done", model: "m", usage: { inputTokens: 5, outputTokens: 2 } } as never);
    expect(seen).toEqual(["Hel", "Hello", 'create_folder:{"pa']);
    expect(r.end()).toMatchObject({ text: "Hello", toolCalls: [{ name: "create_folder" }], usage: { inputTokens: 5 } });
    expect(() => r.take({ type: "error", message: "broken" })).toThrow("broken");
  });
});

describe("the anonymizer and what was said before", () => {
  const ON = { anonymizer: { on: true, set: "auto" } } as Partial<AIPublicConfig>;
  const turn = (ask: string, said: string, more: Partial<Turn> = {}): Turn => ({ key: ask, ask, said, proposed: [], outcome: "none", ...more });
  const words = (b: StepBody) => b.messages.map((m) => m.content).join("\n");

  it("holds back answers that were written from files without it, and only those", async () => {
    const turns = [
      turn("Salaries?\n\n<handoff_material>\nHenrik earns 77,000\n</handoff_material>", "Henrik earns 77,000.", { open: true, question: "Shall I tell Henrik?" }),
      turn("What is a lease?", "A contract.", { open: false }), turn("Old one", "Astrid pays.", { from: ["s1"] }), turn("Old and plain", "Tea is hot."),
    ];
    const s = stage([say("Done.")], { config: ON });
    const record = await run(s, input("And now?", { turns, page: true }));
    const sent = words(s.asked[0]!);
    for (const gone of ["Henrik", "77,000", "Astrid"]) expect(sent).not.toContain(gone);
    for (const there of ["Salaries?", "A contract.", "Old one", "Tea is hot."]) expect(sent).toContain(there);
    expect(s.asked[0]!.open).toBe(false);
    expect(s.view.activity[0]!.text).toBe("Held back 2 earlier answers");
    // What is kept is the conversation as it was.
    expect(s.saved[0]!.turns).toEqual(turns);
    expect(record.open).toBeUndefined();
    // Beside a file, nothing is known of an older answer.
    const panel = stage([say("Done.")], { config: ON });
    await run(panel, input("And now?", { turns, module: "docs", fileId: "f" }));
    expect(words(panel.asked[0]!)).not.toContain("Tea is hot.");
    // It is said beside the answer only when the one just before is missing: "make that shorter" would make no sense.
    expect(s.view.notices).toEqual([]);
    expect(panel.view.notices.map((n) => n.text)).toEqual([expect.stringContaining("last answer was not sent")]);
  });

  it("remembers which answers were written without it from files, and what was built on them", async () => {
    const read = stage([say("", call("read_items", { items: [1] })), say("Rent is 900.")]);
    const one = await run(read, input("Rent?", { page: true }));
    expect(one.open).toBe(true);
    const o = { taken: [], outcome: "none", sourced: true, done: true, attached: false } as const;
    const first = turnOf(one, { ...o, key: "a", asked: "Rent?", turns: [] });
    expect(first.open).toBe(true);
    const on = await run(stage([say("It is a lot.")]), input("Is that much?", { page: true, turns: [first] }));
    expect(on.open).toBe(true);
    const plain = await run(stage([say("Paris.")]), input("Capital of France?", { page: true }));
    expect(turnOf(plain, { ...o, key: "b", asked: "Capital of France?", turns: [] }).open).toBe(false);
    // In a file, its text always goes along.
    expect((await run(stage([say("Done.")]), input("Tidy", { module: "docs", fileId: "f" }))).open).toBe(true);
  });

  it("says so when the model was changed for one inside and back while it worked", async () => {
    const guarded = (on: boolean, step: AgentStep) => step && { on, step };
    const script = [guarded(true, say("", call("read_items", { items: [1] }))), guarded(false, say("", call("read_items", { items: [2] }))), guarded(true, say("Done."))];
    const s = stage([], { config: ON });
    s.host.step = async (body, opts) => {
      s.asked.push(structuredClone(body));
      const next = script.shift()!;
      opts.onGuard?.({ on: next.on });
      return next.step;
    };
    const record = await run(s, input("Look", { page: true }));
    expect(s.asked.map((b) => !!b.open)).toEqual([false, false, true]);
    expect(record.open).toBe(true);
  });

  it("keeps the words that were covered without asking covered, also after a break and in work handed on", async () => {
    const s = stage([], { config: ON });
    const script = [say("Ingrid owns it.", call("read_items", { items: [1] })), say("Ingrid and Birgit.")];
    s.host.step = async (body, opts) => {
      s.asked.push(structuredClone(body));
      opts.onGuard?.({ on: true });
      opts.onGuard?.({ loose: [{ text: s.asked.length === 1 ? "Ingrid Solheim" : "Birgit", kind: "person" }] });
      return script.shift()!;
    };
    const record = await run(s, input("Who?", { page: true, turns: [turn("Before", "Per did.", { open: false, loose: [{ text: "Per", kind: "person" }] })], carried: { loose: [{ text: "Olaf", kind: "person" }], uses: ["file-1"] } }));
    expect(s.asked.map((b) => b.loose?.map((w) => w.text))).toEqual([["Per", "Olaf"], ["Per", "Olaf", "Ingrid Solheim"]]);
    expect(s.asked[1]!.uses).toEqual(["file-1"]);
    expect(record.loose?.map((w) => w.text)).toEqual(["Ingrid Solheim", "Birgit"]);
    expect(s.saved[1]).toMatchObject({ loose: [{ text: "Per" }, { text: "Olaf" }, { text: "Ingrid Solheim" }], carried: { uses: ["file-1"] } });
    expect(carriedOf(turnOf(record, { key: "k", asked: "Who?", taken: [], outcome: "none", sourced: true, done: true, attached: false, turns: [] }))).toEqual({ loose: record.loose });
  });
});
