import { describe, expect, it } from "vitest";
import { researchTitle } from "../src/research";

describe("a subject's name", () => {
  it.each([
    ["What are the main risks of a facelift? Read the pages.", "The main risks of a facelift"],
    ["Please tell me about the risks of a facelift?", "The risks of a facelift"],
    ["hey, can you look up heat pumps in old houses", "Heat pumps in old houses"],
    ["How long does recovery take?", "How long does recovery take"],
    ["mortgage", "Mortgage"],
    ["What is love?", "What is love"],
    ["  Compare\nthe two\toptions  ", "Compare the two options"],
    ["Is version 2.5 of it safe to use?", "Is version 2.5 of it safe to use"],
    ["", "Research"],
    ["???", "???"],
  ])("%j becomes %j", (ask, title) => expect(researchTitle(ask)).toBe(title));
  it("is cut at a word", () => {
    const title = researchTitle(`Compare ${"insulation ".repeat(20)}`);
    expect(title.length).toBeLessThanOrEqual(81);
    expect(title).toMatch(/insulation…$/);
  });
});
