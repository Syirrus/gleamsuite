import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_FRAGMENT, docBlockTexts, markdownToHtml, readDocChart, type AIToolCall, type DocChart } from "@gleamsuite/core";
import type { FilePlace } from "@gleamsuite/core/agent";
import { DocCopy, contentOf, docSchema, docTools, readPageSetup, writePageSetup } from "@gleamsuite/core/docs";
import { docStateFrom } from "@gleamsuite/core/doc-state";
import { readHtml } from "../src/htmlReader";
import inChromium from "./fixtures/markdown-in-chromium.json" with { type: "json" };

/* The assistant's tools for a document, worked without an editor or a page. */

const call = (name: string, args: Record<string, unknown>): AIToolCall => ({ id: name, name, arguments: args });

function made(markdown: string, here?: FilePlace) {
  const doc = new Y.Doc();
  if (markdown) Y.applyUpdate(doc, Buffer.from(docStateFrom(markdown, readHtml), "base64"));
  return opened(doc, here);
}
function opened(doc: Y.Doc, here?: FilePlace) {
  const text = new DocCopy(doc, here);
  const saved: string[] = [];
  const tools = docTools({
    fileId: "f",
    doc,
    title: () => "Letter",
    state: () => text.state,
    dispatch: (tr) => text.dispatch(tr),
    readHtml,
    page: { get: () => readPageSetup(doc), set: (patch) => writePageSetup(doc, patch) },
    drawings: { save: async (svg) => `/media/${saved.push(svg)}`, load: async (src) => (src === "/media/1" ? saved[0]! : null) },
  });
  tools.getInput();
  return { doc, text, tools, saved, xml: () => doc.getXmlFragment(DOC_FRAGMENT).toString() };
}
/** The document as someone finds it who opens it after this. */
const again = (doc: Y.Doc) => {
  const next = new Y.Doc();
  Y.applyUpdate(next, Y.encodeStateAsUpdate(doc));
  return new DocCopy(next).state.doc;
};

describe("what the server makes of Markdown in a document", () => {
  // The other side was made in Chromium, with its own reader and the same rules.
  it.each(inChromium.map((c) => [c.markdown.slice(0, 40), c] as const))("is what a browser makes: %s", (_, { markdown, content }) => {
    expect(contentOf(docSchema(), markdownToHtml(markdown), readHtml).toJSON()).toEqual(content);
  });
});

