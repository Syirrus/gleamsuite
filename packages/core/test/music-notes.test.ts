import { describe, expect, it } from "vitest";
import { musicNotes as m } from "../src/index";

const beats = (n: number, gap = 500, from = 0) => Array.from({ length: n }, (_, i) => from + i * gap);
const note = (at: number, key: number, sure = 80, long = 400) => [at, long, key, sure];
const name = (key: number, fifths: number) => {
  const { step, alter } = m.spell(key, fifths);
  return "CDEFGAB"[step % 7]! + (alter ? (alter > 0 ? "#" : "b") : "") + Math.floor(step / 7);
};

describe("notes as they are written", () => {
  it("are called as the key wants it", () => {
    expect([60, 61, 63, 66, 70].map((k) => name(k, 0))).toEqual(["C4", "C#4", "Eb4", "F#4", "Bb4"]);
    expect([61, 63, 66, 68].map((k) => name(k, 4))).toEqual(["C#4", "D#4", "F#4", "G#4"]);
    expect([61, 63, 66, 68, 59].map((k) => name(k, -5))).toEqual(["Db4", "Eb4", "Gb4", "Ab4", "Cb4"]);
    expect([65, 60].map((k) => name(k, 6))).toEqual(["E#4", "C4"]);
    // Every key sounds as it is written.
    for (let f = -6; f <= 6; f++) for (let k = 21; k < 109; k++) {
      const { step, alter } = m.spell(k, f);
      expect((Math.floor(step / 7) + 1) * 12 + [0, 2, 4, 5, 7, 9, 11][step % 7]! + alter).toBe(k);
    }
  });
  it("tell the key they are in", () => {
    const scale = (home: number) => [0, 2, 4, 5, 7, 9, 11, 12, 7, 4, 0].map((s, i) => note(i * 500, home + s));
    for (const [home, fifths] of [[60, 0], [62, 2], [64, 4], [65, -1], [63, -3], [61, -5]] as const) expect(m.readSheet({ beats: beats(20), per: 4, first: 0, notes: scale(home) })?.fifths).toBe(fifths);
  });
  it("get their place in the bar, also when the song gets slower", () => {
    const s = m.readSheet({ beats: [0, 500, 1000, 1600, 2300], per: 4, first: 0, notes: [note(0, 60), note(255, 64), note(490, 67), note(1310, 72), note(2290, 76)] })!;
    expect(s.notes.map((n) => n.q)).toEqual([0, 2, 4, 10, 16]);
    expect(m.quarter(s, 1.3)).toBeCloseTo(10);
    expect(m.quarter(s, 3)).toBeCloseTo(20);
  });
  it("begin with a bar that is not full, when the first beat is not the first of a bar", () => {
    const s = m.readSheet({ beats: beats(9), per: 4, first: 1, notes: [note(0, 60), note(500, 64)] })!;
    expect(s.notes.map((n) => n.q)).toEqual([12, 16]);
    const early = m.readSheet({ beats: beats(9, 500, 1000), per: 3, first: 0, notes: [note(500, 60), note(1000, 64)] })!;
    expect([early.bar, ...early.notes.map((n) => n.q)]).toEqual([12, 8, 12]);
  });
  it("last until the next one, share beams within a beat, and carry a sign once in a bar", () => {
    const s = m.readSheet({ beats: beats(12), per: 4, first: 0, notes: [note(0, 72), note(250, 73), note(500, 73), note(1000, 74), note(2000, 73), note(0, 48), note(2000, 43)] })!;
    const [up, low] = s.staves;
    expect(up.map((c) => [c.q, c.len, c.beam?.length ?? 0])).toEqual([[0, 2, 2], [2, 2, 2], [4, 4, 0], [8, 8, 0], [16, 16, 0]]);
    expect(low.map((c) => [c.q, c.len])).toEqual([[0, 16], [16, 16]]);
    const sharp = up.flatMap((c) => c.notes).filter((n) => n.key === 73);
    expect(sharp.map((n) => n.sign !== null).slice(1)).toEqual([false, sharp[0]!.sign !== null]);
  });
  it("join what broke in two, keep unsure ones faint and leave out the rest", () => {
    const s = m.readSheet({ beats: beats(8), per: 4, first: 0, notes: [note(0, 60, 60, 60), note(80, 60, 90, 300), note(500, 64, 45), note(1000, 67, 20), note(1500, 20), note(1500, 100)] })!;
    expect(s.notes.map((n) => [n.q, n.key, n.sure])).toEqual([[0, 60, 0.9], [4, 64, 0.45]]);
    expect(s.staves.flat().map((c) => c.loud).sort()).toEqual([false, true]);
  });
  it("are none when there is nothing to write", () => {
    for (const v of [null, {}, { notes: [], beats: [] }, { notes: "x", beats: [1] }, { notes: [["a", 1, 2, 3]], beats: [0, 500] }]) expect(m.readSheet(v)).toBeNull();
    expect(m.readSheet({ notes: [note(1000, 60)], beats: [] })?.notes[0]!.q).toBe(8);
  });
});
