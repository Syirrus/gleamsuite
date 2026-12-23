"use client";
import * as Y from "yjs";
import type { JSONContent } from "@tiptap/core";
import {
  DOC_FRAGMENT, SHEETS_CELLS, SHEETS_CF, SHEETS_CHARTS, SHEETS_COLS, SHEETS_DV, SHEETS_PICTURES, SHEETS_SETTINGS, SHEETS_TABS, cellKey, cleanPaper, parseCellKey,
  type CellData, type ChartDef, type ConditionalFormat, type DataValidation, type SheetPicture, type SheetTab,
} from "@gleamsuite/core";
import { parseLiteral } from "@gleamsuite/core/formula";
import { api } from "./api";

/** A saved document as the JSON the Word exporter reads, without opening an editor. */
function fragmentToJson(node: Y.XmlFragment | Y.XmlElement): JSONContent[] {
  const out: JSONContent[] = [];
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) {
      for (const part of child.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
        if (typeof part.insert !== "string" || !part.insert) continue;
        const marks = Object.entries(part.attributes ?? {}).map(([type, attrs]) => ({ type: type.replace(/--.*$/, ""), attrs: (attrs && typeof attrs === "object" ? attrs : {}) as Record<string, unknown> }));
        out.push({ type: "text", text: part.insert, ...(marks.length ? { marks } : {}) });
      }
    } else if (child instanceof Y.XmlElement) {
      const content = fragmentToJson(child);
      out.push({ type: child.nodeName, attrs: child.getAttributes() as Record<string, unknown>, ...(content.length ? { content } : {}) });
    }
  }
  return out;
}

async function convert(file: { id: string; name: string; kind: string }): Promise<{ blob: Blob; ext: "docx" | "xlsx" | "pptx" }> {
  const res = await fetch(`/api/files/${file.id}/state`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`state ${res.status}`);
  const doc = new Y.Doc();
  const state = new Uint8Array(await res.arrayBuffer());
  if (state.length) Y.applyUpdate(doc, state);
  try {
    if (file.kind === "doc") {
      const [{ exportDocx }, { readPageSetup }] = await Promise.all([import("@/components/docs/exportDocx"), import("@/components/docs/pageSetup")]);
      return { blob: await exportDocx({ type: "doc", content: fragmentToJson(doc.getXmlFragment(DOC_FRAGMENT)) }, file.name, readPageSetup(doc)), ext: "docx" };
    }
    if (file.kind === "sheet") {
      const [{ buildXlsxFrom }, { formatValue }] = await Promise.all([import("@/components/sheets/io"), import("@/components/sheets/format")]);
      const cells = doc.getMap<CellData>(SHEETS_CELLS);
      const settings = doc.getMap<string>(SHEETS_SETTINGS);
      const defaults = { currency: settings.get("currency"), dateFormat: settings.get("dateFormat") };
      const raw = new Map<string, string>();
      cells.forEach((data, key) => {
        const at = parseCellKey(key);
        if (at && data?.v) raw.set(`${at.sheetId}!${at.row},${at.col}`, data.v);
      });
      const made = await buildXlsxFrom({
        cells,
        sheets: doc.getArray<SheetTab>(SHEETS_TABS).toArray(),
        cols: doc.getMap<number>(SHEETS_COLS),
        // Formulas are written without a stored result; Excel and others work them out when the file is opened.
        getValue: (row, col, sheetId) => {
          const v = raw.get(`${sheetId}!${row},${col}`);
          if (v === undefined || v.startsWith("=")) return undefined;
          // Read the way the editor reads it, so dates, percentages and amounts stay numbers.
          return parseLiteral(v) ?? undefined;
        },
        name: file.name,
        dv: doc.getArray<DataValidation>(SHEETS_DV),
        pictures: doc.getArray<SheetPicture>(SHEETS_PICTURES).toArray(),
        charts: doc.getArray<ChartDef>(SHEETS_CHARTS).toArray(),
        rules: doc.getArray<ConditionalFormat>(SHEETS_CF).toArray(),
        page: {
          paper: cleanPaper({ size: settings.get("paper"), landscape: settings.get("landscape") === "true", margin: settings.get("margin") }),
          fit: settings.get("printFit") !== "false",
        },
        textAt: (row, col, sheetId) => {
          const v = raw.get(`${sheetId}!${row},${col}`);
          return v === undefined || v.startsWith("=") ? "" : formatValue(parseLiteral(v), cells.get(cellKey(sheetId, row, col))?.s, v, defaults).text;
        },
        defaults,
      });
      return { blob: made.blob, ext: "xlsx" };
    }
    const [{ buildPptx }, { readSlides, readMaster }] = await Promise.all([import("@/components/slides/exportPptx"), import("@/components/slides/model")]);
    return { blob: (await buildPptx(readSlides(doc), readMaster(doc), file.name)).blob, ext: "pptx" };
  } finally {
    doc.destroy();
  }
}

/**
 * Prepares a zip of a whole Drive or folder that includes the online files: each document, spreadsheet and
 * presentation is exported here in the browser and handed to the server, which then builds the zip.
 * Returns the address to download it from, and how many online files could not be exported.
 */
export async function prepareDriveZip(folderId: string | null, onProgress: (done: number, total: number) => void): Promise<{ url: string; failed: number }> {
  const query = folderId ? `folder=${encodeURIComponent(folderId)}` : "";
  const { online } = await api<{ online: { id: string; name: string; kind: string }[] }>(`/drive/zip/list${query ? `?${query}` : ""}`);
  if (!online.length) return { url: `/api/drive/zip${query ? `?${query}` : ""}`, failed: 0 };
  const exportId = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  let failed = 0;
  let done = 0;
  onProgress(0, online.length);
  for (const file of online) {
    try {
      const { blob, ext } = await convert(file);
      const res = await fetch(`/api/drive/zip/staged/${exportId}/${file.id}?ext=${ext}`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: blob,
      });
      if (!res.ok) throw new Error(`upload ${res.status}`);
    } catch (err) {
      console.warn("Could not export", file.name, err);
      failed++;
    }
    onProgress(++done, online.length);
  }
  return { url: `/api/drive/zip?${query ? `${query}&` : ""}staged=${exportId}`, failed };
}
