import { expect, it } from "vitest";
import { dropEmptyLine, dropHalfTable, effectWords, settleLink, TEXT_EFFECTS, wholeWords } from "../src/index";

const parts = (text: string) => effectWords(text).map((w) => (w.letters ? w.letters.map((l) => text.slice(l.start, l.end)) : text.slice(w.start, w.end)));

it("today's soft effect is what people get who never chose", () => expect(TEXT_EFFECTS[0]).toBe("soft"));

it("words are split into letters, and every letter keeps its place in the text", () => {
  expect(parts("Hi you.")).toEqual([["H", "i"], ["y", "o", "u", "."]]);
  const text = "  Größe,  café\nnaïve 3½ ";
  for (const w of effectWords(text)) expect(w.letters!.map((l) => text.slice(l.start, l.end)).join("")).toBe(text.slice(w.start, w.end));
});

it("a letter keeps the marks that belong to it", () => expect(parts("cafe\u0301")).toEqual([["c", "a", "f", "e\u0301"]]));

it("joined scripts and emoji stay in one piece", () => {
  expect(parts("مرحبا नमस्ते")).toEqual(["مرحبا", "नमस्ते"]);
  expect(parts("ok 👩‍🚀 🇩🇪 1️⃣")).toEqual([["o", "k"], "👩‍🚀", "🇩🇪", "1️⃣"]);
});

it("scripts without spaces go character by character", () => expect(parts("壁を塗る")).toEqual([["壁"], ["を"], ["塗"], ["る"]]));

it("a word is shown once all of it is due", () => {
  const text = "Paint the wall";
  expect(wholeWords(text, 3, false)).toBe(0);
  expect(wholeWords(text, 5, false)).toBe(5);
  expect(wholeWords(text, 8, false)).toBe(6);
  // The last word may still grow while the answer is being written.
  expect(wholeWords(text, text.length, false)).toBe(10);
  expect(wholeWords(text, text.length, true)).toBe(text.length);
  expect(wholeWords("It’s don't", 8, false)).toBe(5);
});

it("nothing is held back for long: very long words and scripts without spaces", () => {
  expect(wholeWords("a".repeat(80), 60, false)).toBe(60);
  expect(wholeWords("壁を塗る前に", 3, false)).toBe(3);
  expect(wholeWords("Done.", 5, false)).toBe(5);
});

it("what is shown never goes back as more becomes due", () => {
  const text = "Use a **wide** brush, don’t hurry: 2–4 hours (see https://example.com/paint).";
  let before = 0;
  for (let i = 0; i <= text.length; i++) {
    const now = wholeWords(text, i, false);
    expect(now).toBeGreaterThanOrEqual(before);
    before = now;
  }
});

it("an unfinished link shows as its words", () => {
  for (const half of ["see [wikiHow", "see [wikiHow]", "see [wikiHow](", "see [wikiHow](https://www.wiki"]) expect(settleLink(half)).toBe("see wikiHow");
  for (const same of ["see [wikiHow](https://a.b)", "a[0] is", "- [ ] do", "![photo](https://a", "plain"]) expect(settleLink(same)).toBe(same);
  expect(settleLink("see [A](https://a.b), [B](htt")).toBe("see [A](https://a.b), B");
});

it("a list item, heading or quote waits for its first word", () => {
  for (const start of ["Intro\n- ", "Intro\n  * ", "Intro\n12. ", "Intro\n## ", "Intro\n> ", "Intro\n"]) expect(dropEmptyLine(start)).toBe("Intro\n");
  for (const same of ["Intro\n- Keep", "Intro", "Costs 5", "Intro\n1. Start"]) expect(dropEmptyLine(same)).toBe(same);
});

it("a table waits until it is a table", () => {
  const head = "Compared:\n\n| Feature | Matt |";
  for (const half of ["Compared:\n\n|", "Compared:\n\n| Feat", head, head + "\n", head + "\n|", head + "\n|---", head + "\n|---|"]) expect(dropHalfTable(half).trim()).toBe("Compared:");
  for (const same of [head + "\n|---|---|", head + "\n| :-- | --: |\n| Finish | Fl", "a | b", "| one\n| two\n| three", "plain", ""]) expect(dropHalfTable(same)).toBe(same);
});