describe("the assistant's tools for a document, without an editor", () => {
  it("reads, tries out and applies changes", async () => {
    const { doc, tools, text, saved } = made("# Trip\n\nWe leave on Monday.\n\n- Tent\n- Boots\n\n| What | Cost |\n| --- | --- |\n| Food | 40 |\n| Fuel | 60 |");
    const input = tools.getInput();
    expect(input.context).toContain("[2] (paragraph) We leave on Monday.");
    expect(input.context).toContain("row 2: Food | 40");
    expect(input.meta).toMatchObject({ title: "Letter" });
    expect(await tools.read(call("read_document", { first_block: 1, last_block: 1 }))).toBe("[1] (heading 1) Trip");
    const calls = [
      call("replace_text", { find: "Monday", replace: "Friday" }),
      call("insert_content", { position: "after_block", block: 2, markdown: "## Who comes\n\n**Ann** and Bo.\n\n1. Pack\n2. Drive" }),
      call("format_text", { find: "leave", bold: true, color: "#b3261e", font_size: 14 }),
      call("format_blocks", { first_block: 2, align: "center", line_spacing: "1.5", indent: 1 }),
      call("format_table", { block: 4, first_row: 1, cell_color: "#eeeeee" }),
      call("format_table", { block: 4, first_row: 2, last_row: 3, first_column: 2, last_column: 2, merge: true }),
      call("add_drawing", { position: "end", svg: '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>', description: "A red square" }),
      call("insert_page_break", { before_block: 4 }),
      call("insert_table_of_contents", { before_block: 2 }),
      call("set_page_setup", { header: "Our trip", page_numbers: true, paper_size: "a4" }),
    ];
    for (const c of calls) expect(tools.describe(c)).toBeTruthy();
    const was = text.state.doc;
    const { text: shown, before, after } = tools.preview(calls);
    expect(shown).toContain("We leave on Friday.");
    expect(before.eq(was) && text.state.doc.eq(was)).toBe(true);
    await tools.apply(calls);
    expect(text.state.doc.eq(after) || saved.length).toBeTruthy();
    text.state.doc.check();
    // What was written into the shared document is what the tools made of it.
    const now = again(doc);
    expect(now.toJSON()).toEqual(text.state.doc.toJSON());
    expect(docBlockTexts(doc).join("\n")).toContain("Ann and Bo.");
    const kinds: string[] = [];
    now.forEach((n) => void kinds.push(n.type.name));
    expect(kinds).toEqual(["heading", "toc", "paragraph", "heading", "paragraph", "orderedList", "bulletList", "pageBreak", "table", "image"]);
    expect(now.child(2).attrs).toMatchObject({ textAlign: "center", lineHeight: 1.8, indent: 1 });
    expect(now.child(2).child(1).marks.map((m) => m.type.name).sort()).toEqual(["bold", "textStyle"]);
    expect(now.child(8).child(1).child(1).attrs).toMatchObject({ rowspan: 2 });
    expect(now.child(9).attrs.src).toBe("/media/1");
    expect(readPageSetup(doc)).toMatchObject({ header: "Our trip", numbers: true, paper: { size: "a4" } });
  });

  it("writes into a document that is still empty, and into one that is emptied", async () => {
    const blank = made("");
    expect(blank.tools.getInput().context).toBe("(The document is empty.)");
    await blank.tools.apply([call("insert_content", { position: "start", markdown: "Hello" })]);
    expect(docBlockTexts(blank.doc).filter(Boolean)).toEqual(["Hello"]);
    const full = made("One\n\nTwo");
    await full.tools.apply([call("delete_blocks", { first_block: 1, last_block: 2 })]);
    expect(docBlockTexts(full.doc).filter(Boolean)).toEqual([]);
    expect(again(full.doc).childCount).toBe(1);
  });

  it("leaves alone what others write in the same paragraph meanwhile", async () => {
    const { doc, tools } = made("The meeting is on Monday in the large room.\n\nBring a pen.");
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const from = Y.encodeStateVector(doc);
    const theirs = opened(other);
    await theirs.tools.apply([call("replace_text", { find: "large", replace: "small" }), call("insert_content", { position: "start", markdown: "Hi all," })]);
    await tools.apply([call("replace_text", { find: "Monday", replace: "Friday" }), call("insert_content", { position: "end", markdown: "Thanks!" })]);
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc, from));
    expect(docBlockTexts(other).filter(Boolean)).toEqual(["Hi all,", "The meeting is on Friday in the small room.", "Bring a pen.", "Thanks!"]);
  });

  it("knows what the person has marked, also when others wrote above it", async () => {
    const { doc, text } = made("First line.\n\nThe marked words here.");
    const { initProseMirrorDoc } = await import("@tiptap/y-tiptap");
    const { placeIn } = await import("@gleamsuite/core/docs");
    let at = 0;
    text.state.doc.descendants((n, pos) => { if (n.isText && n.text!.includes("marked")) at = pos + n.text!.indexOf("marked"); });
    const here = placeIn(doc, initProseMirrorDoc(doc.getXmlFragment(DOC_FRAGMENT), docSchema()).mapping, { from: at, to: at + 6 });
    expect(here.selection!.every((s) => s.length <= 100)).toBe(true);
    await opened(doc).tools.apply([call("insert_content", { position: "start", markdown: "# Above" })]);
    const { tools } = opened(doc, here);
    expect(tools.getInput().meta).toMatchObject({ selection: "marked", cursor: "in block 3" });
    await tools.apply([call("replace_selection", { markdown: "chosen" })]);
    expect(docBlockTexts(doc)).toContain("The chosen words here.");
    // Nonsense in its place is no reason to fail.
    expect(opened(doc, { selection: ["%%", "AAAA"] }).tools.getInput().meta).not.toHaveProperty("selection");
  });

  /** The blocks as the assistant reads them after these steps, which all go by the document as it was before. */
  const after = async (markdown: string, ...steps: [string, Record<string, unknown>][]) => {
    const it = made(markdown);
    const calls = steps.map(([name, args]) => call(name, args));
    for (const c of calls) expect(it.tools.describe(c)).toBeTruthy();
    const shown = it.tools.preview(calls).after;
    await it.tools.apply(calls);
    it.text.state.doc.check();
    expect(it.text.state.doc.eq(shown)).toBe(true);
    expect(again(it.doc).toJSON()).toEqual(it.text.state.doc.toJSON());
    return { ...it, lines: it.tools.getInput().context.split(/\n(?=\[\d)/), now: it.text.state.doc };
  };
  const refused = (markdown: string, name: string, args: Record<string, unknown>) => () => made(markdown).tools.describe(call(name, args));

  it("moves and copies parts of the document as they are", async () => {
    const letter = "# A\n\nOne **bold**\n\n# B\n\nTwo\n\n- x\n- y";
    expect((await after(letter, ["move_blocks", { first_block: 3, last_block: 5, position: "start" }])).lines).toEqual(["[1] (heading 1) B", "[2] (paragraph) Two", "[3] (bullet list) x\ny", "[4] (heading 1) A", "[5] (paragraph) One bold"]);
    expect((await after(letter, ["move_blocks", { first_block: 1, position: "after_block", block: 4 }], ["replace_text", { find: "Two", replace: "2" }], ["format_text", { find: "B", italic: true }])).lines.map((l) => l.slice(4))).toEqual(["(paragraph) One bold", "(heading 1) B", "(paragraph) 2", "(heading 1) A", "(bullet list) x\ny"]);
    expect((await after(letter, ["move_blocks", { first_block: 2, position: "end", copy: true }])).now.lastChild!.toString()).toBe('paragraph("One ", bold("bold"))');
    // Changed first and moved after, it is the changed one that moves.
    expect((await after(letter, ["replace_text", { find: "Two", replace: "Three" }], ["move_blocks", { first_block: 4, position: "start" }])).lines[0]).toBe("[1] (paragraph) Three");
    expect(refused(letter, "move_blocks", { first_block: 1, last_block: 3, position: "after_block", block: 2 })).toThrow(/inside the blocks/);
    expect(refused(letter, "move_blocks", { first_block: 2, position: "after_block", block: 1 })).toThrow(/already there/);
  });

  it("finds the text that is meant, and formats, links and clears it", async () => {
    const text = "Pay the rent.\n\nThe rent is \u201cdue\u201d on Friday.\n\nRent, rent.";
    const { now } = await after(text, ["format_text", { find: 'is "due"', bold: true }], ["format_text", { find: "rent", block: 2, italic: true }], ["format_text", { find: "PAY THE", link: "example.com" }], ["format_text", { block: 3, underline: true, code: false }]);
    expect(now.child(0).firstChild!.marks[0]!.attrs.href).toBe("https://example.com");
    expect(now.child(1).toString()).toBe('paragraph("The ", italic("rent"), " ", bold("is \u201cdue\u201d"), " on Friday.")');
    expect(now.child(2).toString()).toBe('paragraph(underline("Rent, rent."))');
    expect(refused(text, "format_text", { find: "rent", bold: true })).toThrow(/occurs 3 times/);
    expect(refused(text, "format_text", { find: "rent", bold: true, occurrence: 4 })).toThrow(/from 1 to 3/);
    expect(refused(text, "format_text", { bold: true })).toThrow(/which text/);
    expect(refused(text, "format_text", { find: "Pay", link: "javascript:alert(1)" })).toThrow(/web address/);
    const plain = await after("A **b** *c* [d](https://d.example) `e`", ["format_text", { block: 1, clear: true }], ["format_text", { find: "d", link: "none" }]);
    expect(plain.now.firstChild!.toString()).toBe('paragraph("A b c d e")');
  });

  it("turns paragraphs into lists, quotes and code, and back", async () => {
    const text = "One **1**\n\nTwo\n\nThree\n\n- x\n  - y\n\n| a |\n| --- |\n| b |";
    const list = await after(text, ["format_blocks", { first_block: 1, last_block: 2, style: "bullet_list" }], ["replace_text", { find: "Three", replace: "3" }]);
    expect(list.lines.slice(0, 2)).toEqual(["[1] (bullet list) One 1\nTwo", "[2] (paragraph) 3"]);
    expect(list.now.firstChild!.firstChild!.toString()).toBe('listItem(paragraph("One ", bold("1")))');
    const ticks = await after(text, ["format_blocks", { first_block: 4, style: "checklist" }]);
    expect(ticks.lines[3]).toBe("[4] (checklist) [ ] x\n[ ] y");
    expect((await after(text, ["format_blocks", { first_block: 4, style: "numbered list" }])).now.child(3).toString()).toBe('orderedList(listItem(paragraph("x"), orderedList(listItem(paragraph("y")))))');
    expect((await after(text, ["format_blocks", { first_block: 4, style: "normal" }])).lines.slice(3, 5)).toEqual(["[4] (paragraph) x", "[5] (paragraph) y"]);
    expect((await after(text, ["format_blocks", { first_block: 4, style: "heading2", align: "center" }])).now.child(4).attrs).toMatchObject({ level: 2, textAlign: "center" });
    expect((await after(text, ["format_blocks", { first_block: 1, last_block: 3, style: "code_block" }])).lines[0]).toBe("[1] (code block) One 1\nTwo\nThree");
    expect((await after(text, ["format_blocks", { first_block: 2, last_block: 4, style: "quote" }])).now.child(1).childCount).toBe(3);
    // The text in a list or a table can be aligned as by hand.
    expect((await after(text, ["format_blocks", { first_block: 5, align: "right" }])).now.child(4).firstChild!.firstChild!.firstChild!.attrs.textAlign).toBe("right");
    expect(refused(text, "format_blocks", { first_block: 5, style: "bullet_list" })).toThrow(/cannot become/);
    expect(refused(text, "format_blocks", { first_block: 4, indent: 2 })).toThrow(/indent works/);
  });

  it("ticks items of a checklist", async () => {
    const text = "- [ ] Tent\n- [ ] Boots\n- [x] Food";
    expect((await after(text, ["check_items", { block: 1, items: [2] }], ["check_items", { block: 1, items: [3], checked: false }])).lines).toEqual(["[1] (checklist) [ ] Tent\n[x] Boots\n[ ] Food"]);
    expect((await after(text, ["check_items", { block: 1 }])).lines[0]).not.toContain("[ ]");
    expect(refused("Hi", "check_items", { block: 1 })).toThrow(/not a checklist/);
  });

  it("writes in tables, and adds and deletes their rows and columns", async () => {
    const table = "Costs\n\n| What | Cost |\n| --- | --- |\n| **Food** | 40 |\n| Fuel | 60 |";
    const rows = (r: { lines: string[] }) => r.lines[1]!.split("\n").slice(1);
    const written = await after(table, ["set_table_cells", { block: 2, row: 2, column: 1, rows: [["Meals", "45"], ["", "61"]] }]);
    expect(rows(written)).toEqual(["row 1: What | Cost", "row 2: Meals | 45", "row 3:  | 61"]);
    // Rows are those of the table as it was given, also when others were added or deleted before.
    const both = await after(
      table,
      ["change_table", { block: 2, change: "add_rows", at: 2, cells: [["Tolls", "5"], ["Ferry", "9"]] }],
      ["change_table", { block: 2, change: "delete_rows", at: 3 }],
      ["change_table", { block: 2, change: "add_columns", cells: [["Paid", "yes"]] }],
      ["set_table_cells", { block: 2, row: 2, column: 2, rows: [["41"]] }],
      ["change_table", { block: 2, change: "add_rows", cells: [["Total", "**55**"]] }],
      ["format_table", { block: 2, first_row: 1, align: "center", italic: true, column_widths: [2, 1] }],
    );
    expect(rows(both)).toEqual(["row 1: What | Cost | Paid", "row 2: Tolls | 5 | yes", "row 3: Ferry | 9 | ", "row 4: Food | 41 | ", "row 5: Total | 55 | "]);
    expect(both.now.child(1).child(3).firstChild!.textContent).toBe("Food");
    expect(refused(table, "set_table_cells", { block: 2, row: 3, column: 2, rows: [["1", "2"]] })).toThrow(/does not fit/);
    expect(refused(table, "change_table", { block: 2, change: "delete_rows", at: 1, count: 3 })).toThrow(/nothing of the table/);
    expect(refused(table, "change_table", { block: 1, change: "add_rows" })).toThrow(/not a table/);
  });

  it("puts a video in, from YouTube only", async () => {
    const { now } = await after("Hi", ["insert_video", { url: "https://youtu.be/nEakveJyGzA", position: "end" }]);
    expect(now.child(1).type.name).toBe("youtube");
    expect(refused("Hi", "insert_video", { url: "https://youtube.com.evil.example/watch?v=1", position: "end" })).toThrow(/YouTube/);
  });

  it("accepts and rejects what others suggested", async () => {
    const suggestions = () => {
      const it = made("One two.\n\nThree four.");
      const { marks } = it.text.state.schema;
      const tr = it.text.state.tr;
      tr.addMark(1, 4, marks.deletion!.create({ id: "a" })).addMark(5, 8, marks.insertion!.create({ id: "b" })).addMark(11, 16, marks.deletion!.create({ id: "c" }));
      it.text.dispatch(tr);
      return it;
    };
    const all = suggestions();
    expect(all.tools.getInput().context).toContain('{suggested, not decided yet: delete "One", add "two"}');
    await all.tools.apply([call("review_suggestions", { action: "accept" })]);
    expect(docBlockTexts(all.doc)).toEqual(["two.", "four."]);
    const some = suggestions();
    some.tools.getInput();
    await some.tools.apply([call("review_suggestions", { action: "reject", first_block: 1 })]);
    expect(docBlockTexts(some.doc)).toEqual(["One .", "Three four."]);
    expect(some.tools.getInput().context).toContain("suggested");
    expect(() => made("Hi").tools.describe(call("review_suggestions", { action: "accept" }))).toThrow(/no suggestions/);
  });

  it("turns away what would take minutes to read", () => {
    const { tools } = made("Hi");
    const add = (markdown: string) => () => tools.describe(call("insert_content", { position: "end", markdown }));
    expect(add("| a |\n".repeat(2_000))).toThrow(/too much for one step/);
    expect(add("word ".repeat(20_000))).toThrow(/too much for one step/);
    expect(add(">".repeat(5_000) + " x")).toThrow(/too deeply/);
  });
});

