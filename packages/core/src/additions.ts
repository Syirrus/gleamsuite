import * as Y from "yjs";
import { DOC_FRAGMENT, docBlockTexts, extractText } from "./schema";

/*
 * What the assistant added to a file, in words, for the version saved just before it. The words come from what was
 * really added, not from the model, so the version history can be relied on.
 */

const short = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** Text at the end of a document, named by its first heading, or else by its first words. */
export function textAdded(added: Y.Doc): string {
  const blocks = added.getXmlFragment(DOC_FRAGMENT).toArray();
  const heading = docBlockTexts(added).find((t, i) => t && blocks[i] instanceof Y.XmlElement && blocks[i].nodeName === "heading");
  // Line by line, so the items of a list or the cells of a table do not run together.
  const text = extractText("doc", added);
  const name = heading ?? text.split("\n").find((line) => line.trim());
  if (!name) return "Before the assistant added to the end";
  const words = text.match(/\S+/g)?.length ?? 0;
  const shown = short(name, 70);
  // When the name is all there is, its length says nothing more.
  return `Before the assistant added “${shown}”${shown === text.trim() ? "" : ` (${words.toLocaleString("en-US")} words)`}`;
}

/** Rows below the last one of a sheet, named by what they start with. The tab is named only when there are several. */
export function rowsAdded(rows: string[][], tab: string | null): string {
  const names = rows.map((r) => short(r.find((v) => v.trim()) ?? "", 24)).filter(Boolean);
  const list = names.slice(0, 3).join(", ") + (names.length > 3 ? ", …" : "");
  return `Before the assistant added ${rows.length} row${rows.length === 1 ? "" : "s"}${tab ? ` to ${short(tab, 30)}` : ""}${list ? `: ${list}` : ""}`;
}

export const slideAdded = (title: string): string => (title.trim() ? `Before the assistant added the slide “${short(title, 70)}”` : "Before the assistant added a slide");
