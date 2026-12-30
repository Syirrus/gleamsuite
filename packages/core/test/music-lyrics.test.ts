import { describe, expect, it } from "vitest";
import { musicLyrics as words } from "../src/index";

describe("the words of a song", () => {
  it("are read with their times, in their order, also when a line is sung twice", () => {
    const l = words.readLyrics("[ti:Low Tide]\n[ar:Marisol Vane]\n[00:12.50]Second line\n[00:05.1][01:02.123]First line\n\n[00:20.00]\n[00:21.00]Third", 90);
    expect(l).toEqual({
      kind: "timed",
      lines: [
        { at: 5.1, to: 12.5, text: "First line" },
        { at: 12.5, to: 20, text: "Second line" },
        { at: 20, to: 21, text: "" },
        { at: 21, to: 62.123, text: "Third" },
        { at: 62.123, to: 90, text: "First line" },
      ],
    });
  });
  it("come sooner or later when the file says so", () => {
    const l = words.readLyrics("[offset:+500]\n[00:10.00]a\n[00:12.00]b");
    expect(l?.kind === "timed" && l.lines.map((x) => x.at)).toEqual([9.5, 11.5]);
  });
  it("have a time for each word when that is there", () => {
    const l = words.readLyrics("[00:10.00] <00:10.00> Leave <00:10.40> the <00:10.60> light <00:11.20>\n[00:14.00]on");
    expect(l?.kind === "timed" && l.lines[0]).toMatchObject({ text: "Leave the light", words: [{ at: 10, text: "Leave" }, { at: 10.4, text: "the" }, { at: 10.6, text: "light" }] });
  });
  it("without times stay without", () => {
    expect(words.readLyrics("\n\nOne\nTwo\n\n\n\nThree\n")).toEqual({ kind: "plain", lines: ["One", "Two", "", "Three"] });
    // Times that are none.
    expect(words.readLyrics("[00:00.00]One\n[00:00.00]Two\n[00:00.00]Three\n[00:00.00]Four")).toEqual({ kind: "plain", lines: ["One", "Two", "Three", "Four"] });
    expect(words.readLyrics("[Instrumental]")).toEqual({ kind: "none" });
    for (const nothing of ["", " \n ", "[ar:Somebody]"]) expect(words.readLyrics(nothing)).toBeNull();
  });
  it("cannot break the page", () => {
    const l = words.readLyrics(`[00:01.00]${"a".repeat(5_000)}\u0000\u202e\n${"[00:02.00]b\n".repeat(9_000)}[00:03.00]c`);
    expect(l?.kind).toBe("plain");
    expect(l && "lines" in l && l.lines.length).toBeLessThanOrEqual(600);
  });
  it("do not keep the server busy, whatever is in them", () => {
    const begun = performance.now();
    for (const bad of ["\n".repeat(400_000), " ".repeat(400_000), "[offset:".repeat(50_000), "[".repeat(400_000), "[00:01.00]".repeat(40_000), "<00:01.00>".repeat(40_000), "\n \t".repeat(130_000)]) words.readLyrics(bad);
    expect(performance.now() - begun).toBeLessThan(3_000);
    expect(words.readLyrics("[ar:Somebody]\n  [offset: +500 ]\n[00:01.00]One\n[00:02.00]Two")).toMatchObject({ kind: "timed", lines: [{ at: 0.5 }, { at: 1.5 }] });
  });
  it("say which line is sung", () => {
    const l = words.readLyrics("[00:05.00]a\n[00:08.00]b", 20);
    if (l?.kind !== "timed") throw new Error();
    expect([0, 5, 7.9, 8, 99].map((t) => words.lineAt(l.lines, t))).toEqual([-1, 0, 0, 1, 1]);
  });
  it("share the time of a line by how long they are, and leave a pause at its end", () => {
    const got = words.wordsOf({ at: 10, to: 30, text: "a beautiful day" });
    expect(got.map((w) => w.text)).toEqual(["a", "beautiful", "day"]);
    expect(got[0]!.at).toBe(10);
    expect(got[1]!.to - got[1]!.at).toBeGreaterThan(got[0]!.to - got[0]!.at);
    expect(got[2]!.to).toBeLessThan(16);
    expect(words.wordsOf({ at: 10, to: 11, text: "a beautiful day" })[2]!.to).toBeCloseTo(11);
  });
});
