"use client";
import * as React from "react";
import type * as Y from "yjs";
import { DEFAULT_PAPER, DOC_PAGE, PAPER_MARGINS, PAPER_SIZES, cleanPaper, paperBox, paperCss, type Paper } from "@gleamsuite/core";
import { Button, Dialog, Field, Input, Select } from "@gleamsuite/ui";

/** What is repeated on every printed page. */
export interface PageSetup {
  header: string;
  footer: string;
  /** Number the pages, at the bottom right. */
  numbers: boolean;
  paper: Paper;
}

const MAX = 200;
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX) : "");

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

export function usePageSetup(doc: Y.Doc | undefined): PageSetup {
  const [setup, setSetup] = React.useState<PageSetup>({ header: "", footer: "", numbers: false, paper: DEFAULT_PAPER });
  React.useEffect(() => {
    if (!doc) return;
    const map = doc.getMap<unknown>(DOC_PAGE);
    const read = () => setSetup(readPageSetup(doc));
    read();
    map.observe(read);
    return () => map.unobserve(read);
  }, [doc]);
  return setup;
}

/** Browsers built on Chromium 131 or later can print text in the page margins; the others cannot yet. */
function printsInMargins(): boolean {
  if (typeof navigator === "undefined") return false;
  const version = /Chrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent);
  return !!version && Number(version[1]) >= 131;
}

const cssText = (text: string) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * The header above the text and the footer under it. On screen they show once, as on a single long page.
 * In print they repeat on every page where the browser can do that; elsewhere they print once, at the start and the end.
 */
export function PageStrips({ setup, onEdit, children }: { setup: PageSetup; onEdit?: () => void; children: React.ReactNode }) {
  const margins = React.useMemo(printsInMargins, []);
  const strip = (text: string, where: "header" | "footer") =>
    text || (where === "footer" && setup.numbers) ? (
      <div
        className={`docs-strip docs-strip-${where}`}
        data-print-once={margins ? undefined : true}
        title={onEdit ? "Change the header, footer and page numbers" : undefined}
        onMouseDown={(e) => {
          if (!onEdit) return;
          e.preventDefault();
          e.stopPropagation();
          onEdit();
        }}
      >
        <span>{text}</span>
        {where === "footer" && setup.numbers && <span className="docs-strip-number">Page 1</span>}
      </div>
    ) : null;
  const font = "font: 9pt system-ui, sans-serif; color: #555;";
  const rules = [
    setup.header && `@top-center { content: ${cssText(setup.header)}; ${font} }`,
    setup.footer && `@bottom-left { content: ${cssText(setup.footer)}; ${font} }`,
    setup.numbers && `@bottom-right { content: "Page " counter(page); ${font} }`,
  ].filter(Boolean);
  return (
    <>
      <style>{`@media print { ${paperCss(setup.paper)} }`}</style>
      {margins && rules.length > 0 && <style>{`@media print { @page { ${rules.join(" ")} } }`}</style>}
      {strip(setup.header, "header")}
      {children}
      {strip(setup.footer, "footer")}
    </>
  );
}

