"use client";
import * as React from "react";
import type * as Y from "yjs";
import type { Editor } from "@tiptap/core";
import type { EditorView } from "@tiptap/pm/view";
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

/** One of the text's own blocks and where it is, read once per measurement: a long document has many of both blocks and pages. */
interface Block {
  el: Element;
  top: number;
  bottom: number;
}

const blocksOf = (content: HTMLElement): Block[] =>
  Array.from(content.children)
    .filter((el) => !el.classList.contains("docs-gap-spacer"))
    .map((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return { el, top, bottom };
    });

/** The first block that reaches past `y`. */
const blockPast = (blocks: Block[], y: number) => blocks.find((b) => b.bottom > y && b.bottom > b.top);

/** Where a break at `y` (viewport pixels) really falls: at the top of the line, picture or table row it would cut through. */
function snap(els: Element[], y: number, depth = 0): number {
  for (const child of els) {
    const box = child.getBoundingClientRect();
    if (box.height === 0 || box.bottom <= y) continue;
    if (box.top >= y) break;
    // This child is cut by the break.
    if (child.tagName === "IMG" || child.tagName === "TR" || child.tagName === "VIDEO") return box.top;
    if (depth < 6 && child.children.length && !/^(P|H[1-6]|LI|PRE)$/.test(child.tagName)) return snap(Array.from(child.children), y, depth + 1);
    if (child.tagName === "LI" && child.children.length && depth < 6) return snap(Array.from(child.children), y, depth + 1);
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
 * heading instead, as print does. `z` is how much larger than its own pixels the page is drawn.
 */
function keepWithHeading(blocks: Block[], start: number, at: number, z: number): number {
  const i = blocks.findIndex((b) => b.bottom > at + 1);
  const block = blocks[i];
  const before = blocks[i - 1];
  if (!block || !before || !/^H[1-6]$/.test(before.el.tagName)) return at;
  // The break must fall on the block's first line. A line's text sits a little below the top of its line box, and a
  // code block's below its padding as well.
  if (at - block.top > (14 + (parseFloat(getComputedStyle(block.el).paddingTop) || 0)) * z) return at;
  // Only when the heading would still leave the page with something on it.
  return before.top > start + 8 ? before.top : at;
}

/** Where a page starts: a gap in the text, or, where none can go (in a table, across a tall picture), a line over it. */
type Place = { gap: PageGap; top: number } | { over: Element; dy: number };

/**
 * The place in the text for a break at `y` (viewport pixels). It is worked out from the document's own blocks and
 * lines. Asking the browser what is at a point only works for what is on screen, and answers differently as the page
 * scrolls. The page gaps must be out of the way (see `measure`).
 */
function placeAt(view: EditorView, blocks: Block[], y: number): Place | null {
  const top = blockPast(blocks, y)?.el;
  if (!top) return null;
  const { doc } = view.state;
  let pos = view.posAtDOM(view.dom, Array.from(view.dom.childNodes).indexOf(top), 1);
  let node = doc.nodeAt(pos);
  let el: Element = top;
  // Before a block that is the first thing in a list or quote is before that list or quote.
  const before = (): Place => {
    let $at = doc.resolve(pos);
    while ($at.depth > 0 && $at.index() === 0) $at = doc.resolve($at.before());
    const dom = view.nodeDOM($at.pos);
    return { gap: { pos: $at.pos, block: true }, top: (dom instanceof Element ? dom : el).getBoundingClientRect().top };
  };
  // Below a block's last line, in the space under it, the page starts with whatever comes next.
  const after = (size: number): Place | null => {
    let $at = doc.resolve(pos + size);
    while ($at.depth > 0 && $at.index() === $at.parent.childCount) $at = doc.resolve($at.after());
    const dom = $at.nodeAfter && view.nodeDOM($at.pos);
    return dom instanceof Element ? { gap: { pos: $at.pos, block: true }, top: dom.getBoundingClientRect().top } : null;
  };
  while (node) {
    const box = el.getBoundingClientRect();
    if (box.top >= y - 1) return before();
    if (node.isTextblock) {
      // The first character on the line at the break: lines only go down, so it is found by halving.
      const start = pos + 1;
      let low = 0;
      let high = node.content.size;
      while (low < high) {
        const mid = (low + high) >> 1;
        const line = view.coordsAtPos(start + mid, 1);
        if ((line.top + line.bottom) / 2 > y) high = mid;
        else low = mid + 1;
      }
      if (low === 0) return before();
      return low < node.content.size ? { gap: { pos: start + low, block: false }, top: y } : after(node.nodeSize);
    }
    if (node.isAtom || /^table/.test(node.type.name)) break;
    // Into the list, list item or quote: its first child that reaches past the break.
    let next: { pos: number; node: typeof node; el: Element } | null = null;
    const inside = pos + 1;
    node.forEach((child, offset) => {
      if (next) return;
      const dom = view.nodeDOM(inside + offset);
      if (dom instanceof Element && dom.getBoundingClientRect().bottom > y) next = { pos: inside + offset, node: child, el: dom };
    });
    if (!next) return after(node.nodeSize);
    ({ pos, node, el } = next as { pos: number; node: typeof node; el: Element });
  }
  return { over: el, dy: y - el.getBoundingClientRect().top };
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
    let placedIn: unknown = null;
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
      // An edit moves the gaps along with the text, so the same places in a changed document are put there again.
      if ((text === placed && ed.state.doc === placedIn) || ed.isDestroyed) return;
      placed = text;
      placedIn = ed.state.doc;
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
      // The page is drawn zoomed (Docs' zoom setting): what is measured on screen is that much larger than the
      // paper's own measurements, which stay in the sheet's own pixels.
      const z = sheet.offsetWidth ? sheetBox.width / sheet.offsetWidth || 1 : 1;
      const page = pageHeight * z;
      const { view } = ed;

      // Pages are worked out with the gaps already on screen out of the way, so the result depends on the text alone.
      // Worked out around them, a gap could move the very break it was put in for, and the page would flicker between
      // the two for good. Nothing of this is painted; the sheet keeps its height so the scroll position stays.
      const scroller = sheet.closest<HTMLElement>(".docs-scroll");
      const scrolled = scroller?.scrollTop ?? 0;
      const minHeight = sheet.style.minHeight;
      sheet.style.minHeight = `${sheet.offsetHeight}px`;
      sheet.classList.add("docs-measuring");
      const gaps: PageGap[] = [];
      const guides: { over: Element; dy: number }[] = [];
      let used: number;
      try {
        const contentBox = content.getBoundingClientRect();
        const blocks = blocksOf(content);
        const stops = Array.from(content.querySelectorAll<HTMLElement>(":scope > .doc-page-break")).map((el) => el.getBoundingClientRect());
        let start = contentBox.top;
        let lastStart = start;
        for (const stop of [...stops.map((f) => ({ top: f.top, next: f.bottom })), { top: contentBox.bottom, next: 0 }]) {
          // Automatic breaks until the next break put in by hand (or the end).
          for (let guard = 0; start + page < stop.top - 1 && guard < 2000; guard++) {
            const cut = blockPast(blocks, start + page);
            const at = keepWithHeading(blocks, start, cut ? snap([cut.el], start + page) : start + page, z);
            // A block taller than a page cannot be moved whole; break it where the paper ends.
            const y = at > start + 8 ? at : start + page;
            const place = placeAt(view, blocks, y);
            if (place && "gap" in place && place.top > start + 8 && place.gap.pos !== gaps.at(-1)?.pos) {
              gaps.push(place.gap);
              start = place.top;
            } else {
              if (place && "over" in place) guides.push(place);
              start = y;
            }
          }
          lastStart = start;
          start = stop.next;
        }
        used = (contentBox.bottom - lastStart) / z;
      } finally {
        sheet.classList.remove("docs-measuring");
        sheet.style.minHeight = minHeight;
      }
      place(gaps);
      if (scroller && scroller.scrollTop !== scrolled) scroller.scrollTop = scrolled;

      // What to draw comes from the gaps now in place.
      const sheetTop = sheet.getBoundingClientRect().top;
      const topOf = (el: Element) => (el.getBoundingClientRect().top - sheetTop) / z;
      const out: Boundary[] = [
        ...Array.from(content.querySelectorAll(".docs-gap-spacer"), (el): Boundary => ({ top: topOf(el), kind: "gap" })),
        ...Array.from(content.querySelectorAll(":scope > .doc-page-break"), (el): Boundary => ({ top: topOf(el), kind: "gap", manual: true })),
        ...guides.map((g): Boundary => ({ top: topOf(g.over) + g.dy / z, kind: "guide" })),
      ].sort((x, y) => x.top - y.top);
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
