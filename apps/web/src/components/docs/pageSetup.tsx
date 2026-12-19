"use client";
import * as React from "react";
import type * as Y from "yjs";
import { DOC_PAGE } from "@gleamsuite/core";
import { Button, Dialog, Field, Input } from "@gleamsuite/ui";

/** What is repeated on every printed page. */
export interface PageSetup {
  header: string;
  footer: string;
  /** Number the pages, at the bottom right. */
  numbers: boolean;
}

const MAX = 200;
const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX) : "");

export function readPageSetup(doc: Y.Doc): PageSetup {
  const map = doc.getMap<unknown>(DOC_PAGE);
  return { header: clean(map.get("header")), footer: clean(map.get("footer")), numbers: map.get("numbers") === true };
}

/** Marks page setup changes, so the editor's undo covers them (see DocsEditor). */
export const PAGE_ORIGIN = { pageSetup: true };

export function writePageSetup(doc: Y.Doc, patch: Partial<PageSetup>): void {
  const map = doc.getMap<unknown>(DOC_PAGE);
  doc.transact(() => {
    if (patch.header !== undefined) map.set("header", clean(patch.header));
    if (patch.footer !== undefined) map.set("footer", clean(patch.footer));
    if (patch.numbers !== undefined) map.set("numbers", patch.numbers);
  }, PAGE_ORIGIN);
}

export function usePageSetup(doc: Y.Doc | undefined): PageSetup {
  const [setup, setSetup] = React.useState<PageSetup>({ header: "", footer: "", numbers: false });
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
    if (Object.keys(patch).length) writePageSetup(doc, patch);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Header, footer and page numbers"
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
          These appear in print, PDF and Word files. Page numbers and repeating on every page need Chrome or Edge when printing; Word files
          always have them.
        </p>
      </form>
    </Dialog>
  );
}