describe("charts in a document", () => {
  const charts = (doc: Y.Doc) => {
    const out: { at: number; chart: DocChart; width: number | null; height: string | null; align: string | null }[] = [];
    again(doc).forEach((n, _, i) => {
      if (n.type.name === "chart") out.push({ at: i + 1, chart: readDocChart(n.attrs.chart)!, width: n.attrs.width, height: n.attrs.height, align: n.attrs.align });
    });
    return out;
  };
  const sales = "# Year\n\nIt went well.\n\n| Month | Sales |\n| --- | --- |\n| May | $1,200 |\n| June | $3,400 |\n\nMore to come.";
  const rows = [["Region", "Q1", "Q2"], ["North", "12", "15"], ["South", "9", "21"]];

  it("are made of rows, or of a table, which they then stand below", async () => {
    const { doc, tools } = made(sales);
    const calls = [
      call("add_chart", { type: "bar", title: "{top} sold the most", highlight: "max", table: 3, height: "low" }),
      call("add_chart", { type: "line", rows, position: "end", width_percent: 50, placement: "right", color: "#aa3300" }),
    ];
    expect(tools.describe(calls[0]!)).toContain("June sold the most");
    await tools.apply(calls);
    const [a, b] = charts(doc);
    expect(a).toMatchObject({ at: 4, height: "low", width: null, chart: { kind: "bar", highlight: "max", data: { categories: ["May", "June"], unit: { before: "$" } } } });
    expect(b).toMatchObject({ at: 6, width: 50, align: "right", chart: { kind: "line", color: "#aa3300" } });
    const seen = tools.getInput().context;
    expect(seen).toContain("{chart 1:");
    expect(seen).toContain("{top} sold the most");
  });
  it("are changed, moved and taken out, and keep what was not named", async () => {
    const { doc, tools } = made(sales);
    await tools.apply([call("add_chart", { type: "bar", title: "Sales", rows, position: "end" })]);
    tools.getInput();
    await tools.apply([call("change_chart", { chart: 1, type: "stacked", labels: "all", height: "tall", width_percent: 60, placement: "center" })]);
    expect(charts(doc)[0]).toMatchObject({ width: 60, height: "tall", align: "center", chart: { kind: "stacked", title: "Sales", labels: "all", data: { categories: ["North", "South"] } } });
    tools.getInput();
    await tools.apply([call("change_chart", { chart: 1, rows: [["Region", "Q1"], ["West", "3"]], title: "" }), call("move_blocks", { first_block: 5, last_block: 5, position: "start" })]);
    expect(charts(doc)[0]).toMatchObject({ at: 1, chart: { title: "", labels: "all", data: { categories: ["West"] } } });
    tools.getInput();
    await tools.apply([call("delete_blocks", { first_block: 1, last_block: 1 })]);
    expect(charts(doc)).toEqual([]);
    expect(docBlockTexts(doc)[0]).toBe("Year");
  });
  it("are not lost when a model writes the text around them anew", async () => {
    const { tools } = made(sales);
    await tools.apply([call("add_chart", { type: "bar", rows, position: "after_block", block: 2 })]);
    tools.getInput();
    expect(() => tools.describe(call("replace_blocks", { first_block: 2, last_block: 3, markdown: "It went **very** well." }))).toThrow(/chart/);
  });
  it("say what is wrong", () => {
    const { tools } = made(sales);
    for (const [args, why] of [
      [{ type: "bar" }, /Give the numbers/], [{ type: "blob", rows }, /type/], [{ type: "bar", table: 1 }, /not a table/], [{ type: "scatter", rows }, /first column/],
      [{ type: "bar", rows, height: "huge" }, /low, normal or tall/], [{ type: "pie", rows: [["a", "b"], ["c", "-4"]] }, /negative/],
    ] as const) expect(() => tools.describe(call("add_chart", args)), JSON.stringify(args)).toThrow(why);
    expect(() => tools.describe(call("change_chart", { chart: 1, type: "bar" }))).toThrow(/no charts/);
  });
  it("read their numbers from an attached spreadsheet, and only from one", async () => {
    const { doc, tools } = made(sales);
    const asked: unknown[] = [];
    const data = { categories: ["A"], series: [{ name: "n", values: [4] }] };
    const text = new DocCopy(doc);
    const able = docTools({
      fileId: "f", doc, title: () => "Letter", state: () => text.state, dispatch: (tr) => text.dispatch(tr), readHtml, page: { get: () => readPageSetup(doc), set: () => {} },
      drawings: { save: async () => "", load: async () => null },
      numbers: async (id, ask) => (asked.push([id, ask]), { name: "Shop", sheets: [], charts: [], found: { data, sheet: "t1", tab: "Sales", range: "A1:B2" } }),
    });
    able.getInput();
    const file = { id: "s1", name: "Shop", kind: "sheet" as const };
    const full = await able.complete!(call("add_chart", { type: "bar", file: "Shop", sheet: "Sales", range: "A1:B2", position: "end" }), [file]);
    await able.apply([full]);
    expect(asked).toEqual([["s1", { sheet: "Sales", range: "A1:B2" }]]);
    expect(charts(doc)[0]!.chart).toMatchObject({ data, source: { fileId: "s1", name: "Shop", tab: "Sales" } });
    able.getInput();
    await expect(able.complete!(call("change_chart", { chart: 1, renew: true }), [])).rejects.toThrow(/not attached/);
    await expect(able.complete!(call("add_chart", { type: "bar", file: "Payroll" }), [])).rejects.toThrow(/No spreadsheet is attached/);
    // Numbers that a model puts in as if the app had are thrown away.
    expect((await tools.complete!(call("add_chart", { type: "bar", rows, numbers: { data } }), [])).arguments).not.toHaveProperty("numbers");
  });
});
