import { beforeAll, describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { AIToolCall } from "../src/index";
import type { Easel } from "../src/agent/easel";
import { DEFAULT_MASTER, addSlide, measureWith, readMaster, readSlides, setMaster, slideTools } from "../src/slides";

const call = (name: string, args: Record<string, unknown>): AIToolCall => ({ id: name, name, arguments: args });
const easel: Easel = { canvas: () => null, path: () => null as never, picture: async () => null, fonts: async () => {} };

function deck() {
  const doc = new Y.Doc();
  setMaster(doc, DEFAULT_MASTER);
  addSlide(doc, "title-content", 0);
  const saved: string[] = [];
  const tools = slideTools({
    fileId: "f",
    doc,
    easel,
    drawings: { save: async (svg) => `/media/${saved.push(svg)}`, load: async (src) => (src === "/media/1" ? saved[0]! : null) },
    state: () => ({ slides: readSlides(doc), master: readMaster(doc), currentId: readSlides(doc)[0]?.id ?? null, selection: [], range: null, title: "Deck" }),
    onApplied: () => {},
  });
  return { doc, tools, saved };
}

describe("the assistant's tools for a deck, without a browser", () => {
  // About as wide as letters are, without a canvas.
  beforeAll(() => measureWith((text, font) => text.length * Number(/([\d.]+)px/.exec(font)![1]) * 0.5));

  it("reads, tries out and applies changes", async () => {
    const { doc, tools, saved } = deck();
    expect(tools.getInput().context).toContain("Slide 1");
    const calls = [
      call("update_element", { slide: 1, element: "e1", text: "Budget" }),
      call("add_slide", { after_slide: 1, layout: "title-content", title: "Costs", body: "- Rent\n- Food" }),
      call("add_table", { slide: 2, rows: [["Item", "Cost"], ["Rent", "900"]] }),
      call("add_drawing", { slide: 1, svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>', description: "A red square" }),
    ];
    calls.forEach((c, i) => {
      tools.describe(c);
      tools.validate!(calls.slice(0, i + 1));
    });
    const seen = tools.preview(calls);
    expect(seen.changes.map((c) => c.number)).toEqual([1, 2]);
    expect(readSlides(doc)).toHaveLength(1);
    await tools.apply(calls);
    const slides = readSlides(doc);
    expect(slides).toHaveLength(2);
    expect(slides[0]!.elements.some((e) => e.src === "/media/1")).toBe(true);
    expect(saved).toHaveLength(1);
    const table = slides[1]!.elements.find((e) => e.table)!;
    expect(table.h).toBeGreaterThan(20);
    expect(tools.getInput().context).toContain('["Rent","900"]');
  });

  it("knows whether the deck is still the one its changes were made for", () => {
    const { doc, tools } = deck();
    tools.getInput();
    const mark = tools.basis!();
    expect(tools.resume!(mark)).toBe(true);
    addSlide(doc, "blank", 1);
    expect(tools.resume!(mark)).toBe(false);
  });
});
