import { describe, expect, it } from "vitest";
import { LIST_ITEMS_TOOL, UNLISTED_FOLDER, agentTools, asksWhatIDid, buildAgentSystem, isReadTool, type AIPublicConfig, type AIToolCall } from "../src";
import {
  EMPTY_VIEW, driveTools, openQuestion, runLoop, tellDriveChanges,
  type AgentHost, type AgentStep, type AskedFile, type CallApi, type JobSnapshot, type RunInput, type RunRecord, type RunView, type StepBody, type TreeItem, type Turn,
} from "../src/agent";

/* An AI service outside the person's network: what it gets of their Drive, and what it has to ask for. */

let n = 0;
const call = (name: string, args: Record<string, unknown> = {}): AIToolCall => ({ id: `c${++n}`, name, arguments: args });
const say = (text: string, ...toolCalls: AIToolCall[]): AgentStep => ({ text, toolCalls, usage: { inputTokens: 1000, outputTokens: 50 } });
const list = () => say("", call(LIST_ITEMS_TOOL));

const ITEMS: TreeItem[] = [
  { id: "budget", name: "Budget", kind: "doc", parentId: "money" },
  { id: "divorce", name: "Divorce papers.pdf", kind: "blob", parentId: null },
  { id: "money", name: "Money", kind: "folder", parentId: null },
  { id: "photo", name: "Photo.jpg", kind: "blob", parentId: null },
];
// By path: #1 Divorce papers.pdf, #2 Money/, #3 Money/Budget, #4 Photo.jpg
const TEXT: Record<string, string> = { budget: "Rent is 900.", divorce: "The hearing is in May." };

type Script = (AgentStep | ((body: StepBody) => AgentStep))[];
function stage(script: Script, o: { config?: Partial<AIPublicConfig>; says?: (boolean | null)[]; attached?: { id: string; folderId?: string }[]; held?: string[]; items?: TreeItem[] } = {}) {
  const view: RunView = structuredClone(EMPTY_VIEW);
  const bodies: StepBody[] = [];
  const paths: { path: string; body: any }[] = [];
  const saved: JobSnapshot[] = [];
  const asked: AskedFile[][] = [];
  const looked: string[] = [];
  const told: { strict?: boolean }[] = [];
  const says = [...(o.says ?? [])];
  const api = (async (path: string, opts?: { body?: any }) => {
    paths.push({ path, body: opts?.body });
    if (path === "/ai/details") return { files: opts!.body.ids.map((id: string) => ({ id, text: `Details of ${id}` })) };
    if (path === "/ai/references") return { files: opts!.body.ids.map((id: string) => ({ id, name: id, ...(o.held?.includes(id) ? { held: "unseen" } : {}) })) };
    if (path === "/ai/history") return { text: "Ann: looks good" };
    throw new Error(`no answer for ${path}`);
  }) as CallApi;
  const { plan: _plan, ...drive } = driveTools({
    api, rootId: null, rootName: "My Drive", items: o.items ?? ITEMS, truncated: false,
    onOpen: () => {},
    readText: async (ids) => {
      looked.push(...ids);
      return { files: ids.map((id) => ({ id, readable: true, text: TEXT[id] ?? "", truncated: false, ...(o.held?.includes(id) ? { held: "unseen" as const, text: "" } : {}) })) };
    },
    search: async () => ["budget"],
    look: async (id) => (looked.push(id), { text: "A cat." }),
    setWallpaper: async () => "Done.",
  });
  const host: AgentHost = {
    tools: { ...drive, apply: () => {} },
    api,
    step: async (body) => {
      bodies.push(structuredClone(body));
      const next = script.shift();
      if (!next) throw new Error("the script is over");
      return typeof next === "function" ? next(body) : next;
    },
    show: (key, next) => {
      view[key] = typeof next === "function" ? (next as (now: RunView[typeof key]) => RunView[typeof key])(view[key]) : next;
    },
    now: (key) => view[key],
    status: async () => ({ configured: true, local: false, webSearch: false, contextTokens: 100_000, model: `m${Math.random()}`, ...o.config }) as AIPublicConfig,
    attached: () => ({ ids: [...new Set((o.attached ?? []).map((f) => f.folderId ?? f.id))], info: (o.attached ?? []).map((f) => ({ ...f, name: f.id, kind: "doc", readable: true, words: 3, truncated: false })) }),
    enoughScans: { current: false },
    madeFor: { current: "" },
    keeper: null,
    brought: { ready: { current: Promise.resolve() }, now: { current: [] }, drop: () => {}, used: () => {}, byName: async () => ({}) },
    person: { language: "en", zone: "UTC", miles: false },
    tellChanges: async (q) => (told.push(q), null),
    picture: async () => "",
    mayISearch: async () => "skip",
    mayIOpen: async (files) => {
      asked.push(files);
      if (!says.length) throw new Error("nobody expected a question");
      return says.shift()!;
    },
    start: async () => null,
    save: (s) => void saved.push(structuredClone(s)),
  };
  return { host, view, bodies, paths, saved, asked, looked, told };
}
const input = (instruction: string, more: Partial<RunInput> = {}): RunInput => ({
  module: "drive", fileId: "", page: false, quick: false, instruction, answering: null, turns: [], used: 0, alsoScans: [], web: false, webChoice: false, discover: false, depth: "standard",
  verdicts: new Map(), images: false, allowed: new Set(), opens: new Set(), handed: null, ...more,
});
const run = async (s: ReturnType<typeof stage>, i: RunInput, from?: JobSnapshot) => {
  const record: RunRecord = { said: "", proposed: [] };
  await runLoop(s.host, i, record, new AbortController().signal, from);
  return record;
};
const results = (b: StepBody) => b.messages.flatMap((m) => (m.role === "tool" ? [m.content] : []));
const everything = (s: ReturnType<typeof stage>) => JSON.stringify(s.bodies);

