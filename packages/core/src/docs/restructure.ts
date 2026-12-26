import { TableMap, addColumn, addRow, removeColumn, removeRow } from "@tiptap/pm/tables";
import { Fragment, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";

/*
 * Changes to how a document is put together that a person makes with a click: paragraphs into a list and back, rows and
 * columns in a table, suggestions accepted. The assistant's tools are built on these.
 */

export type BlockStyle = "normal" | 1 | 2 | 3 | 4 | "bulletList" | "orderedList" | "taskList" | "blockquote" | "codeBlock";

const LISTS = ["bulletList", "orderedList", "taskList"];
const isList = (node: PMNode) => LISTS.includes(node.type.name);
const itemOf = (schema: Schema, list: string) => schema.nodes[list === "taskList" ? "taskItem" : "listItem"]!;

/** The paragraphs a block comes down to: the items of a list, the lines of code. Anything else stays what it is. */
function paragraphsOf(node: PMNode): PMNode[] {
  const { paragraph } = node.type.schema.nodes as { paragraph: PMNode["type"] };
  if (node.type.name === "heading") return [paragraph.create({ textAlign: node.attrs.textAlign, lineHeight: node.attrs.lineHeight }, node.content)];
  if (node.type.name === "codeBlock") return node.textContent.split("\n").map((line) => paragraph.create(null, line ? node.type.schema.text(line) : null));
  if (!isList(node) && !["listItem", "taskItem", "blockquote"].includes(node.type.name)) return [node];
  const out: PMNode[] = [];
  node.forEach((child) => void out.push(...paragraphsOf(child)));
  return out;
}

/** A list as one of another kind, the lists inside it too. */
function listAs(node: PMNode, kind: string): PMNode {
  const { schema } = node.type;
  const items: PMNode[] = [];
  node.forEach((item) => {
    const parts: PMNode[] = [];
    item.forEach((child) => void parts.push(isList(child) ? listAs(child, kind) : child));
    items.push(itemOf(schema, kind).create(null, parts));
  });
  return schema.nodes[kind]!.create(null, items);
}

/** What of these blocks cannot become a list, a quote or code, because it is not text. */
export const notText = (node: PMNode): boolean => paragraphsOf(node).some((p) => p.type.name !== "paragraph");

/** Blocks in another style, with their words and the look of those as they were. */
export function restyled(nodes: PMNode[], style: BlockStyle): PMNode[] {
  const { schema } = nodes[0]!.type;
  if (style === "blockquote") return [schema.nodes.blockquote!.create(null, nodes.flatMap((n) => (n.type.name === "blockquote" ? [...n.children] : [n])))];
  if (style === "codeBlock") {
    const text = nodes.flatMap(paragraphsOf).map((p) => p.textBetween(0, p.content.size, "\n", "\n")).join("\n");
    return [schema.nodes.codeBlock!.create(null, text ? schema.text(text) : null)];
  }
  if (typeof style === "string" && LISTS.includes(style)) {
    const items = nodes.flatMap((n) =>
      isList(n) ? [...listAs(n, style).children] : paragraphsOf(n).map((p) => itemOf(schema, style).create(null, p.type.create({ ...p.attrs, indent: 0 }, p.content))),
    );
    return [schema.nodes[style]!.create(null, items)];
  }
  const { paragraph, heading } = schema.nodes;
  return nodes.flatMap(paragraphsOf).map((p) => (style === "normal" ? paragraph!.create(p.attrs, p.content) : heading!.create({ ...p.attrs, level: style }, p.content)));
}

/* ----------------------------- Tables ----------------------------- */

/** Where a cell that was at a place is after the changes made since; null when it was taken out. */
export function cellNow(tr: Transaction, inCell: number): number | null {
  let at = inCell;
  // A change to a cell's colour or its text replaces up to the edge of this place, but never on both sides of it.
  for (const map of tr.mapping.maps) {
    const before = map.mapResult(at, -1);
    if (before.deleted && map.mapResult(at, 1).deleted) return null;
    at = before.pos;
  }
  return at;
}

export interface TableNow {
  node: PMNode;
  map: TableMap;
  start: number;
}
export function tableAt(tr: Transaction, pos: number): TableNow | null {
  const node = tr.doc.nodeAt(pos);
  return node?.type.name === "table" ? { node, map: TableMap.get(node), start: pos + 1 } : null;
}
const rectOf = (t: TableNow) => ({ left: 0, top: 0, right: t.map.width, bottom: t.map.height, map: t.map, table: t.node, tableStart: t.start });

/** Adds an empty row or column in front of one, or at the end; or takes one out. */
export function addLine(tr: Transaction, table: TableNow, axis: "row" | "column", at: number): void {
  // The library counts places from the start of a transaction, so each change gets one of its own.
  const own = EditorState.create({ doc: tr.doc }).tr;
  if (axis === "row") addRow(own, rectOf(table), at);
  else addColumn(own, rectOf(table), at);
  for (const step of own.steps) tr.step(step);
}
export function removeLine(tr: Transaction, table: TableNow, axis: "row" | "column", at: number): void {
  if (axis === "row") removeRow(tr, rectOf(table), at);
  else removeColumn(tr, rectOf(table), at);
}

const OWN_MARKS = ["comment", "insertion", "deletion", "link"];
/** Writes new content into the cell at a position, with the look the text in it had. */
export function writeCell(tr: Transaction, pos: number, content: Fragment): void {
  const cell = tr.doc.nodeAt(pos);
  if (!cell) return;
  let marks: readonly Mark[] = [];
  cell.descendants((n) => void (n.isText && !marks.length && (marks = n.marks.filter((m) => !OWN_MARKS.includes(m.type.name)))));
  const { paragraph } = tr.doc.type.schema.nodes;
  const first = cell.firstChild?.type === paragraph ? cell.firstChild : null;
  const parts = content.childCount ? [...content.content] : [paragraph!.create(first?.attrs)];
  if (first && parts[0]!.type === paragraph) parts[0] = parts[0]!.type.create(first.attrs, parts[0]!.content);
  const from = pos + 1;
  tr.replaceWith(from, pos + cell.nodeSize - 1, Fragment.from(parts));
  const end = from + Fragment.from(parts).size;
  tr.doc.nodesBetween(from, end, (n, at) => {
    if (n.isText) for (const mark of marks) if (!n.marks.some((m) => m.type === mark.type)) tr.addMark(at, at + n.nodeSize, mark);
  });
}

/* ----------------------------- Suggestions ----------------------------- */

export const isSuggestion = (m: Mark) => m.type.name === "insertion" || m.type.name === "deletion";

/**
 * Accepts or rejects the suggestions in a stretch of text, or only the one with `id`. Accepting an insertion keeps the
 * text; accepting a deletion removes it. Rejecting is the inverse. Returns whether there were any.
 */
export function settleSuggestions(tr: Transaction, accept: boolean, { from = 0, to = tr.doc.content.size, id }: { from?: number; to?: number; id?: string } = {}): boolean {
  const ranges: { from: number; to: number; mark: Mark }[] = [];
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    for (const mark of node.marks) if (isSuggestion(mark) && (id === undefined || mark.attrs.id === id)) ranges.push({ from: Math.max(from, pos), to: Math.min(to, pos + node.nodeSize), mark });
    return false;
  });
  for (const r of ranges.reverse()) {
    if ((r.mark.type.name === "insertion") === accept) tr.removeMark(r.from, r.to, r.mark);
    else tr.delete(r.from, r.to);
  }
  return ranges.length > 0;
}
