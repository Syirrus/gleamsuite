import { describe, expect, it } from "vitest";
import { correctionNote, correctionRequest } from "../src/corrections";
import { FACT_CHECK_HEADING, checkedDocument, withoutFactCheck } from "../src/checked-document";
import { answerToKeep } from "../src/corrections";
import { broughtBlock, pickSaved } from "../src/saved-sources";

const weight = { text: "Weight gain is a\nwell-documented issue.", note: "Only linked to weight gain with a Western diet and smoking", source: "https://pmc.example/1" };

describe("a correction as a request", () => {
  it("says what is wrong, what is right and where that was found", () => {
    const ask = correctionRequest([weight], "answer");
    expect(ask).toContain('"Weight gain is a well-documented issue."\nMy correction: Only linked to weight gain with a Western diet and smoking.\nWhere I found it: https://pmc.example/1');
    expect(ask).toContain("Open the source I name and check it.");
    expect(ask).toContain("write the whole answer this is from again");
  });

  it("takes several at once, and asks to open nothing when no source is named", () => {
    const ask = correctionRequest([{ text: "One.", note: "Two." }, { text: "Three.", note: "Four?" }], "answer");
    expect(ask).toContain('1. "One."\nMy correction: Two.\n\n2. "Three."\nMy correction: Four?');
    expect(ask).not.toMatch(/open|source/i);
    expect(correctionRequest([{ text: "One." }], "file")).toContain('"One."\nIt is wrong. Leave it out, or say what the sources say instead.');
  });

  it("asks for the places in a file, not for a new text", () => {
    const ask = correctionRequest([weight], "file");
    expect(ask).toContain("Change only this place");
    expect(ask).not.toContain("whole answer");
  });

  it("goes along with later requests", () => {
    expect(correctionNote(weight)).toBe('not "Weight gain is a well-documented issue." but, as the user corrected it: "Only linked to weight gain with a Western diet and smoking" (source: https://pmc.example/1)');
    const pick = { ...pickSaved([], "weight", { chars: 900 }), corrected: [weight] };
    expect(broughtBlock(pick, { titles: ["SSRIs"], module: "docs", web: true })).toContain("the correction counts over what the answers above say. Write not \"Weight gain");
  });
});

describe("a corrected answer as a document", () => {
  const ask = correctionRequest([weight], "answer");
  const text = "## Weight\n\nWeight gain is linked to a Western diet and smoking. It was seen in 12% of patients.";

  it("leaves out what was said about the correction", () => {
    expect(answerToKeep(ask, `The page says it a little differently.\n\n---\n\n${text}`)).toBe(text);
    // Any other answer stays whole, and so does one where the line parts its own sections.
    expect(answerToKeep("What are the risks?", `Intro.\n\n---\n\n${text}`)).toContain("Intro.");
    expect(answerToKeep(ask, `${text}\n\n---\n\nShort end.`)).toContain("## Weight");
  });

  it("keeps every word and says what was checked, corrected and left", () => {
    const sources = [
      { title: "Study [2017]", url: "https://pmc.example/a(1)", text: "Weight gain is linked to a Western diet and smoking. It was seen in 12% of patients.", date: "2017" },
      { title: "Never used", url: "https://other.example", text: "Bicycles need oil." },
    ];
    const answer = `${text} Two in three patients lost their hair within 9 days.`;
    const made = checkedDocument({ title: "SSRIs", answer, sources, checks: [{ ...weight, verdict: "corrected" }], at: new Date("2026-12-24T12:00:00Z") });
    expect(made.startsWith(`# SSRIs\n\n${answer}\n\n## ${FACT_CHECK_HEADING}`)).toBe(true);
    expect(made).toContain("Checked on 24 December 2026");
    expect(made).toContain("- 1 stood out and was not looked at");
    expect(made).toContain("### Not looked at\n\n- “Two in three patients lost their hair within 9 days.”");
    expect(made).toContain("Before: “Weight gain is a well-documented issue.” Correction: “Only linked to weight gain with a Western diet and smoking” ([pmc.example](https://pmc.example/1))");
    expect(made).toContain("- [Study 2017](https://pmc.example/a%281%29), 2017");
    expect(made).not.toContain("Never used");
    expect(withoutFactCheck(made)).toBe(`# SSRIs\n\n${answer}`);
  });

  it("does not hide a sentence marked wrong that is still there", () => {
    const made = checkedDocument({ title: "T", answer: text, sources: [], checks: [{ text: "It was seen in 12% of patients.", verdict: "wrong" }], at: new Date("2026-12-24T12:00:00Z") });
    expect(made).toContain("- 1 is marked as not right and still in the text");
    expect(made).toContain("### Not right, and still in the text\n\n- “It was seen in 12% of patients.”");
  });
});
