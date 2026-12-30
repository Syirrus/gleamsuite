import { describe, expect, it } from "vitest";
import { diff, patched, runDriveOps, type CallApi, type DriveOp, type OpLog } from "../src/agent";

/** A tiny Drive behind the same addresses. A given id is made once, as the server is to do it. */
function drive() {
  const files = new Map<string, { id: string; name: string; parentId: string | null; versions: string[] }>();
  const calls: string[] = [];
  let n = 0;
  const api = (async (path: string, o: any = {}) => {
    const method = o.method ?? (o.body ? "POST" : "GET");
    if (method !== "GET") calls.push(`${method} ${path}`);
    const m = /^\/files(?:\/([^/]+))?(?:\/(.+))?$/.exec(path)!;
    if (!m[1]) {
      const id = o.body.id ?? `f${++n}`;
      if (!files.has(id)) files.set(id, { id, name: o.body.name, parentId: o.body.parentId, versions: [] });
      return { file: files.get(id) };
    }
    const f = files.get(m[1])!;
    if (!f) throw new Error("Not found");
    if (m[2] === "versions") return { versions: [...f.versions].reverse().map((id) => ({ id })) };
    if (m[2] === "append") {
      f.versions.push(`v${++n}`);
      return { versionId: f.versions.at(-1) };
    }
    if (m[2] === "copy") {
      const id = o.body?.id ?? `f${++n}`;
      if (!files.has(id)) files.set(id, { ...f, id, name: `Copy of ${f.name}`, versions: [] });
      return { file: files.get(id) };
    }
    if (method === "PATCH") Object.assign(f, o.body);
    return { file: f };
  }) as unknown as CallApi;
  files.set("old", { id: "old", name: "Notes", parentId: null, versions: [] });
  return { api, files, calls };
}

const OPS: DriveOp[] = [
  { op: "mkdir", id: "new-1", name: "Taxes", parent: null },
  { op: "create", id: "new-2", name: "Plan", parent: "new-1", markdown: "Hello" },
  { op: "rename", id: "old", name: "Old notes" },
  { op: "move", id: "old", parent: "new-1" },
  { op: "copy", id: "old", copy: "new-3", parent: null },
  { op: "create_from", id: "new-4", name: "Spring", parent: "new-1", kind: "slides", template: "sales-results" },
  { op: "append", id: "old", add: { kind: "doc", markdown: "More" } },
] as DriveOp[];

/** Carries the plan out, breaking off at one moment, then goes on from what was saved. */
async function brokenAt(moment: number, when: "after the call" | "after saving") {
  const d = drive();
  let saved: OpLog | null = null;
  let seen = 0;
  let ids = 0;
  const cut = () => {
    if (++seen === moment) throw new Error("cut off");
  };
  const env = (breaks: boolean) => ({
    docState: (m: string) => m,
    api: (async (path: string, o: any) => {
      const r = await d.api(path, o);
      if (breaks && when === "after the call" && (o?.method ?? (o?.body ? "POST" : "GET")) !== "GET") cut();
      return r;
    }) as CallApi,
  });
  const save = (breaks: boolean) => async (log: OpLog) => {
    saved = structuredClone(log);
    if (breaks && when === "after saving") cut();
  };
  const newId = () => `r${++ids}`;
  let broke = false;
  await runDriveOps(env(true), OPS, { save: save(true), newId }).catch(() => (broke = true));
  const undo = broke ? await runDriveOps(env(false), OPS, { save: save(false), newId, ...(saved ? { log: structuredClone(saved) as OpLog } : {}) }) : saved!.undo;
  return { d, undo, broke };
}

describe("carrying out a Drive plan", () => {
  it("does everything once and says how to take it back", async () => {
    const d = drive();
    const undo = await runDriveOps({ api: d.api, docState: (m) => m }, OPS);
    expect([...d.files.values()].map((f) => f.name).sort()).toEqual(["Copy of Old notes", "Old notes", "Plan", "Spring", "Taxes"]);
    expect(undo.map((o) => o.op)).toEqual(["revert", "trash", "trash", "move", "rename", "trash", "trash"]);
    expect(undo.find((o) => o.op === "rename")).toMatchObject({ name: "Notes" });
  });

  for (const when of ["after the call", "after saving"] as const) {
    it(`goes on after a break at any moment ${when}, doing nothing twice`, async () => {
      let breaks = 0;
      for (let moment = 1; moment < 40; moment++) {
        const { d, undo, broke } = await brokenAt(moment, when);
        if (broke) breaks++;
        expect([...d.files.values()].map((f) => f.name).sort(), `moment ${moment}`).toEqual(["Copy of Old notes", "Old notes", "Plan", "Spring", "Taxes"]);
        expect(d.files.get("old")!.versions, `moment ${moment}`).toHaveLength(1);
        expect(undo.map((o) => o.op), `moment ${moment}`).toEqual(["revert", "trash", "trash", "move", "rename", "trash", "trash"]);
        // Taking it back returns to how it was, not to how it was half-way.
        expect(undo.find((o) => o.op === "rename"), `moment ${moment}`).toMatchObject({ name: "Notes" });
        expect(undo.find((o) => o.op === "move"), `moment ${moment}`).toMatchObject({ parent: null });
      }
      expect(breaks).toBeGreaterThan(5);
    });
  }
});

describe("what changed between two states", () => {
  const go = (a: unknown, b: unknown) => {
    const p = diff(a, b);
    // It travels as JSON.
    return p ? patched(a, JSON.parse(JSON.stringify(p))) : a;
  };
  it("sends only what was added to a text or a list", () => {
    const one = { id: 1 };
    expect(diff({ t: "Hello", l: [one] }, { t: "Hello you", l: [one, { id: 2 }] })).toEqual({ t: ".", v: { t: { t: "+", v: " you" }, l: { t: "&", v: [{ id: 2 }] } } });
    expect(diff({ a: one }, { a: one })).toBeNull();
  });
  it("arrives at the same state", () => {
    const pairs: [unknown, unknown][] = [
      [{ a: 1, b: { c: "x" } }, { a: 2, b: { c: "xy", d: null } }],
      [{ a: { b: 1 } }, { a: null }],
      [{ a: null }, { a: { b: [1] } }],
      [{ a: [1, 2] }, { a: [2] }],
      [{ a: "long" }, { a: "" }],
      [{ a: 1, b: 2 }, { a: 1 }],
      [{ a: 1 }, { a: undefined }],
    ];
    for (const [a, b] of pairs) expect(JSON.stringify(go(a, b))).toBe(JSON.stringify(b));
  });
  it("cannot reach what every object is made of", () => {
    patched({}, JSON.parse('{"t":".","v":{"__proto__":{"t":".","v":{"bad":{"t":"=","v":1}}}}}'));
    expect(({} as any).bad).toBeUndefined();
  });
});
