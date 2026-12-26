import { describe, expect, it } from "vitest";
import { NOTHING_ADDED, agentTools, buildAgentSystem, type AIPublicConfig, type AIToolCall } from "../src";
import {
  EMPTY_VIEW, driveTools, madeHere, openQuestion, runLoop,
  type AgentHost, type AgentStep, type AskedFile, type CallApi, type JobSnapshot, type RunInput, type RunRecord, type RunView, type StepBody, type TreeItem, type Turn,
} from "../src/agent";

/* An AI service outside the person's network: what it gets of their Drive, and what it has to ask for. */

let n = 0;
const call = (name: string, args: Record<string, unknown> = {}): AIToolCall => ({ id: `c${++n}`, name, arguments: args });
const say = (text: string, ...toolCalls: AIToolCall[]): AgentStep => ({ text, toolCalls, usage: { inputTokens: 1000, outputTokens: 50 } });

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
  const SECRET = /Divorce|Budget|Money|Photo\.jpg/;
  it("do not go along with a request, whatever it is about", async () => {
    for (const more of [{}, { chat: true }, { page: true, quick: true }]) {
      for (const ask of ["What time is it in Lima?", "Which files do I have?", "What did I change in my files yesterday?"]) {
        const s = stage([say("I cannot see your files."), say("")]);
        await run(s, input(ask, more));
        expect(s.bodies[0]!.onlyAdded).toBe(true);
        expect(s.bodies[0]!.context).toBe(NOTHING_ADDED);
        expect(everything(s)).not.toMatch(SECRET);
        // What was changed lately names files too.
        expect(s.told).toEqual([]);
        expect(s.asked).toEqual([]);
      }
    }
  });

  it("stay here whatever the model calls", async () => {
    const tries = [
      call("list_items"), call("find_items", { text: "rent" }), call("open_item", { item: 1 }), call("read_items", { items: [1, 3] }), call("read_details", { items: [2] }), call("look_at_images", { items: [4] }),
      call("list_versions", { item: 3 }), call("read_comments", { item: 3 }), call("set_wallpaper", { picture: 4 }), call("move_items", { items: [4], to: "Pictures" }), call("copy_items", { items: [3] }), call("trash_items", { items: ["#1"] }),
      call("rename_item", { item: 1, name: "x" }), call("rename_items", { renames: [{ item: 2, name: "x" }] }), call("star_items", { items: [1] }), call("continue_in_file", { item: 3, request: "Add a line" }), call("add_to_file", { item: 3, content: "x" }),
      call("create_folder", { path: "#2" }), call("create_document", { name: "Note", content: "x", folder: 2 }),
    ];
    const s = stage([say("", ...tries), say("I cannot see them.")]);
    const record = await run(s, input("Tidy up"));
    expect(everything(s)).not.toMatch(SECRET);
    expect(record.proposed).toEqual([]);
    expect([s.looked, s.paths, s.asked]).toEqual([[], [], []]);
  });

  it("stay out of the preview of a plan, and out of what is said of a name that is taken", async () => {
    const s = stage([say("", call("create_document", { name: "Note", content: "x", folder: "Money" }), call("read_result")), say("", call("create_document", { name: "Budget", content: "x", folder: "Money" })), say("Ready to look at.")]);
    const record = await run(s, input("Write a note for my money folder"));
    expect(results(s.bodies[1]!)[1]).toMatch(/^Note\b/);
    expect(everything(s)).not.toMatch(/Divorce|Photo\.jpg|Money\/|item 3/);
    expect(results(s.bodies[2]!)[2]).toContain("already there. It is not in your list");
    // The folder that the person named is the one that is there, not a second one.
    expect(record.proposed.map((p) => p.summary)).toEqual(['Create document "Note" in Money/ (1 word)']);
  });

  it("go along for what was added: a file by its name alone, a folder with what is in it", async () => {
    const one = stage([say("900.")], { attached: [{ id: "budget" }] });
    await run(one, input("What is my rent?"));
    expect(one.bodies[0]!.context).toBe("1 item that the user added.\n#3 document: Budget");
    expect(everything(one)).not.toMatch(/Divorce|Money|Photo\.jpg/);

    const s = stage([say("", call("move_items", { items: [3], to: "#2" }), call("find_items", { text: "rent" }), call("trash_items", { items: [1] })), say("I propose to move it.")], { attached: [{ id: "budget", folderId: "money" }] });
    await run(s, input("Tidy up my money"));
    expect(s.bodies[0]!.context).toBe("2 items that the user added.\n#2 folder: Money/\n#3 document: Money/Budget");
    expect(results(s.bodies[1]!)[1]).toContain("#3 Money/Budget");
    expect(results(s.bodies[1]!)[2]).toMatch(/^Error: item must be a number/);
    expect(everything(s)).not.toMatch(/Divorce|Photo\.jpg/);
  });

  it("keep their numbers, so what is approved is what was meant", async () => {
    const s = stage([say("", call("trash_items", { items: [4] })), say("Ready.")], { attached: [{ id: "photo" }] });
    const record = await run(s, input("Throw this photo away"));
    expect(record.proposed.map((p) => p.summary)).toEqual(['Move to trash: "Photo.jpg"']);
    const { plan } = driveTools({ api: s.host.api, rootId: null, rootName: "My Drive", items: ITEMS, truncated: false, onOpen: () => {}, readText: async () => ({ files: [] }), search: async () => [], look: async () => ({ text: "" }), setWallpaper: async () => "" });
    expect(plan(record.proposed.map((p) => p.call)).ops).toEqual([{ op: "trash", id: "photo" }]);
  });

  it("join when something is added on the way", async () => {
    const attached: { id: string; folderId?: string }[] = [];
    const s = stage([
      () => (attached.push({ id: "budget", folderId: "money" }), (s.view.queue = [{ id: "m", text: "Look in here", now: true }]), say("", call("find_items", { text: "rent" }))),
      say("It is 900."),
    ], { attached });
    await run(s, input("What is my rent?"));
    expect(JSON.stringify(s.bodies[0])).not.toMatch(SECRET);
    const last = s.bodies[1]!.messages.at(-1)!.content;
    expect(last).toContain("Look in here");
    expect(last).toContain("now in your list:\n#2 folder: Money/\n#3 document: Money/Budget]");
    expect(everything(s)).not.toMatch(/Divorce|Photo\.jpg/);
  });

  it("go along for what the assistant made in this conversation", async () => {
    const items: TreeItem[] = [...ITEMS, { id: "trip", name: "Trip", kind: "sheet", parentId: "money" }, { id: "other", name: "Trip", kind: "sheet", parentId: null }];
    const made: Turn = { ask: "Plan my trip", said: "I made it.", proposed: ['Create spreadsheet "Trip" in Money/ (3 rows)'], outcome: "applied" };
    const s = stage([say("", call("continue_in_file", { item: 4, request: "Add a chart" })), say("Ready.")], { items });
    const record = await run(s, input("Add a chart to it", { chat: true, turns: [made] }));
    expect(s.bodies[0]!.context).toBe("1 item that the user added.\n#4 spreadsheet: Trip");
    expect(record.proposed).toHaveLength(1);

    const lines = (l: string) => madeHere([l], items);
    expect(lines('Create spreadsheet "trip", then have its assistant build it from the answer: Build')).toEqual(["other"]);
    expect(lines('Save the answer as document "Budget" in Money/ (3 words, with its sources)')).toEqual(["budget"]);
    for (const no of ['Create document "Budget" (3 words)', 'Rename "Budget" to "Trip"', 'Create spreadsheet "Trip" in Money/Old/ (3 rows)', "Create folder Money/"]) expect(lines(no), no).toEqual([]);
    const left = stage([say("Hello.")], { items });
    await run(left, input("Hello", { chat: true, turns: [{ ...made, outcome: "discarded" }] }));
    expect(left.bodies[0]!.context).toBe(NOTHING_ADDED);
  });

  it("may make files without having seen them, and go on in one of those", async () => {
    const s = stage([say("", call("create_spreadsheet", { name: "Trip", rows: [["Day"], ["1"]] }), call("continue_in_file", { item: "Trip", request: "Add a chart" })), say("Ready to look at.")]);
    const record = await run(s, input("Make a table for my trip"));
    expect(record.proposed).toHaveLength(2);
    expect(everything(s)).not.toContain("Divorce");
  });

  it("are all there again for a model inside, also with the same tools", async () => {
    const s = stage([say("I cannot see it."), say(""), say("The hearing is in May."), say("")]);
    await run(s, input("When is the hearing?"));
    s.host.status = async () => ({ configured: true, local: true, contextTokens: 100_000, model: "m" }) as AIPublicConfig;
    await run(s, input("When is the hearing?"));
    expect(s.bodies.at(-1)!.context).toContain("#1 upload: Divorce papers.pdf");
    expect(s.bodies.at(-1)!.onlyAdded).toBeUndefined();
    expect(s.told).toHaveLength(1);
  });

  it("is told so in its rules, which stay as they were for a model inside", () => {
    const rules = (onlyAdded: boolean) => buildAgentSystem("drive", { context: "" }, false, true, false, onlyAdded);
    expect(rules(true)).toContain("typing @ and its name");
    expect(rules(true)).not.toContain("The folder is given below");
    expect(rules(false)).toContain("The folder is given below");
    expect(rules(false)).not.toContain("you know only what they added");
    expect(agentTools("drive")!.some((t) => t.name === "list_items")).toBe(false);
  });
});

