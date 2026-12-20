"use client";
import * as React from "react";
import type * as Y from "yjs";
import type { Editor } from "@tiptap/core";
import { setPageGaps, type PageGap } from "./pageGaps";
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
export function PageStrips({ setup, onEdit, fill = 0, pages = 1, children }: { setup: PageSetup; onEdit?: () => void; fill?: number; pages?: number; children: React.ReactNode }) {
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
        {where === "footer" && setup.numbers && <span className="docs-strip-number">Page {pages}</span>}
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
      {fill > 0 && <div className="no-print" style={{ height: fill }} aria-hidden="true" />}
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
  return { "--paper-w": `${box.width}in`, "--paper-h": `${box.height}in`, "--paper-m": `${box.margin}in`, "--page-gap": `${gapHeight(paper)}px` } as React.CSSProperties;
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
 * A heading is not left alone at the foot of a page: when a page would start just after one, it starts with the
 * heading instead, as print does. `at` and the result are in the text's own heights (`own`).
 */
function keepWithHeading(content: HTMLElement, own: (y: number) => number, start: number, at: number): number {
  const blocks = Array.from(content.children).filter((el) => !el.classList.contains("docs-gap-spacer"));
  for (const [i, child] of blocks.entries()) {
    const box = child.getBoundingClientRect();
    if (own(box.bottom) <= at + 1) continue;
    const top = own(box.top);
    const before = blocks[i - 1];
    // The break must fall on the block's first line (a line's text sits a little below the top of its line box).
    if (at - top > 14 || !before || !/^H[1-6]$/.test(before.tagName)) return at;
    const headingTop = own(before.getBoundingClientRect().top);
    // Only when the heading would still leave the page with something on it.
    return headingTop > start + 8 ? headingTop : at;
  }
  return at;
}

/** The grey band between two pages on screen, in pixels. */
const PAGE_BAND = 28;

/** Height of the space where one page ends and the next begins: bottom margin, band, top margin. */
export const gapHeight = (paper: Paper) => 2 * paperBox(paper).margin * PX_PER_INCH + PAGE_BAND;

interface Boundary {
  /** Top of the space, from the top of the sheet. */
  top: number;
  /** A gap is drawn as two page edges; a guide is a thin line, used where a gap cannot go (inside a table). */
  kind: "gap" | "guide";
  manual?: boolean;
}

/** Whether the sheet is drawn as separate pages, and how much to add below the text so the last page is full. */
export interface PageLayout {
  paged: boolean;
  fill: number;
  pages: number;
}

/**
 * Splits the sheet into pages on screen, the way they will print: where a page's text area is full, the rest moves
 * past that page's bottom margin, a band, and the next page's top margin, each page showing the header, footer and
 * its number. Page breaks put in by hand start a new page too. Only the view changes. On a screen narrower than the
 * paper the text wraps differently, so it stays one long sheet.
 */
export function PageGuides({ setup, editor, onLayout }: { setup: PageSetup; editor: Editor | null; onLayout: (layout: PageLayout) => void }) {
  const anchor = React.useRef<HTMLDivElement>(null);
  const [marks, setMarks] = React.useState<Boundary[]>([]);
  const report = React.useRef(onLayout);
  report.current = onLayout;
  const key = JSON.stringify(setup.paper);

  React.useEffect(() => {
    const found = anchor.current?.parentElement;
    if (!found || !editor) return;
    const sheet: HTMLElement = found;
    const ed: Editor = editor;
    const box = paperBox(JSON.parse(key) as Paper);
    const pageHeight = (box.height - 2 * box.margin) * PX_PER_INCH;
    let frame = 0;
    let watched: HTMLElement | null = null;
    let placed = "[]";
    let layout = "";
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const watch = new ResizeObserver(queue);
    const publish = (out: Boundary[], next: PageLayout) => {
      setMarks((old) => (JSON.stringify(old) === JSON.stringify(out) ? old : out));
      const text = JSON.stringify(next);
      if (text !== layout) {
        layout = text;
        report.current(next);
      }
    };
    const place = (gaps: PageGap[]) => {
      const text = JSON.stringify(gaps);
      if (text === placed || ed.isDestroyed) return;
      placed = text;
      setPageGaps(ed.view, gaps);
    };
    function measure() {
      frame = 0;
      if (ed.isDestroyed) return;
      const content = sheet.querySelector<HTMLElement>(".docs-content");
      if (content && content !== watched) {
        watched = content;
        watch.observe(content);
      }
      if (!content) return;
      if (sheet.clientWidth < box.width * PX_PER_INCH - 4) {
        place([]);
        publish([], { paged: false, fill: 0, pages: 1 });
        return;
      }
      const sheetBox = sheet.getBoundingClientRect();
      const sheetTop = sheetBox.top;
      // The page is drawn zoomed (Docs' zoom setting): what is measured on screen is that much larger than the
      // paper's own measurements, which stay in the sheet's own pixels.
      const z = sheet.offsetWidth ? sheetBox.width / sheet.offsetWidth || 1 : 1;
      const page = pageHeight * z;
      // The gaps already on screen push the text down; measuring works in the text's own heights, without them.
      const spacers = Array.from(content.querySelectorAll<HTMLElement>(".docs-gap-spacer"))
        .map((el) => el.getBoundingClientRect())
        .sort((x, y) => x.top - y.top);
      let pushed = 0;
      const shifts = spacers.map((r) => {
        const s = { own: r.top - pushed, top: r.top, h: r.height };
        pushed += r.height;
        return s;
      });
      const onScreen = (y: number) => y + shifts.reduce((sum, s) => (s.own <= y + 0.5 ? sum + s.h : sum), 0);
      const own = (y: number) => y - shifts.reduce((sum, s) => (s.top + s.h <= y + 0.5 ? sum + s.h : sum), 0);

      const contentBox = content.getBoundingClientRect();
      const manual = Array.from(content.querySelectorAll<HTMLElement>(":scope > .doc-page-break")).map((el) => el.getBoundingClientRect());
      const breaks: number[] = [];
      let start = own(contentBox.top);
      let lastStart = start;
      for (const stop of [...manual.map((f) => ({ top: own(f.top), next: own(f.bottom) })), { top: own(contentBox.bottom), next: 0 }]) {
        // Automatic breaks until the next break put in by hand (or the end).
        for (let guard = 0; start + page < stop.top - 1 && guard < 2000; guard++) {
          const at = keepWithHeading(content, own, start, own(snap(content, onScreen(start + page))));
          // A block taller than a page cannot be moved whole; break it where the paper ends.
          start = at > start + 8 ? at : start + page;
          breaks.push(start);
        }
        lastStart = start;
        start = stop.next;
      }

      // Each break becomes a place in the text: before a block, or at the start of a line.
      const { view } = ed;
      const gaps: PageGap[] = [];
      const guides: number[] = [];
      for (const b of breaks) {
        const y = onScreen(b);
        const hit = view.posAtCoords({ left: contentBox.left + 2, top: y + 2 });
        const $pos = hit && view.state.doc.resolve(hit.pos);
        let inTable = false;
        for (let d = $pos?.depth ?? 0; $pos && d > 0; d--) if (/^table/.test($pos.node(d).type.name)) inTable = true;
        if (!hit || !$pos || inTable) {
          guides.push(own(y));
          continue;
        }
        const atom = hit.inside >= 0 ? view.state.doc.nodeAt(hit.inside) : null;
        if (atom && atom.isAtom && !atom.isText) gaps.push({ pos: hit.inside, block: atom.isBlock });
        else if ($pos.parent.isTextblock && $pos.parentOffset === 0 && $pos.depth > 0) gaps.push({ pos: $pos.before(), block: true });
        else gaps.push({ pos: hit.pos, block: !$pos.parent.isTextblock });
      }
      place(gaps);

      // What to draw comes from the spaces as they are now; placing new ones measures again.
      const out: Boundary[] = [
        ...spacers.map((r): Boundary => ({ top: (r.top - sheetTop) / z, kind: "gap" })),
        ...manual.map((r): Boundary => ({ top: (r.top - sheetTop) / z, kind: "gap", manual: true })),
        ...guides.map((g): Boundary => ({ top: (onScreen(g) - sheetTop) / z, kind: "guide" })),
      ].sort((x, y) => x.top - y.top);
      const used = (own(contentBox.bottom) - lastStart) / z;
      publish(out, { paged: true, fill: Math.max(0, Math.round(pageHeight - used)), pages: out.length + 1 });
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
      if (!ed.isDestroyed) setPageGaps(ed.view, []);
      report.current({ paged: false, fill: 0, pages: 1 });
    };
  }, [key, editor]);

  const gap = gapHeight(setup.paper);
  const margin = paperBox(setup.paper).margin * PX_PER_INCH;
  return (
    <div ref={anchor} className="no-print" aria-hidden="true">
      {marks.map((m, i) =>
        m.kind === "guide" ? (
          <div key={i} className="docs-guide" style={{ top: m.top - 4 }}>
            <span>Page {i + 2}</span>
          </div>
        ) : (
          <div key={i} className="docs-pagegap" style={{ top: m.top, height: gap }}>
            <div className="docs-pagegap-foot" style={{ height: margin, paddingLeft: margin, paddingRight: margin }}>
              {(setup.footer || setup.numbers) && (
                <div className="docs-pagegap-strip">
                  <span>{setup.footer}</span>
                  {setup.numbers && <span className="docs-strip-number">Page {i + 1}</span>}
                </div>
              )}
            </div>
            <div className="docs-pagegap-band" style={{ height: PAGE_BAND }}>
              {m.manual && <span>Page break</span>}
            </div>
            <div className="docs-pagegap-head" style={{ height: margin, paddingLeft: margin, paddingRight: margin }}>
              {setup.header && <div className="docs-pagegap-strip">{setup.header}</div>}
            </div>
          </div>
        ),
      )}
    </div>
  );
}