describe("the names in Drive and an AI outside the network", () => {
  it("does not get them with a question that has nothing to do with files", async () => {
    for (const more of [{}, { chat: true }, { page: true, quick: true }]) {
      const s = stage([say("It is noon in Lima."), say("")]);
      await run(s, input("What time is it in Lima?", more));
      expect(s.bodies[0]!.unlisted).toBe(true);
      expect(s.bodies[0]!.context).toBe(UNLISTED_FOLDER);
      expect(everything(s)).not.toMatch(/Divorce|Budget|Money|Photo\.jpg/);
      expect(s.asked).toEqual([]);
    }
  });

  it("gets them once it asks, with the numbers its other tools take", async () => {
    const s = stage([list(), say("", call("move_items", { items: [4], to: "Pictures" })), say("I propose to move it.")]);
    const record = await run(s, input("Put my photo into Pictures"));
    expect(results(s.bodies[1]!)[0]).toContain("#3 document: Money/Budget");
    expect(record.proposed.map((p) => p.summary)).toEqual(['Move "Photo.jpg" to Pictures/']);
    expect(s.view.activity.map((a) => a.text)).toContain("Looked at the names in your Drive");
    // Names alone are no reading: nobody was asked, and the answer is not one from the person's files.
    expect(s.asked).toEqual([]);
    expect(record.read).toBeUndefined();
  });

  it("cannot go by numbers that it only guessed", async () => {
    const s = stage([
      say("", call("read_items", { items: [1] })), say("", call(LIST_ITEMS_TOOL), call("trash_items", { items: ["#1"] })), say("", call("move_items", { items: [2], to: "#2" })), say("Done."),
    ]);
    const record = await run(s, input("Tidy up"));
    expect(results(s.bodies[1]!)[0]).toMatch(/^Error: Item numbers come from the list/);
    // Called beside the list, they were guessed as well.
    expect(results(s.bodies[2]!)[2]).toMatch(/^Error: Item numbers come from the list/);
    expect(results(s.bodies[3]!)[3]).toMatch(/cannot be moved into itself/);
    expect(record.proposed).toEqual([]);
    expect(s.looked).toEqual([]);
    expect(s.asked).toEqual([]);
  });

  it("may make files without having seen them, and go on in one of those", async () => {
    const s = stage([say("", call("create_spreadsheet", { name: "Trip", rows: [["Day"], ["1"]] }), call("continue_in_file", { item: "Trip", request: "Add a chart" })), say("Ready to look at.")]);
    const record = await run(s, input("Make a table for my trip"));
    expect(record.proposed).toHaveLength(2);
    expect(everything(s)).not.toContain("Divorce");
  });

  it("gets as many as its context has room for", async () => {
    const many = Array.from({ length: 400 }, (_, i): TreeItem => ({ id: `f${i}`, name: `A file with a name that takes rather a lot of room in the list, as names of files often do, number ${i}`, kind: "doc", parentId: null }));
    const s = stage([list(), say("There are many.")], { items: many, config: { contextTokens: 9_000 } });
    await run(s, input("How many files do I have?"));
    const got = results(s.bodies[1]!)[0]!;
    expect(got.length).toBeLessThan(26_000);
    expect(got).toContain("Shortened because the model's context is small");
    expect(s.view.activity.find((a) => a.text === "Looked at the names in your Drive")!.detail).toContain("Only part");
  });

  it("keeps them out of what is told of earlier changes, unless those are asked for", async () => {
    const strict = async (more: Partial<RunInput>, config?: Partial<AIPublicConfig>) => {
      const s = stage([say("Fine."), say("")], { config });
      await run(s, input("What changed?", more));
      return !!s.told[0]!.strict;
    };
    const moved: Turn = { ask: "Move it", said: "I moved it.", proposed: ["Move a file"], outcome: "applied" };
    expect(await strict({ chat: true })).toBe(true);
    expect(await strict({ chat: true, turns: [moved] })).toBe(false);
    expect(await strict({})).toBe(false);
    expect(await strict({ chat: true }, { local: true })).toBe(false);

    let asked = 0;
    const api = (async () => (asked++, { batches: [] })) as unknown as CallApi;
    await tellDriveChanges(api, { ask: "What has changed in the tax rules?", strict: true });
    expect(asked).toBe(0);
    await tellDriveChanges(api, { ask: "What did I change yesterday?", strict: true });
    expect(asked).toBe(1);
    await tellDriveChanges(api, { ask: "Which of my files were renamed?", strict: true });
    expect(asked).toBe(2);
    for (const yes of ["What did I move last week?", "Was habe ich gestern geändert?", "Qu'est-ce que j'ai supprimé ?", "¿Qué he borrado?"]) expect(asksWhatIDid(yes), yes).toBe(true);
    for (const no of ["What has he changed in the law?", "What was changed in iOS 27?", "Was hat sich geändert?", "History of Rome"]) expect(asksWhatIDid(no), no).toBe(false);
  });

  it("is told so in its rules, which stay as they were for a model inside", () => {
    const rules = (unlisted: boolean) => buildAgentSystem("drive", { context: "" }, false, true, false, unlisted);
    expect(rules(true)).toContain("call list_items first");
    expect(rules(true)).not.toContain("The folder is given below");
    expect(rules(false)).toContain("The folder is given below");
    expect(rules(false)).not.toContain(LIST_ITEMS_TOOL);
    const has = (unlisted: boolean, module: "drive" | "docs" = "drive") => agentTools(module, false, false, undefined, false, false, false, unlisted)!.some((t) => t.name === LIST_ITEMS_TOOL);
    expect([has(true), has(false), has(true, "docs")]).toEqual([true, false, false]);
    expect(isReadTool(LIST_ITEMS_TOOL)).toBe(true);
  });
});

