import { describe, expect, it } from "vitest";
import { shownWithout, withoutFile, type AIReferences } from "../src/index";

const file = (id: string, folderId?: string) => ({ id, name: id, kind: "doc", readable: true, words: 1, truncated: false, ...(folderId ? { folderId } : {}) });
const folder = (id: string, total: number) => ({ id, name: id, total, used: total });
const refs = (files: ReturnType<typeof file>[], folders: ReturnType<typeof folder>[] = []): AIReferences => ({ files, folders, gone: [] });

describe("attached files", () => {
  it("takes off a file that was attached by itself", () => {
    expect(withoutFile(["a", "b"], refs([file("a"), file("b")]), "a")).toEqual(["b"]);
    expect(withoutFile(["a"], refs([file("a")]), "a")).toEqual([]);
  });

  it("takes one file out of a folder and keeps the others", () => {
    const r = refs([file("x"), file("a", "F"), file("b", "F"), file("c", "F")], [folder("F", 3)]);
    const left = withoutFile(["x", "F"], r, "b");
    expect(left).toEqual(["x", "a", "c"]);
    const shown = shownWithout(r, { file: "b" }, left);
    expect(shown.files.map((f) => [f.id, f.folderId])).toEqual([["x", undefined], ["a", undefined], ["c", undefined]]);
    expect(shown.folders).toEqual([]);
    // The last file of a folder takes the folder with it.
    expect(withoutFile(["F"], refs([file("a", "F")], [folder("F", 1)]), "a")).toEqual([]);
  });

  it("does not let a file come back through its folder, or list it twice", () => {
    const r = refs([file("a", "F"), file("b", "F")], [folder("F", 2)]);
    expect(withoutFile(["a", "F"], r, "a")).toEqual(["b"]);
    expect(withoutFile(["F", "b"], r, "a")).toEqual(["b"]);
  });

  it("takes off a folder with its files, except those attached by themselves", () => {
    const r = refs([file("a", "F"), file("b", "F"), file("x")], [folder("F", 2), folder("empty", 0)]);
    expect(shownWithout(r, { folder: "F" }, ["b", "x", "empty"])).toEqual(refs([file("b"), file("x")].map((f) => ({ ...f, folderId: undefined })), [folder("empty", 0)]));
    expect(shownWithout(r, { folder: "empty" }, ["F", "x"]).folders.map((f) => f.id)).toEqual(["F"]);
  });
});