describe("opening files for an AI outside the network", () => {
  // An attached folder stands for the files right inside it. What lies deeper is listed, and asked about before it is read.
  const DEEP: TreeItem[] = [
    { id: "home", name: "Home", kind: "folder", parentId: null },
    { id: "old", name: "Old", kind: "folder", parentId: "home" },
    ...ITEMS.map((i) => ({ ...i, parentId: i.parentId ?? "old" })),
    { id: "far", name: "Zoo", kind: "doc", parentId: null },
  ];
  const [PAPERS, MONEY, BUDGET, PHOTO] = [3, 4, 5, 6];
  const deep = (script: Script, o: Parameters<typeof stage>[1] = {}) => stage(script, { items: DEEP, attached: [{ id: "readme", folderId: "home" }], ...o });

  it("asks before it reads one, and says which", async () => {
    const s = deep([say("", call("read_items", { items: [BUDGET] })), say("The rent is 900.")], { says: [true] });
    const opens = new Set<string>();
    const record = await run(s, input("What is my rent?", { opens }));
    expect(s.asked).toEqual([[{ id: "budget", name: "Budget", kind: "doc", where: "Home/Old/Money" }]]);
    expect(results(s.bodies[1]!)[0]).toContain("Rent is 900.");
    expect([...opens]).toEqual(["budget"]);
    expect(record.read).toBe(true);
    expect(s.view.activity.map((a) => a.text)).toEqual(["Sent as reference: readme", "You let it open Budget", "Read 1 file"]);
  });

  it("reads nothing of it after a no, and does not ask again in the same request", async () => {
    const s = deep([say("", call("read_items", { items: [BUDGET] })), say("", call("read_details", { items: [BUDGET] })), say("", call("read_comments", { item: BUDGET })), say("I left it closed.")], { says: [false] });
    const record = await run(s, input("What is my rent?"));
    expect(s.asked).toHaveLength(1);
    expect(s.looked).toEqual([]);
    expect(s.paths).toEqual([]);
    expect(results(s.bodies[3]!)).toEqual(Array(3).fill(expect.stringMatching(/^The user did not allow opening "Home\/Old\/Money\/Budget"/)));
    expect(everything(s)).not.toContain("Rent is 900");
    expect(record.read).toBeUndefined();
    expect(s.view.activity.at(-1)).toMatchObject({ text: "Did not open Budget", detail: "You did not allow it" });
  });

  it("takes no answer for a no", async () => {
    const s = deep([say("", call("read_items", { items: [BUDGET] })), say("It stayed closed.")], { says: [null] });
    await run(s, input("What is my rent?"));
    expect(s.looked).toEqual([]);
    expect(s.view.activity.at(-1)!.detail).toContain("You did not answer");
  });

  it("asks once for all that a step wants, for every way of looking inside", async () => {
    const s = deep(
      [say("", call("read_items", { items: [PAPERS, BUDGET] }), call("look_at_images", { items: [PHOTO, PAPERS] }), call("read_details", { items: [MONEY, BUDGET] }), call("list_versions", { item: PAPERS }), call("open_item", { item: BUDGET })), say("Here you are.")],
      { says: [true] },
    );
    await run(s, input("Tell me all about my files"));
    // Folders have nothing inside to read, and showing a file to the person themselves tells the model nothing.
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["divorce", "budget", "photo"]]);
    expect(s.looked.sort()).toEqual(["budget", "divorce", "photo"]);
    expect(everything(s)).not.toContain("Zoo");
  });

  it("goes on with what is allowed when another file of the same step is not", async () => {
    const s = deep([say("", call("read_items", { items: [PAPERS] })), say("", call("read_items", { items: [PAPERS, BUDGET] })), say("Only the budget.")], { says: [false, true] });
    await run(s, input("What is my rent?"));
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["divorce"], ["budget"]]);
    expect(s.looked).toEqual(["budget"]);
    const got = results(s.bodies[2]!)[1]!;
    expect(got).toContain("Rent is 900.");
    expect(got).toContain('did not allow opening "Home/Old/Divorce papers.pdf"');
    expect(got).not.toContain("hearing");
  });

  it("does not ask for attached files, those of an attached folder, or what was allowed before", async () => {
    for (const [attached, opens] of [[[{ id: "budget" }], []], [[{ id: "budget", folderId: "money" }], []], [[], ["budget"]]] as const) {
      const s = deep([say("", call("read_items", { items: [BUDGET] })), say("900.")], { attached: [...attached] });
      await run(s, input("What is my rent?", { opens: new Set(opens) }));
      expect(s.asked).toEqual([]);
      expect(s.looked).toEqual(["budget"]);
    }
  });

  it("does not ask for what the anonymizer keeps back anyway", async () => {
    const config = { anonymizer: { on: true } } as unknown as Partial<AIPublicConfig>;
    const s = deep([say("", call("read_items", { items: [PAPERS, BUDGET] })), say("One is held back.")], { config, held: ["divorce"], says: [true] });
    await run(s, input("What is my rent?"));
    expect(s.asked.map((a) => a.map((f) => f.id))).toEqual([["budget"]]);
    expect(everything(s)).not.toContain("hearing");
    // Its details are not kept back, so for those it asks.
    const t = deep([say("", call("read_details", { items: [PAPERS] })), say("Fine.")], { config, held: ["divorce"], says: [false] });
    await run(t, input("How old is it?"));
    expect(t.asked).toHaveLength(1);
  });

  it("asks nothing when the call is wrong, or the model is on the person's own network", async () => {
    const s = deep([say("", call("read_items", { items: [BUDGET, 99] })), say("", call("read_items", { items: [1, 2, 3, 4, 5, 6] })), say("", call("read_items", { items: [7] })), say("Sorry.")]);
    await run(s, input("What is my rent?"));
    expect(s.asked).toEqual([]);
    expect(s.looked).toEqual([]);

    const own = stage([say("", call("read_items", { items: [3] })), say("900.")], { config: { local: true } });
    await run(own, input("What is my rent?"));
    expect(own.bodies[0]!.context).toContain("Divorce papers.pdf");
    expect(own.bodies[0]!.onlyAdded).toBeUndefined();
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

  it("remembers after a restart what was refused, and goes no further with a request that had seen more", async () => {
    const s = deep([say("", call("read_items", { items: [PAPERS] })), say("It stayed closed.")], { says: [false] });
    await run(s, input("When is the hearing?"));
    const from = s.saved.at(-1)!;
    expect(from).toMatchObject({ onlyAdded: true, closed: ["divorce"] });
    const again = deep([say("", call("read_items", { items: [PAPERS] })), say("Still closed.")]);
    await run(again, input("When is the hearing?"), JSON.parse(JSON.stringify(from)));
    expect(again.asked).toEqual([]);
    expect(again.looked).toEqual([]);

    // Saved before an update, or begun with a model inside the network: the names are in what was said so far.
    const { onlyAdded: _o, closed: _c, ...old } = from;
    const later = deep([say("Fine.")]);
    await expect(run(later, input("When is the hearing?"), { ...old, input: { context: "#1 upload: Divorce papers.pdf" } })).rejects.toThrow("Ask again");
    expect(later.bodies).toEqual([]);
  });

  it("puts the question in plain words", () => {
    const file = { id: "a", name: "Budget", kind: "doc" };
    expect(openQuestion([file])).toBe("May the AI open “Budget”?");
    expect(openQuestion([file, file])).toBe("May the AI open these 2 files?");
  });
});