describe("opening files for an AI outside the network", () => {
  it("asks before it reads one, and says which", async () => {
    const s = stage([list(), say("", call("read_items", { items: [3] })), say("The rent is 900.")], { says: [true] });
    const opens = new Set<string>();
    const record = await run(s, input("What is my rent?", { opens }));
    expect(s.asked).toEqual([[{ id: "budget", name: "Budget", kind: "doc", where: "Money" }]]);
    expect(results(s.bodies[2]!)[1]).toContain("Rent is 900.");
    expect([...opens]).toEqual(["budget"]);
    expect(record.read).toBe(true);
    expect(s.view.activity.map((a) => a.text)).toEqual(["Looked at the names in your Drive", "You let it open Budget", "Read 1 file"]);
  });

  it("reads nothing of it after a no, and does not ask again in the same request", async () => {
    const s = stage([list(), say("", call("read_items", { items: [3] })), say("", call("read_details", { items: [3] })), say("", call("read_comments", { item: 3 })), say("I left it closed.")], { says: [false] });
    const record = await run(s, input("What is my rent?"));
    expect(s.asked).toHaveLength(1);
    expect(s.looked).toEqual([]);
    expect(s.paths).toEqual([]);
    expect(results(s.bodies[4]!).slice(1)).toEqual(Array(3).fill(expect.stringMatching(/^The user did not allow opening "Money\/Budget"/)));
    expect(everything(s)).not.toContain("Rent is 900");
    expect(record.read).toBeUndefined();
    expect(s.view.activity.at(-1)).toMatchObject({ text: "Did not open Budget", detail: "You did not allow it" });
  });

  it("takes no answer for a no", async () => {
    const s = stage([list(), say("", call("read_items", { items: [3] })), say("It stayed closed.")], { says: [null] });
    await run(s, input("What is my rent?"));
    expect(s.looked).toEqual([]);
    expect(s.view.activity.at(-1)!.detail).toContain("You did not answer");
  });

  it("asks once for all that a step wants, for every way of looking inside", async () => {
    const s = stage(
      [list(), say("", call("read_items", { items: [1, 3] }), call("look_at_images", { items: [4, 1] }), call("read_details", { items: [2, 3] }), call("list_versions", { item: 1 }), call("open_item", { item: 3 })), say("Here you are.")],
      { says: [true] },
    );
    await run(s, input("Tell me all about my files"));
    // Folders have nothing inside to read, and showing a file to the person themselves tells the model nothing.
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["divorce", "budget", "photo"]]);
    expect(s.looked.sort()).toEqual(["budget", "divorce", "photo"]);
  });

  it("goes on with what is allowed when another file of the same step is not", async () => {
    const s = stage([list(), say("", call("read_items", { items: [1] })), say("", call("read_items", { items: [1, 3] })), say("Only the budget.")], { says: [false, true] });
    await run(s, input("What is my rent?"));
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["divorce"], ["budget"]]);
    expect(s.looked).toEqual(["budget"]);
    const got = results(s.bodies[3]!)[2]!;
    expect(got).toContain("Rent is 900.");
    expect(got).toContain('did not allow opening "Divorce papers.pdf"');
    expect(got).not.toContain("hearing");
  });

  it("does not ask for attached files, those of an attached folder, or what was allowed before", async () => {
    for (const [attached, opens] of [[[{ id: "budget" }], []], [[{ id: "budget", folderId: "money" }], []], [[], ["budget"]]] as const) {
      const s = stage([list(), say("", call("read_items", { items: [3] })), say("900.")], { attached: [...attached] });
      await run(s, input("What is my rent?", { opens: new Set(opens) }));
      expect(s.asked).toEqual([]);
      expect(s.looked).toEqual(["budget"]);
    }
  });

  it("does not ask for what the anonymizer keeps back anyway", async () => {
    const config = { anonymizer: { on: true } } as unknown as Partial<AIPublicConfig>;
    const s = stage([list(), say("", call("read_items", { items: [1, 3] })), say("One is held back.")], { config, held: ["divorce"], says: [true] });
    await run(s, input("What is my rent?"));
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["budget"]]);
    expect(everything(s)).not.toContain("hearing");
    // Its details are not kept back, so for those it asks.
    const t = stage([list(), say("", call("read_details", { items: [1] })), say("Fine.")], { config, held: ["divorce"], says: [false] });
    await run(t, input("How old is it?"));
    expect(t.asked).toHaveLength(1);
  });

  it("asks nothing when the call is wrong, or the model is on the person's own network", async () => {
    const s = stage([list(), say("", call("read_items", { items: [3, 99] })), say("", call("read_items", { items: [1, 2, 3, 4, 4, 5] })), say("Sorry.")]);
    await run(s, input("What is my rent?"));
    expect(s.asked).toEqual([]);
    expect(s.looked).toEqual([]);

    const own = stage([say("", call("read_items", { items: [3] })), say("900.")], { config: { local: true } });
    await run(own, input("What is my rent?"));
    expect(own.bodies[0]!.context).toContain("Divorce papers.pdf");
    expect(own.bodies[0]!.unlisted).toBeUndefined();
    expect(own.asked).toEqual([]);
    expect(own.looked).toEqual(["budget"]);
  });

  it("asks before a picture goes to a model outside that was chosen on the way", async () => {
    let local = true;
    const s = stage([() => ((local = false), say("", call("look_at_images", { items: [4] }))), say("No.")], { says: [false] });
    s.host.status = async () => ({ configured: true, local, contextTokens: 100_000, model: "m" }) as AIPublicConfig;
    await run(s, input("What is on the photo?"));
    expect(s.asked).toHaveLength(1);
    expect(s.looked).toEqual([]);
  });

  it("remembers after a restart what was refused, and that the names did not go along", async () => {
    const s = stage([list(), say("", call("read_items", { items: [1] })), say("It stayed closed.")], { says: [false] });
    await run(s, input("When is the hearing?"));
    const from = s.saved.at(-1)!;
    expect(from).toMatchObject({ unlisted: true, closed: ["divorce"] });
    const again = stage([say("", call("read_items", { items: [1] })), say("Still closed.")]);
    await run(again, input("When is the hearing?"), JSON.parse(JSON.stringify(from)));
    expect(again.asked).toEqual([]);
    expect(again.looked).toEqual([]);

    // A request that was saved before an update has the names in it.
    const { unlisted: _u, closed: _c, ...old } = from;
    const later = stage([say("Fine.")]);
    await run(later, input("When is the hearing?"), { ...old, messages: [{ role: "user", content: "Hi" }], input: { context: "#1 upload: Divorce papers.pdf" } });
    expect(JSON.stringify(later.bodies[0])).not.toContain("Divorce");
    expect(later.bodies[0]!.unlisted).toBe(true);
  });

  it("puts the question in plain words", () => {
    const file = { id: "a", name: "Budget", kind: "doc" };
    expect(openQuestion([file])).toBe("May the AI open “Budget”?");
    expect(openQuestion([file, file])).toBe("May the AI open these 2 files?");
  });
});
