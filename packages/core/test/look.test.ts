import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_FRAGMENT, DOC_PAGE, SHEETS_CELLS, SHEETS_CHARTS, SHEETS_DV, SHEETS_PICTURES, SHEETS_TABS, SLIDES_LIST, cellKey, lookAtDoc, lookAtPages, lookAtText, referenceText, withinLook } from "../src";

const el = (name: string, children: (Y.XmlElement | string)[], attrs: Record<string, unknown> = {}) => {
  const e = new Y.XmlElement(name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string);
  e.insert(0, children.map((c) => (typeof c === "string" ? new Y.XmlText(c) : c)));
  return e;
};

describe("a file as it is looked through", () => {
  it("has the text of a document, its tables and lists, and what stands beside it", () => {
    const doc = new Y.Doc();
    doc.getXmlFragment(DOC_FRAGMENT).insert(0, [
      el("heading", ["Lease"], { level: 1 }), el("paragraph", ["Maria  Keller rents."]), el("paragraph", []),
      el("bulletList", [el("listItem", [el("paragraph", ["One"])]), el("listItem", [el("paragraph", ["Two"]), el("bulletList", [el("listItem", [el("paragraph", ["Deep"])])])])]),
      el("table", [el("tableRow", [el("tableHeader", [el("paragraph", ["Name"])]), el("tableHeader", [el("paragraph", ["Rent"])])]), el("tableRow", [el("tableCell", [el("paragraph", ["Ann"])]), el("tableCell", [el("paragraph", ["900"])])])]),
    ]);
    doc.getMap(DOC_PAGE).set("footer", "Keller & Sons");
    const blocks = lookAtDoc("doc", doc);
    expect(blocks.map((b) => `${b.as}:${b.text}`)).toEqual(["h1:Lease", "p:Maria Keller rents.", "li:One", "li:Two", "li:Deep", "row:Name | Rent", "row:Ann | 900", "note:Keller & Sons"]);
    expect(blocks[5]!.cells).toEqual(["Name", "Rent"]);
    expect(withinLook(referenceText("doc", doc).text, blocks)).toBe(true);
    expect(withinLook("Maria Keller rents.\nBob does not.", blocks)).toBe(false);
  });
  it("has the rows of every sheet and the text and notes of every slide", () => {
    const sheet = new Y.Doc();
    sheet.getArray(SHEETS_TABS).insert(0, [{ id: "a", name: "Payroll" }]);
    sheet.getMap(SHEETS_CELLS).set(cellKey("a", 0, 0), { v: "Name" });
    sheet.getMap(SHEETS_CELLS).set(cellKey("a", 4, 2), { v: "=SUM(A1:A3)" });
    const rows = lookAtDoc("sheet", sheet);
    expect(rows.map((b) => b.cells ?? b.text)).toEqual(["Payroll", ["Name"], ["", "", "=SUM(A1:A3)"]]);
    expect(withinLook(referenceText("sheet", sheet).text, rows)).toBe(true);

    const deck = new Y.Doc();
    const slide = new Y.Map<unknown>();
    deck.getArray(SLIDES_LIST).insert(0, [slide]);
    const elements = new Y.Map<unknown>();
    slide.set("elements", elements);
    elements.set("t", { id: "t", type: "text", x: 0, y: 0, w: 10, h: 10, text: "Hello\nMaria", role: "title" });
    slide.set("notes", "Say Bob");
    const slides = lookAtDoc("slides", deck);
    expect(slides.map((b) => `${b.as}:${b.text}`)).toEqual(["part:Slide 1", "h2:Hello", "h2:Maria", "note:Say Bob"]);
    expect(withinLook(referenceText("slides", deck).text, slides)).toBe(true);
  });
  it("has the cells of a sheet as they are shown, and what stands beside them", () => {
    const sheet = new Y.Doc();
    sheet.getArray(SHEETS_TABS).insert(0, [{ id: "a", name: "Staff" }]);
    const cells = sheet.getMap(SHEETS_CELLS);
    ["0301234567", "12.03.1985", "0047112", "'0047112", "5200", "=A1&A2"].forEach((v, c) => cells.set(cellKey("a", 0, c), { v, ...(c === 4 ? { s: { format: "currency", currency: "USD" } } : {}) }));
    sheet.getArray(SHEETS_CHARTS).insert(0, [{ id: "c", sheetId: "a", type: "bar", title: "Overtime of Xiulan Zhao" }]);
    sheet.getArray(SHEETS_DV).insert(0, [{ id: "v", sheetId: "a", kind: "list", values: ["Ingrid Solheim", "Bob"] }]);
    sheet.getArray(SHEETS_PICTURES).insert(0, [{ id: "p", sheetId: "a", src: "x", alt: "Maria at her desk" }]);
    const blocks = lookAtDoc("sheet", sheet);
    expect(blocks[1]!.cells).toEqual(["301234567", "1985-03-12", "47112", "0047112", "$5,200.00", "=A1&A2"]);
    expect(blocks.slice(2).map((b) => b.text)).toEqual(["Overtime of Xiulan Zhao", "Ingrid Solheim", "Bob", "Maria at her desk"]);
    expect(lookAtDoc("sheet", sheet, { typed: true })[1]!.cells!.slice(0, 5)).toEqual(["0301234567", "12.03.1985", "0047112", "'0047112", "5200"]);
    expect(lookAtDoc("sheet", sheet, { results: (tab, r, c) => (tab === "a" && !r && c === 5 ? "x y" : null) })[1]!.cells![5]).toBe("=A1&A2 → x y");
  });
  it("reads pages, tables of text and Markdown", () => {
    expect(lookAtPages([["Lease", "Name | Rent"], [], ["End"]]).map((b) => b.cells ?? b.text)).toEqual(["Page 1", "Lease", ["Name", "Rent"], "Page 3", "End"]);
    expect(lookAtText("a.csv", 'Name,Town\n"Keller, Maria",Berlin\n').map((b) => b.cells)).toEqual([["Name", "Town"], ["Keller, Maria", "Berlin"]]);
    expect(lookAtText("a.md", "## Hi\n\ntext").map((b) => [b.as, b.text])).toEqual([["h2", "Hi"], ["p", "text"]]);
  });
});
