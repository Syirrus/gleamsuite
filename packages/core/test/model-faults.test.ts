import { describe, expect, it } from "vitest";
import type { AIStreamEvent } from "../src/ai-tasks";
import { loopStart, saysItActed, serviceDetail, untilLooping, wroteCall } from "../src/model-faults";

describe("a model that repeats itself", () => {
  it("is noticed, and what it said first is kept", () => {
    const text = `It is a safe operation. ${"The risk is low. ".repeat(200)}`;
    const at = loopStart(text)!;
    expect(text.slice(0, at).trim()).toBe("It is a safe operation. The risk is low.");
    expect(loopStart("The risk is low. ".repeat(20))).toBeNull();
  });
  it("is not a long list, an empty table or a rule", () => {
    expect(loopStart(Array.from({ length: 200 }, (_, i) => `- Row ${i} of the list, checked`).join("\n"))).toBeNull();
    expect(loopStart(`| A | B |\n${"|  |  |\n".repeat(400)}`)).toBeNull();
    expect(loopStart("-".repeat(5000))).toBeNull();
  });
  it("is stopped while it writes, also while it thinks", async () => {
    for (const type of ["delta", "thinking"] as const) {
      let stopped = 0;
      const events = async function* (): AsyncGenerator<AIStreamEvent> {
        yield { type: "delta", text: "First. " };
        for (let i = 0; i < 5000 && !stopped; i++) yield { type, text: "Wait, let me check that again. " };
        yield { type: "done", usage: { inputTokens: 1, outputTokens: 1 }, model: "m" };
      };
      const got: AIStreamEvent[] = [];
      for await (const e of untilLooping(events(), () => stopped++)) got.push(e);
      expect(stopped).toBe(1);
      expect(got.length).toBeLessThan(80);
      const last = got.at(-1)!;
      const said = got.flatMap((e) => (e.type === "delta" ? [e.text] : [])).join("");
      expect(last.type === "looping" && said.slice(0, last.keep).trim()).toBe(type === "delta" ? "First. Wait, let me check that again." : "First.");
    }
  });
});

describe("an answer that is not what it seems", () => {
  it("shows a command written as text", () => {
    for (const t of ['<tool_call>{"name": "search_web"}</tool_call>', "<function=search_web> {}", '{"name": "add_slide", "arguments": {"title": "A"}}', "<|im_start|>assistant"]) expect([t, wroteCall(t)]).toEqual([t, true]);
    for (const t of ["Use the <b> tag.", 'The file has {"name": "Ada", "age": 3} in it.', "Call the function f(x) = 2x."]) expect([t, wroteCall(t)]).toEqual([t, false]);
  });
  it("says that it did something", () => {
    for (const t of ["Done, I deleted the file as you asked.", "I have added the paragraph to your document and saved it.", "Your report has been created.", "Ich habe die Tabelle gespeichert.", "J'ai créé le document.", "All done!"]) expect([t, saysItActed(t)]).toEqual([t, true]);
    for (const t of ["The operation takes 20 minutes.", "The leaflet says that drops were made for this.", "I found three leaflets about it.", "The report was written by the NHS.", "Once the operation is done, rest."]) expect([t, saysItActed(t)]).toEqual([t, false]);
  });
  it("gives a service's error in its own words", () => {
    expect(serviceDetail('{"error":{"message":"The model has crashed."}}')).toBe("The model has crashed.");
    expect(serviceDetail('{"error":"no"}')).toBe("no");
    expect(serviceDetail("Bad gateway")).toBe("Bad gateway");
  });
});
