import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { parseCsv, toCsv, roleAtLeast, maxRole, createInitialState, extractText, buildPrompt, extractFormula, extractJson, SHEETS_TABS, SLIDES_LIST, agentTools, buildAgentSystem, isReadTool, CREATE_FILE_TOOL, TRANSLATE_LINKED_TOOL, FILE_TOOLS, TAKE_MESSAGE_TOOL, addedMessage } from "../src";
import * as encoding from "lib0/encoding";
import { MESSAGE_SAVED, Room, type SyncConnection } from "../src/sync";
import { configFromEnv, createProvider, AIError } from "../src/ai";

describe("csv", () => {
  it("round-trips quoted fields", () => {
    const rows = [["a", "b,c", 'say "hi"'], ["1", "", "line\nbreak"]];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });
  it("handles CRLF and a trailing newline", () => {
    expect(parseCsv("a,b\r\n1,2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("roles", () => {
  it("orders roles", () => {
    expect(roleAtLeast("editor", "commenter")).toBe(true);
    expect(roleAtLeast("viewer", "commenter")).toBe(false);
    expect(roleAtLeast(null, "viewer")).toBe(false);
    expect(maxRole("viewer", "editor")).toBe("editor");
    expect(maxRole(null, null)).toBe(null);
  });
});

describe("initial state", () => {
  it("creates a first sheet and a first slide", () => {
    const sheet = new Y.Doc();
    Y.applyUpdate(sheet, createInitialState("sheet")!);
    expect(sheet.getArray(SHEETS_TABS).length).toBe(1);
    const deck = new Y.Doc();
    Y.applyUpdate(deck, createInitialState("slides")!);
    expect(deck.getArray(SLIDES_LIST).length).toBe(1);
    expect(extractText("slides", deck)).toContain("Presentation title");
    expect(createInitialState("doc")).toBeNull();
  });
});

describe("ai", () => {
  it("builds module prompts", () => {
    const p = buildPrompt("sheets.formula", { instruction: "total of column B", context: "A,B\n1,2" });
    expect(p.system).toContain("VLOOKUP");
    expect(p.messages[0]!.content).toContain("<sheet>");
  });
  it("extracts formulas and json from noisy replies", () => {
    expect(extractFormula("```\n=SUM(B2:B9)\n```")).toBe("=SUM(B2:B9)");
    expect(extractFormula("no formula here")).toBeNull();
    expect(extractJson<{ a: number }>('Here: {"a": 1}')).toEqual({ a: 1 });
  });
  it("reads configuration from the environment", () => {
    expect(configFromEnv({})).toBeNull();
    expect(configFromEnv({ AI_PROVIDER: "ollama", AI_MODEL: "llama3" })).toMatchObject({ provider: "ollama", model: "llama3" });
    expect(configFromEnv({ AI_PROVIDER: "anthropic" })!.model).toBe("claude-opus-5-5");
    expect(() => createProvider({ provider: "custom", model: "m" })).toThrow(AIError);
    expect(createProvider({ provider: "ollama", model: "llama3" }).id).toBe("ollama");
  });
});

describe("sync room", () => {
  const pipe = () => {
    const sent: Uint8Array[] = [];
    const conn: SyncConnection = { send: (d) => sent.push(d), close: () => {} };
    return { conn, sent };
  };

  it("syncs two clients through a room and blocks read-only writers", async () => {
    const { WebsocketLike } = await import("./ws-like");
    const room = new Room("r", null);
    const a = new WebsocketLike(room, true);
    const b = new WebsocketLike(room, true);
    const ro = new WebsocketLike(room, false);
    a.doc.getText("t").insert(0, "hello");
    expect(b.doc.getText("t").toString()).toBe("hello");
    expect(ro.doc.getText("t").toString()).toBe("hello");
    ro.doc.getText("t").insert(0, "nope ");
    expect(room.doc.getText("t").toString()).toBe("hello");
    expect(a.doc.getText("t").toString()).toBe("hello");
    b.doc.getText("t").insert(5, " world");
    expect(a.doc.getText("t").toString()).toBe("hello world");
  });

  it("confirms stored edits only to those who may write, and keeps a request whose save failed", () => {
    const mark = (n: number) => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MESSAGE_SAVED);
      encoding.writeVarUint(enc, n);
      return encoding.toUint8Array(enc);
    };
    let asked = 0;
    const room = new Room("r", null, { onMark: () => asked++ });
    const writer = pipe();
    const viewer = pipe();
    room.connect(writer.conn, true);
    room.connect(viewer.conn, false);
    writer.sent.length = viewer.sent.length = 0;

    room.receive(viewer.conn, mark(1));
    room.receive(writer.conn, mark(3));
    expect(asked).toBe(1);
    // The save fails: the number goes back, unless a later one came in meanwhile.
    const failed = room.takeMarks();
    room.returnMarks(failed);
    const again = room.takeMarks();
    room.receive(writer.conn, mark(5));
    room.returnMarks(again);
    expect(writer.sent).toHaveLength(0);
    room.confirm(room.takeMarks());
    expect(writer.sent).toEqual([mark(5)]);
    expect(viewer.sent).toHaveLength(0);

    room.receive(writer.conn, mark(6));
    room.disconnect(writer.conn);
    expect(room.takeMarks().size).toBe(0);
  });

  it("reports emptiness", () => {
    let empty = 0;
    const room = new Room("r", null, { onEmpty: () => empty++ });
    const { conn } = pipe();
    room.connect(conn, true);
    room.disconnect(conn);
    expect(empty).toBe(1);
  });
});

describe("openai-compatible provider", () => {
  it("adds /v1 to a bare host and rejects empty replies", async () => {
    const { normalizeBaseUrl, OpenAICompatibleProvider } = await import("../src/ai/openai-compatible");
    expect(normalizeBaseUrl("http://192.0.2.10:1234")).toBe("http://192.0.2.10:1234/v1");
    expect(normalizeBaseUrl("http://host:1234/")).toBe("http://host:1234/v1");
    expect(normalizeBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");

    const realFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ error: "Unexpected endpoint or method." }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      const provider = new OpenAICompatibleProvider({ id: "custom", model: "m", baseUrl: "http://host:1234" });
      const run = async () => {
        for await (const _chunk of provider.stream({ system: "s", messages: [{ role: "user", content: "hi" }] })) void _chunk;
      };
      await expect(run()).rejects.toThrow(/without any text/);
      expect(calls[0]).toBe("http://host:1234/v1/chat/completions");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("assistant tools for other files", () => {
  const names = (module: Parameters<typeof agentTools>[0], simple = false) => (agentTools(module, simple) ?? []).map((t) => t.name);

  it("lets every assistant answer a message added while it works, and simple mode answer in words", () => {
    for (const m of ["drive", "docs", "sheets", "slides"] as const) expect(names(m)).toContain(TAKE_MESSAGE_TOOL);
    expect(names("docs", true)).not.toContain(TAKE_MESSAGE_TOOL);
    expect(addedMessage(" Also add 2025 ")).toMatch(/^Also add 2025\n\n\[I added this message while/);
    expect(addedMessage("x")).toContain(TAKE_MESSAGE_TOOL);
    expect(addedMessage("x", true)).not.toContain(TAKE_MESSAGE_TOOL);
  });
  it("gives every file assistant create_file, and only Docs the linked translation", () => {
    for (const module of ["docs", "sheets", "slides"] as const) expect(names(module)).toContain(CREATE_FILE_TOOL);
    expect(names("docs")).toContain(TRANSLATE_LINKED_TOOL);
    expect(names("sheets")).not.toContain(TRANSLATE_LINKED_TOOL);
    expect(names("slides")).not.toContain(TRANSLATE_LINKED_TOOL);
    expect(names("drive")).not.toContain(CREATE_FILE_TOOL);
  });
  it("leaves the tools and their rule out of simple mode", () => {
    const input = { context: "[1] (paragraph) Hello", meta: {} };
    for (const module of ["docs", "sheets", "slides"] as const) {
      expect(names(module, true)).not.toContain(CREATE_FILE_TOOL);
      expect(buildAgentSystem(module, input)).toContain("Other files:");
      expect(buildAgentSystem(module, input, true)).not.toContain("Other files:");
    }
  });
  it("tells the assistant that newer things exist, and to search for them only where it can", () => {
    const input = { context: "[1] (paragraph) Hello", meta: { Now: "Wednesday, 23 December 2026" } };
    for (const module of ["docs", "sheets", "slides", "drive"] as const) {
      const [web, plain, simple] = [buildAgentSystem(module, input, false, true), buildAgentSystem(module, input), buildAgentSystem(module, input, true)];
      for (const text of [web, plain, simple]) expect(text).toMatch(/What you know stops well before today[\s\S]*Now: Wednesday, 23 December 2026/);
      expect(web).toContain("Search for it first.");
      for (const text of [plain, simple]) expect(text).not.toContain("Search for it first.");
    }
  });
  it("counts the new tools as changes, not reads", () => {
    for (const name of FILE_TOOLS) expect(isReadTool(name)).toBe(false);
  });
});
