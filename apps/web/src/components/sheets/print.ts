import { BORDER_SIDES, BORDER_WIDTH, OPPOSITE, heavier, paperBox, paperCss, type BorderLine, type BorderSide } from "@gleamsuite/core";
import { colToName } from "@gleamsuite/core/formula";
import { DEFAULT_COL_W, type SheetStore } from "@gleamsuite/core/sheets";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const lineCss = ({ style, color = "#000" }: BorderLine) =>
  `${BORDER_WIDTH[style]}px ${style === "dashed" || style === "dotted" || style === "double" ? style : "solid"} ${color}`;

/**
 * Prints the used part of the active sheet as a plain table. The on-screen grid
 * is virtualized, so it is rebuilt in a hidden frame. Returns false for an empty sheet.
 */
export function printSheet(store: SheetStore): boolean {
  const used = store.printRange();
  if (!used) return false;
  const page = store.pageSetup();
  const rows: string[] = [];
  const heights = store.setHeights();
  // Rows a filter or the user hides are not printed, nor are hidden columns.
  const shownRows: number[] = [];
  for (let r = used.r1; r <= used.r2; r++) if (!store.isHidden(r)) shownRows.push(r);
  const shownCols: number[] = [];
  for (let c = used.c1; c <= used.c2; c++) if (!store.hiddenCols.has(c)) shownCols.push(c);
  const merges = store.mergesOf();
  const borderOf = (i: number, j: number) => (i < 0 || j < 0 || i >= shownRows.length || j >= shownCols.length ? undefined : merges.borderAt(shownRows[i]!, shownCols[j]!, store.getCell(shownRows[i]!, shownCols[j]!)?.s?.border));
  /** The line on one side of a printed cell. Both cells that share it name it, so it wins over the faint lines. */
  const edge = (i: number, j: number, side: BorderSide) => {
    const [di, dj] = { top: [-1, 0], bottom: [1, 0], left: [0, -1], right: [0, 1] }[side] as [number, number];
    const line = heavier(borderOf(i, j)?.[side], borderOf(i + di, j + dj)?.[OPPOSITE[side]]);
    return line ? `border-${side}:${lineCss(line)}` : "";
  };
  const styled = (css: string) => (css ? ` style="${css}"` : "");
  // A column is as wide as its text, but one with borders is at least as wide as on screen: its boxes may be empty.
  const cols = shownCols.map((c, j) => (shownRows.some((_, i) => borderOf(i, j)) ? `<col style="width:${store.widths.get(c) ?? DEFAULT_COL_W}px">` : "<col>"));
  if (page.headings) rows.push(`<tr><th></th>${shownCols.map((c, j) => `<th${styled(edge(-1, j, "bottom"))}>${colToName(c)}</th>`).join("")}</tr>`);
  shownRows.forEach((r, i) => {
    const high = heights.has(r) ? ` style="height:${heights.get(r)}px"` : "";
    let line = page.headings ? `<tr${high}><th${styled(edge(i, -1, "right"))}>${r + 1}</th>` : `<tr${high}>`;
    shownCols.forEach((c, j) => {
      // A merged cell is printed at the first of its rows and columns that is not hidden, and takes the others with it.
      const m = merges.at(r, c);
      const across = m ? shownCols.filter((k) => k >= m.c1 && k <= m.c2) : [c];
      const down = m ? shownRows.filter((k) => k >= m.r1 && k <= m.r2) : [r];
      if (across[0] !== c || down[0] !== r) return;
      const [row, col] = m ? [m.r1, m.c1] : [r, c];
      const shown = store.display(row, col);
      const s = store.getCell(row, col)?.s;
      const css = [
        `text-align:${shown.align}`,
        s?.valign && `vertical-align:${s.valign}`,
        s?.bold && "font-weight:600",
        s?.italic && "font-style:italic",
        (s?.underline || s?.strike) &&
          `text-decoration:${[s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ")}`,
        s?.font && `font-family:${s.font.replace(/"/g, "'")}`,
        s?.size && `font-size:${s.size}pt`,
        s?.color && `color:${s.color}`,
        s?.bg && `background:${s.bg}`,
        ...BORDER_SIDES.map((side) => edge(side === "bottom" ? i + down.length - 1 : i, side === "right" ? j + across.length - 1 : j, side)),
      ]
        .filter(Boolean)
        .join(";");
      // Wrapped text breaks where the column ends on screen; without it a column is as wide as its longest text.
      const width = across.reduce((sum, k) => sum + (store.widths.get(k) ?? DEFAULT_COL_W), 0);
      const text = s?.wrap && typeof store.getValue(row, col) === "string" ? `<div style="width:${width - 12}px">${esc(shown.text)}</div>` : esc(shown.text);
      const spans = `${across.length > 1 ? ` colspan="${across.length}"` : ""}${down.length > 1 ? ` rowspan="${down.length}"` : ""}`;
      line += `<td${spans} style="${esc(css)}">${text}</td>`;
    });
    rows.push(`${line}</tr>`);
  });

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
      td div{white-space:pre-wrap;overflow-wrap:anywhere}
      td,th{border:1px solid #bbb;padding:2px 6px;white-space:pre;vertical-align:bottom;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      ${page.gridlines ? "" : "td{border-width:0}"}
      th{background:#f1f1f1;font-weight:400;color:#555;text-align:center}
    </style></head><body><table><colgroup>${page.headings ? "<col>" : ""}${cols.join("")}</colgroup>${rows.join("")}</table></body></html>`,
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
