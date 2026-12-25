import type * as Y from "yjs";
import { DOC_PAGE, cleanPaper, type Paper } from "../index";

/** What is repeated on every printed page. */
export interface PageSetup {
  header: string;
  footer: string;
  /** Number the pages, at the bottom right. */
  numbers: boolean;
  paper: Paper;
}

/** The longest a header or footer can be. */
export const PAGE_TEXT_LIMIT = 200;
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, PAGE_TEXT_LIMIT) : "");

export function readPageSetup(doc: Y.Doc): PageSetup {
  const map = doc.getMap<unknown>(DOC_PAGE);
  return {
    header: clean(map.get("header")),
    footer: clean(map.get("footer")),
    numbers: map.get("numbers") === true,
    paper: cleanPaper({ size: map.get("size"), landscape: map.get("landscape"), margin: map.get("margin") }),
  };
}

/** Marks page setup changes, so the editor's undo covers them (see DocsEditor). */
export const PAGE_ORIGIN = { pageSetup: true };

export function writePageSetup(doc: Y.Doc, patch: Partial<PageSetup>): void {
  const map = doc.getMap<unknown>(DOC_PAGE);
  doc.transact(() => {
    if (patch.header !== undefined) map.set("header", clean(patch.header));
    if (patch.footer !== undefined) map.set("footer", clean(patch.footer));
    if (patch.numbers !== undefined) map.set("numbers", patch.numbers);
    if (patch.paper) {
      const paper = cleanPaper(patch.paper);
      map.set("size", paper.size);
      map.set("landscape", paper.landscape);
      map.set("margin", paper.margin);
    }
  }, PAGE_ORIGIN);
}
