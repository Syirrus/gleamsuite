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

  it("moves and copies elements to other slides, with the lines between them", async () => {
    const { doc, tools } = deck();
    tools.getInput();
    await tools.apply([
      call("add_diagram", { slide: 1, boxes: [{ name: "a", text: "Order" }, { name: "b", text: "Ship" }], lines: [{ from: "a", to: "b" }] }),
      call("add_slide", { layout: "title-content", title: "Next" }),
    ]);
    tools.getInput();
    const label = (text: string) => `e${readSlides(doc)[0]!.elements.findIndex((e) => e.text === text) + 1}`;
    const boxes = [label("Order"), label("Ship")];
    const calls = [
      call("move_elements", { slide: 1, elements: boxes, to_slide: 2, y: 300 }),
      // Said after the move, it still finds the box by the label it was given with.
      call("update_element", { slide: 1, element: boxes[0], fill: "#ff0000" }),
      call("add_slide", { layout: "blank" }),
      call("move_elements", { slide: 1, elements: ["e1"], to_slide: 3, copy: true }),
    ];
    calls.forEach((_, i) => tools.validate!(calls.slice(0, i + 1)));
    expect(tools.describe(calls[0]!)).toMatch(/^Move e\d .*"Order".* from slide 1 to slide 2, y=300$/);
    await tools.apply(calls);
    const [one, two, three] = readSlides(doc);
    expect(one!.elements.every((e) => e.role)).toBe(true);
    const [order, ship] = ["Order", "Ship"].map((t) => two!.elements.find((e) => e.text === t)!);
    expect(order).toMatchObject({ fill: "#ff0000", y: 300 });
    expect(two!.elements.find((e) => e.type === "line")!.line).toMatchObject({ from: { id: order!.id }, to: { id: ship!.id } });
    // The empty text box of that slide gave way.
    expect(two!.elements.some((e) => e.role === "body")).toBe(false);
    expect(three!.elements.map((e) => e.role)).toEqual(["title"]);
    expect(() => tools.validate!([call("move_elements", { slide: 1, elements: ["e1"], to_slide: 9 })])).toThrow(/no slide 9/);
    tools.getInput();
    expect(() => tools.describe(call("move_elements", { slide: 1, elements: ["e1"] }))).toThrow(/Nothing would move/);
    // An element that leaves does not take a step after it along unnoticed.
    const gone = [call("delete_element", { slide: 1, element: "e1" }), call("move_elements", { slide: 1, elements: ["e1"], to_slide: 2 })];
    expect(() => tools.validate!(gone)).toThrow(/would do nothing/);
  });

  it("changes the look of every slide, and keeps the footer with another theme", async () => {
    const { doc, tools } = deck();
    tools.getInput();
    const calls = [call("edit_master", { title_color: "#0000ff", title_font: "Montserrat", footer: "Team day", slide_numbers: false }), call("set_theme", { theme: "midnight" })];
    const seen = tools.preview(calls.slice(0, 1));
    expect(seen.changes).toHaveLength(1);
    expect([seen.master.titleColor, seen.masterAfter.titleColor]).toEqual([DEFAULT_MASTER.titleColor, "#0000ff"]);
    await tools.apply(calls.slice(0, 1));
    expect(readMaster(doc)).toMatchObject({ titleColor: "#0000ff", footer: "Team day", showSlideNumber: false, bodyColor: DEFAULT_MASTER.bodyColor });
    expect(readMaster(doc).titleFont).toContain("Montserrat");
    expect(tools.getInput().meta).toMatchObject({ footer: "Team day", "slide numbers": "off" });
    await tools.apply(calls.slice(1));
    expect(readMaster(doc)).toMatchObject({ footer: "Team day", showSlideNumber: false, titleColor: "#f5f1e8" });
    expect(() => tools.describe(call("edit_master", { accent: "red" }))).toThrow(/hex/);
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
