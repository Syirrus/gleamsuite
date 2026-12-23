import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  asLink, createSlide, fromMarkdown, indentBox, listBox, listMarks, parasOf, pointsFrom, safeLink, styleBox, styleWords, textOf, toMarkdown, withParas,
  ownLooks, rewrite, type SlideElement,
} from "../src";

const box = (extra: Partial<SlideElement> = {}): SlideElement => ({ id: "a", type: "text", x: 0, y: 0, w: 100, h: 50, z: 1, ...extra });
const set = (el: SlideElement) => Object.fromEntries(Object.entries(el).filter(([, v]) => v !== undefined));

describe("formatted text on a slide", () => {
  it("colours part of a link and leaves the rest in the colour of links", () => {
    const el = withParas({ type: "text" } as Partial<SlideElement>, fromMarkdown("[see terms](https://example.com/)"));
    const done = styleWords(el, "see", { color: "#ff0000" })!.el;
    expect(done.color).toBeUndefined();
    expect(done.rich![0]!.runs).toEqual([{ text: "see", color: "#ff0000", link: "https://example.com/" }, { text: " terms", link: "https://example.com/" }]);
  });

  it("keeps a box in one style plain", () => {
    const el = withParas(box({ fontSize: 20 }), [{ runs: [{ text: "One ", bold: true }, { text: "two", bold: true }] }, { runs: [{ text: "three", bold: true }] }]);
    expect(set(el)).toEqual(set(box({ fontSize: 20, text: "One two\nthree", bold: true })));
  });

  it("keeps on the words only what sets them apart", () => {
    const el = withParas(box({ bold: true }), [{ runs: [{ text: "A long bold start " }, { text: "end", bold: false, color: "#ff0000" }] }]);
    expect(el.text).toBe("A long bold start end");
    expect(el.bold).toBe(true);
    // The other words are in the theme's colour, so the box cannot take one.
    expect(el.color).toBeUndefined();
    expect(el.rich).toEqual([{ runs: [{ text: "A long bold start " }, { text: "end", bold: false, color: "#ff0000" }] }]);
  });

  it("gives the box the look most words have", () => {
    const el = withParas(box({ fontSize: 20 }), [{ runs: [{ text: "Mostly thirty", fontSize: 30 }, { text: "ten", fontSize: 10 }] }], true);
    expect(el.fontSize).toBe(30);
    expect(el.rich![0]!.runs).toEqual([{ text: "Mostly thirty" }, { text: "ten", fontSize: 10 }]);
  });

  it("keeps the look of a box whose words were all removed", () => {
    const el = withParas(box({ text: "x", color: "#123456", bold: true, fontSize: 40 }), [{ runs: [] }], true);
    expect(el).toMatchObject({ text: "", color: "#123456", bold: true, fontSize: 40 });
  });

  it("ignores formatting that belongs to other words", () => {
    const el = withParas(box(), [{ list: "bullet", runs: [{ text: "One" }] }]);
    expect(parasOf(el)).toEqual([{ list: "bullet", runs: [{ text: "One" }] }]);
    expect(parasOf({ ...el, text: "Changed by an older app" })).toEqual([{ runs: [{ text: "Changed by an older app" }] }]);
    expect(parasOf({ text: "x", rich: "nonsense" as never })).toEqual([{ runs: [{ text: "x" }] }]);
    expect(parasOf({ text: "x", rich: [{ runs: [{ text: 5 }] }] as never })).toEqual([{ runs: [{ text: "x" }] }]);
  });

  it("styles a whole box over what its words had", () => {
    const el = withParas(box(), [{ runs: [{ text: "plain " }, { text: "red", color: "#ff0000", bold: true }] }]);
    const red = styleBox(el, { color: "#00ff00" });
    expect(red.color).toBe("#00ff00");
    expect(red.rich![0]!.runs).toEqual([{ text: "plain " }, { text: "red", bold: true }]);
    expect(styleBox(red, { bold: undefined }).rich).toBeUndefined();
    // Back to the theme's colour.
    expect(set(styleBox(red, { color: undefined }))).not.toHaveProperty("color");
  });

  it("leaves links in the colour of links", () => {
    const words = [{ text: "Read " , color: "#3d3d3d" }, { text: "this", link: "https://a.test" }];
    const el = withParas(box(), [{ runs: words }], true);
    expect(el.color).toBe("#3d3d3d");
    expect(el.rich![0]!.runs).toEqual([{ text: "Read " }, { text: "this", link: "https://a.test" }]);
    // The same when the words around it change colour later.
    const blue = withParas(el, [{ runs: [{ text: "Read ", color: "#0000ff" }, { text: "this", link: "https://a.test" }] }]);
    expect(blue.color).toBe("#0000ff");
    expect(blue.rich![0]!.runs[1]).toEqual({ text: "this", link: "https://a.test" });
    expect(withParas(box({ color: "#ff0000" }), [{ runs: [{ text: "all", link: "https://a.test" }] }]).color).toBe("#ff0000");
  });

  it("keeps looks Markdown cannot say when the text is written anew", () => {
    const el = withParas(box({ bold: true, fontSize: 20 }), [
      { list: "bullet", runs: [{ text: "First " }, { text: "red", color: "#ff0000" }] },
      { list: "bullet", runs: [{ text: "Second " }, { text: "light", bold: false }] },
    ]);
    expect(ownLooks(el)).toEqual([{ words: "red", look: { color: "#ff0000" } }, { words: "light", look: { bold: false } }]);
    // Lines without marks stay the list they were.
    const next = rewrite(el, "First red\nA new one\nSecond light");
    expect(next.rich).toEqual([
      { list: "bullet", runs: [{ text: "First " }, { text: "red", color: "#ff0000" }] },
      { list: "bullet", runs: [{ text: "A new one" }] },
      { list: "bullet", runs: [{ text: "Second " }, { text: "light", bold: false }] },
    ]);
    // Which "red" was meant is not clear any more.
    expect(rewrite(el, "- red or red").rich).toEqual([{ list: "bullet", runs: [{ text: "red or red" }] }]);
    expect(rewrite(box({ role: "title", text: "x" }), "1. Introduction").rich).toBeUndefined();
  });

  it("numbers lists per level", () => {
    const p = (list: "bullet" | "number" | undefined, level = 0, more = false, start?: number) => ({ list, level, more, start, runs: [{ text: "x" }] });
    const marks = (...paras: Parameters<typeof listMarks>[0]) => listMarks(paras).map((m) => m?.text ?? null);
    expect(marks(p("number"), p("number", 1), p("number", 1), p("number", 2), p("number"), p("number", 1))).toEqual(["1.", "a.", "b.", "i.", "2.", "a."]);
    expect(marks(p("number"), p("number", 0, true), p("number"), p(undefined), p("number"))).toEqual(["1.", null, "2.", null, "1."]);
    expect(marks(p("number", 0, false, 4), p("number"), p("bullet"), p("number"))).toEqual(["4.", "5.", "•", "1."]);
    expect(marks(p("bullet"), p("bullet", 1), p("bullet", 2), p("bullet", 3))).toEqual(["•", "◦", "▪", "•"]);
    expect(listMarks([p("number", 1, false, 28)])[0]).toEqual({ text: "ab.", n: 28, first: 28 });
  });

  it("turns lines into a list and back", () => {
    const el = listBox(box({ text: "One\n\nTwo" }), "number");
    expect(el.rich).toEqual([{ list: "number", runs: [{ text: "One" }] }, { runs: [] }, { list: "number", runs: [{ text: "Two" }] }]);
    const deep = indentBox(el, 1);
    expect(deep.rich![0]!.level).toBe(1);
    expect(indentBox(indentBox(deep, -1), -1).rich![0]).not.toHaveProperty("level");
    expect(set(listBox(deep, null))).toEqual(set(box({ text: "One\n\nTwo" })));
  });

  it("reads and writes light Markdown", () => {
    const text = "Plain with **bold**, *italic* and ***both***\n- One\n  - Under [the site](https://example.com/a_(b))\n    1. Deep\n    2. ~~Deeper~~\n  more of it\n- Two\n\n3. Three\n4. Four";
    const paras = fromMarkdown(text);
    expect(textOf(paras)).toBe("Plain with bold, italic and both\nOne\nUnder the site\nDeep\nDeeper\nmore of it\nTwo\n\nThree\nFour");
    expect(paras.map((p) => [p.list, p.level, p.start, p.more])).toEqual([
      [undefined, undefined, undefined, undefined], ["bullet", undefined, undefined, undefined], ["bullet", 1, undefined, undefined], ["number", 2, undefined, undefined],
      ["number", 2, undefined, undefined], ["bullet", undefined, undefined, true], ["bullet", undefined, undefined, undefined], [undefined, undefined, undefined, undefined],
      ["number", undefined, 3, undefined], ["number", undefined, undefined, undefined],
    ]);
    expect(paras[2]!.runs[1]).toEqual({ text: "the site", link: "https://example.com/a_(b)" });
    for (const t of ["- One\n  - Two\n    more\n- Three", "1. One\n   1. Sub\n2. Two", "a **b** c", "un**believ**able", "[x](https://a.test)"]) {
      const el = withParas(box(), fromMarkdown(t));
      expect(parasOf(withParas(box(), fromMarkdown(toMarkdown(el))))).toEqual(parasOf(el));
    }
  });

  it("leaves ordinary text alone", () => {
    for (const t of ["5 * 3 * 2 = 30", "snake_case and *", "a - b", "-5 degrees", "2027 was good", "[note] (x)", "f(x) = x**2 + y**2", "\\ path", "* "]) {
      expect(textOf(fromMarkdown(t))).toBe(t);
      expect(parasOf(withParas(box(), fromMarkdown(t)))).toEqual([{ runs: [{ text: t }] }]);
    }
    expect(fromMarkdown("1. Introduction", { lists: false })).toEqual([{ runs: [{ text: "1. Introduction" }] }]);
    // Words that would read as marks survive the trip to the assistant and back.
    for (const t of ["- not a list", "**not bold**", "1. not a list", "see [this](https://a.test)", "* star"]) {
      expect(parasOf(withParas(box(), fromMarkdown(toMarkdown(box({ text: t })))))).toEqual([{ runs: [{ text: t }] }]);
    }
    expect(toMarkdown(box({ text: "5 * 3" }))).toBe("5 * 3");
    const odd = withParas(box(), [{ runs: [{ text: "un" }, { text: "believ", italic: true }, { text: "able" }] }]);
    expect(toMarkdown(odd)).toBe("unbelievable");
  });

  it("makes points of several lines without marks", () => {
    expect(pointsFrom("One\nTwo\n").map((p) => p.list)).toEqual(["bullet", "bullet"]);
    expect(pointsFrom("Only one")).toEqual([{ runs: [{ text: "Only one" }] }]);
    expect(pointsFrom("Intro\n- One").map((p) => p.list)).toEqual([undefined, "bullet"]);
  });

  it("styles some words", () => {
    const el = withParas(box({ text: "" }), fromMarkdown("Sales rose, sales fell\n- Sales"));
    const all = styleWords(el, "Sales", { bold: true })!;
    expect(all.count).toBe(2);
    expect(toMarkdown(all.el)).toBe("**Sales** rose, sales fell\n- **Sales**");
    expect(toMarkdown(styleWords(el, "Sales", { bold: true }, 2)!.el)).toBe("Sales rose, sales fell\n- **Sales**");
    expect(styleWords(el, "SALES FELL", { italic: true })!.count).toBe(1);
    expect(styleWords(el, "profit", { bold: true })).toBeNull();
    const linked = styleWords(all.el, "Sales rose", { link: "https://a.test" }, 1)!.el;
    expect(toMarkdown(linked)).toContain("[**Sales**](https://a.test)[ rose](https://a.test)".replace("[ rose]", " [rose]"));
    expect(toMarkdown(styleWords(linked, "Sales rose", { link: null }, 1)!.el)).toBe(toMarkdown(all.el));
  });

  it("lets only safe links through", () => {
    expect(safeLink("javascript:alert(1)")).toBeUndefined();
    expect(safeLink(" https://a.test ")).toBe("https://a.test");
    expect(asLink("example.com/x?y")).toBe("https://example.com/x?y");
    expect(asLink("me@example.com")).toBe("mailto:me@example.com");
    expect(asLink("javascript:alert(1)")).toBeNull();
    expect(asLink("two words")).toBeNull();
    expect(withParas(box(), [{ runs: [{ text: "x", link: "javascript:alert(1)" }] }]).rich).toBeUndefined();
    expect(textOf(fromMarkdown("[x](javascript:alert(1))"))).toBe("x");
  });

  it("makes a slide's body a list when it has several points", () => {
    const doc = new Y.Doc();
    doc.getArray("s").push([createSlide("title-content", { title: "1. Start", body: "One\nTwo **big**" })]);
    const els = [...((doc.getArray("s").get(0) as Y.Map<unknown>).get("elements") as Y.Map<SlideElement>).values()];
    expect(els.find((e) => e.role === "title")).toMatchObject({ text: "1. Start" });
    expect(els.find((e) => e.role === "title")).not.toHaveProperty("rich");
    expect(els.find((e) => e.role === "body")).toMatchObject({ text: "One\nTwo big", rich: [{ list: "bullet" }, { list: "bullet" }] });
  });
});
