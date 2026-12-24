import { describe, expect, it } from "vitest";
import { PICTURE_FILE, photoNote, photoPlan, shownWithout, withoutFile, type AIReferences } from "../src/index";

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

describe("attached photos", () => {
  it("sends them large enough to read small print where the model has the room", () => {
    expect(photoPlan(1, 100_000)).toEqual({ count: 1, side: 2048, tokens: 3200 });
    expect(photoPlan(4, 100_000)).toMatchObject({ count: 4, side: 2048 });
    expect(photoPlan(1, 8_192)).toMatchObject({ count: 1, side: 1536 });
    expect(photoPlan(3, 8_192)).toMatchObject({ count: 1 });
    expect(photoPlan(1, 4_096)).toMatchObject({ count: 1, side: 1024 });
    expect(photoPlan(9, null).count).toBe(4);
    expect(photoPlan(0, 100_000)).toMatchObject({ count: 0, tokens: 0 });
  });

  it("names them in order, and only speaks of the web when it may search", () => {
    const note = photoNote(["front.jpg", 'the "back".png'], true);
    expect(note.indexOf("front.jpg")).toBeLessThan(note.indexOf("back"));
    expect(note).toContain("Never search for private details");
    expect(photoNote(["a.jpg"], false)).not.toContain("search");
    expect(photoNote([], true)).toBe("");
  });

  it("knows a picture by its name", () => {
    expect(["computer.jpeg", "IMG_1.HEIC", "a.b.png"].every((n) => PICTURE_FILE.test(n))).toBe(true);
    expect(["scan.pdf", "png", "drawing.svg"].some((n) => PICTURE_FILE.test(n))).toBe(false);
  });
});