export function PageSetupDialog({ doc, onClose }: { doc: Y.Doc; onClose: () => void }) {
  const [opened] = React.useState(() => readPageSetup(doc));
  const [draft, setDraft] = React.useState(opened);
  const save = () => {
    // Only what was changed here is saved, so what someone else changed meanwhile is kept.
    const patch: Partial<PageSetup> = {};
    if (draft.header !== opened.header) patch.header = draft.header;
    if (draft.footer !== opened.footer) patch.footer = draft.footer;
    if (draft.numbers !== opened.numbers) patch.numbers = draft.numbers;
    if (JSON.stringify(draft.paper) !== JSON.stringify(opened.paper)) patch.paper = draft.paper;
    if (Object.keys(patch).length) writePageSetup(doc, patch);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Page setup"
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <PaperFields paper={draft.paper} onChange={(paper) => setDraft({ ...draft, paper })} />
        <Field label="Header" hint="Printed at the top of every page">
          <Input value={draft.header} maxLength={MAX} onChange={(e) => setDraft({ ...draft, header: e.target.value })} />
        </Field>
        <Field label="Footer" hint="Printed at the bottom of every page">
          <Input value={draft.footer} maxLength={MAX} onChange={(e) => setDraft({ ...draft, footer: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft.numbers} onChange={(e) => setDraft({ ...draft, numbers: e.target.checked })} />
          Number the pages
        </label>
        <p className="text-xs text-muted">
          Paper, header and footer apply in print, PDF and Word files. Page numbers and repeating on every page need Chrome or Edge when printing; Word files
          always have them.
        </p>
      </form>
    </Dialog>
  );
}

/** The paper choices, shared with the Sheets page setup. */
export function PaperFields({ paper, onChange }: { paper: Paper; onChange: (paper: Paper) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Paper">
        <Select className="w-full" value={paper.size} onChange={(e) => onChange({ ...paper, size: e.target.value as Paper["size"] })}>
          {PAPER_SIZES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Direction">
        <Select className="w-full" value={paper.landscape ? "landscape" : "portrait"} onChange={(e) => onChange({ ...paper, landscape: e.target.value === "landscape" })}>
          <option value="portrait">Portrait</option>
          <option value="landscape">Landscape</option>
        </Select>
      </Field>
      <Field label="Margins">
        <Select className="w-full" value={paper.margin} onChange={(e) => onChange({ ...paper, margin: e.target.value as Paper["margin"] })}>
          {PAPER_MARGINS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

/** The paper's measurements as CSS variables for the on-screen page. */
export function paperVars(paper: Paper): React.CSSProperties {
  const box = paperBox(paper);
  return { "--paper-w": `${box.width}in`, "--paper-h": `${box.height}in`, "--paper-m": `${box.margin}in` } as React.CSSProperties;
}

const PX_PER_INCH = 96;

/** Where a break at `y` (viewport pixels) really falls: at the top of the line, picture or table row it would cut through. */
function snap(el: Element, y: number, depth = 0): number {
  for (const child of Array.from(el.children)) {
    const box = child.getBoundingClientRect();
    if (box.height === 0 || box.bottom <= y) continue;
    if (box.top >= y) break;
    // This child is cut by the break.
    if (child.tagName === "IMG" || child.tagName === "TR" || child.tagName === "VIDEO") return box.top;
    if (depth < 6 && child.children.length && !/^(P|H[1-6]|LI)$/.test(child.tagName)) return snap(child, y, depth + 1);
    if (child.tagName === "LI" && child.children.length && depth < 6) return snap(child, y, depth + 1);
    const range = document.createRange();
    range.selectNodeContents(child);
    let top = y;
    for (const line of Array.from(range.getClientRects())) {
      if (line.top < y && line.bottom > y) top = Math.min(top, line.top);
    }
    return top;
  }
  return y;
}

/**
 * Thin lines across the page where the printed pages will end. The document stays one long sheet; these are a
 * guide, placed by the paper's height and by the page breaks put in by hand. Hidden on screens narrower than the paper.
 */
export function PageGuides({ paper }: { paper: Paper }) {
  const anchor = React.useRef<HTMLDivElement>(null);
  const [guides, setGuides] = React.useState<{ y: number; page: number }[]>([]);
  const key = JSON.stringify(paper);

  React.useEffect(() => {
    const found = anchor.current?.parentElement;
    if (!found) return;
    const sheet: HTMLElement = found;
    const box = paperBox(JSON.parse(key) as Paper);
    const pageHeight = (box.height - 2 * box.margin) * PX_PER_INCH;
    let frame = 0;
    let watched: HTMLElement | null = null;
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const watch = new ResizeObserver(queue);
    function measure() {
      frame = 0;
      const out: { y: number; page: number }[] = [];
      // The editor puts its content in a little after the sheet itself appears.
      const content = sheet.querySelector<HTMLElement>(".docs-content");
      if (content && content !== watched) {
        watched = content;
        watch.observe(content);
      }
      if (!content) return;
      // On a narrow screen the text wraps differently from paper, so the lines would mislead.
      if (sheet.clientWidth >= box.width * PX_PER_INCH - 4) {
        const sheetTop = sheet.getBoundingClientRect().top;
        const contentBox = content.getBoundingClientRect();
        const forced = Array.from(content.querySelectorAll<HTMLElement>(":scope > .doc-page-break")).map((el) => el.getBoundingClientRect());
        let start = contentBox.top;
        let page = 1;
        for (const stop of [...forced.map((f) => ({ top: f.top, next: f.bottom })), { top: contentBox.bottom, next: 0 }]) {
          // Automatic breaks until the next break put in by hand (or the end).
          for (let guard = 0; start + pageHeight < stop.top - 1 && guard < 2000; guard++) {
            const at = snap(content, start + pageHeight);
            // A block taller than a page cannot be moved whole; break it where the paper ends.
            start = at > start + 8 ? at : start + pageHeight;
            page += 1;
            out.push({ y: start - sheetTop, page });
          }
          start = stop.next;
          page += 1;
        }
      }
      setGuides((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
    }
    watch.observe(sheet);
    // Text can move between lines without the height changing.
    const changes = new MutationObserver(queue);
    changes.observe(sheet, { childList: true, subtree: true, characterData: true });
    queue();
    return () => {
      watch.disconnect();
      changes.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [key]);

  return (
    <div ref={anchor} className="no-print" aria-hidden="true">
      {guides.map((g) => (
        <div key={g.page} className="docs-guide" style={{ top: g.y - 4 }}>
          <span>Page {g.page}</span>
        </div>
      ))}
    </div>
  );
}
