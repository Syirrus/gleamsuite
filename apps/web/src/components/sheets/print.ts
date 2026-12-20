import { paperBox, paperCss } from "@gleamsuite/core";
import { colToName } from "@gleamsuite/core/formula";
import type { SheetStore } from "./store";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Prints the used part of the active sheet as a plain table. The on-screen grid
 * is virtualized, so it is rebuilt in a hidden frame. Returns false for an empty sheet.
 */
export function printSheet(store: SheetStore): boolean {
  const used = store.usedRange();
  if (!used) return false;
  const page = store.pageSetup();
  const rows: string[] = [];
  if (page.headings) {
    let header = "<tr><th></th>";
    for (let c = used.c1; c <= used.c2; c++) if (!store.hiddenCols.has(c)) header += `<th>${colToName(c)}</th>`;
    rows.push(`${header}</tr>`);
  }
  for (let r = used.r1; r <= used.r2; r++) {
    // Rows a filter or the user hides are not printed.
    if (store.isHidden(r)) continue;
    let line = page.headings ? `<tr><th>${r + 1}</th>` : "<tr>";
    for (let c = used.c1; c <= used.c2; c++) {
      // Hidden columns are not printed either.
      if (store.hiddenCols.has(c)) continue;
      const shown = store.display(r, c);
      const s = store.getCell(r, c)?.s;
      const css = [
        `text-align:${shown.align}`,
        s?.bold && "font-weight:600",
        s?.italic && "font-style:italic",
        (s?.underline || s?.strike) &&
          `text-decoration:${[s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ")}`,
        s?.font && `font-family:${s.font.replace(/"/g, "'")}`,
        s?.size && `font-size:${s.size}pt`,
        s?.color && `color:${s.color}`,
        s?.bg && `background:${s.bg}`,
      ]
        .filter(Boolean)
        .join(";");
      line += `<td style="${esc(css)}">${esc(shown.text)}</td>`;
    }
    rows.push(`${line}</tr>`);
  }

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${esc(store.sheetName())}</title><style>
      ${paperCss(page.paper)}
      body{font:10pt Arial,Helvetica,sans-serif;margin:0;color:#000}
      table{border-collapse:collapse}
      td,th{border:1px solid #bbb;padding:2px 6px;white-space:pre;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      th{background:#f1f1f1;font-weight:400;color:#555;text-align:center}
    </style></head><body><table>${rows.join("")}</table></body></html>`,
  );
  doc.close();
  const win = frame.contentWindow!;
  win.addEventListener("afterprint", () => frame.remove());
  // Give the frame a tick to lay out and pick up fonts before the print dialog opens.
  setTimeout(() => {
    // A sheet wider than the paper is shrunk until its columns fit across one page.
    const box = paperBox(page.paper);
    const room = (box.width - 2 * box.margin) * 96;
    frame.style.width = `${Math.ceil(room)}px`;
    const wide = doc.querySelector("table")?.scrollWidth ?? 0;
    if (page.fit && wide > room) doc.body.style.setProperty("zoom", String(Math.max(0.2, room / wide)));
    frame.style.width = "0";
    win.focus();
    win.print();
  }, 50);
  return true;
}
