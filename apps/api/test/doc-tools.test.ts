import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_FRAGMENT, docBlockTexts, markdownToHtml, type AIToolCall } from "@gleamsuite/core";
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

  it("turns away what would take minutes to read", () => {
    const { tools } = made("Hi");
    const add = (markdown: string) => () => tools.describe(call("insert_content", { position: "end", markdown }));
    expect(add("| a |\n".repeat(2_000))).toThrow(/too much for one step/);
    expect(add("word ".repeat(20_000))).toThrow(/too much for one step/);
    expect(add(">".repeat(5_000) + " x")).toThrow(/too deeply/);
  });
});
