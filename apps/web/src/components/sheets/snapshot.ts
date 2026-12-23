import { BORDER_WIDTH, borderRuns } from "@gleamsuite/core";
import { colToName } from "@gleamsuite/core/formula";
import { runBox } from "./Grid";
import { formatValue, inkOn } from "./format";
import { fontPx, lineHeight } from "./rowFit";
import { DEFAULT_COL_W, HEAD_H, HEAD_W, type SheetStore } from "./store";

const MAX_W = 1400;
const MAX_H = 900;

/** Draws a chart's SVG as it looks on screen; colours that come from the page's styles are copied in. */
async function chartImage(svg: SVGSVGElement): Promise<HTMLImageElement | null> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...Array.from(svg.querySelectorAll<SVGElement>("*"))];
  const to = [copy, ...Array.from(copy.querySelectorAll<SVGElement>("*"))];
  from.forEach((el, i) => {
    const style = getComputedStyle(el);
    const target = to[i]!;
    target.style.color = style.color;
    target.style.fill = style.fill;
    target.style.stroke = style.stroke;
    target.style.fontFamily = style.fontFamily;
    target.style.fontSize = style.fontSize;
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Breaks a text into the lines it takes in a cell, about as the browser does. */
function linesOf(ctx: CanvasRenderingContext2D, text: string, width: number, wrap: boolean): string[] {
  if (!wrap) return text.split("\n");
  const out: string[] = [];
  for (const part of text.split("\n")) {
    let line = "";
    for (const word of part.split(/(?<=\s)/)) {
      if (line && ctx.measureText((line + word).trimEnd()).width > width) {
        out.push(line);
        line = "";
      }
      line += word;
      // A word wider than the cell is broken anywhere.
      while (line.length > 1 && ctx.measureText(line.trimEnd()).width > width) {
        let n = line.length - 1;
        while (n > 1 && ctx.measureText(line.slice(0, n)).width > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}

/**
 * Draws the part of the sheet the user is looking at, with row and column headers,
 * to a JPEG data URL for models that accept images. Null when it cannot be drawn.
 */
export async function sheetImage(store: SheetStore): Promise<string | null> {
  const grid = document.querySelector<HTMLElement>('[role="grid"]');
  if (!grid) return null;
  const zoom = store.zoom || 1;
  const width = Math.min(MAX_W, Math.max(480, Math.round(grid.clientWidth / zoom)));
  const height = Math.min(MAX_H, Math.max(240, Math.round(grid.clientHeight / zoom)));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const css = getComputedStyle(grid);
  const theme = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const surface = theme("--surface", "#ffffff");
  const head = theme("--surface-2", "#efece6");
  const border = theme("--border", "#dedad1");
  const text = theme("--text", "#1d1c19");
  const muted = theme("--muted", "#6a665d");
  const accent = theme("--accent", "#23665a");
  const danger = theme("--danger", "#b3261e");
  const family = css.fontFamily || "system-ui, sans-serif";

  const widths = store.widths;
  const colW = (c: number) => (store.hiddenCols.has(c) ? 0 : (widths.get(c) ?? DEFAULT_COL_W));
  const lines = store.lines;
  const { left, top } = store.scroll;
  const pins = store.pinned;

  // Each visible column and where it starts on the picture: the frozen ones, and those that are scrolled.
  const colsFrom = (frozen: boolean) => {
    const out: { c: number; x: number; w: number }[] = [];
    let x = frozen ? HEAD_W : HEAD_W + pins.w - left;
    for (let c = frozen ? 0 : pins.cols; c < (frozen ? pins.cols : store.colCount) && x < width; c++) {
      const w = colW(c);
      if (w && x + w > (frozen ? HEAD_W : HEAD_W + pins.w)) out.push({ c, x, w });
      x += w;
    }
    return out;
  };
  const rowsFrom = (frozen: boolean) => {
    const out: { r: number; y: number; h: number }[] = [];
    for (let r = frozen ? 0 : Math.max(pins.rows, lines.at(top + pins.h)); r < (frozen ? pins.rows : store.rowCount); r++) {
      const y = HEAD_H + lines.top(r) - (frozen ? 0 : top);
      if (y >= height) break;
      if (lines.height(r)) out.push({ r, y, h: lines.height(r) });
    }
    return out;
  };
  const allCols = { still: colsFrom(true), moving: colsFrom(false) };
  const allRows = { still: rowsFrom(true), moving: rowsFrom(false) };

  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, width, height);
  const showFormulas = store.view.formulas;
  const sel = store.range;
  const origin = grid.getBoundingClientRect();

  /** Draws one part of the grid: the cells that scroll, the frozen rows, the frozen columns, or the corner both share. */
  const drawPart = async (kind: "main" | "top" | "left" | "corner") => {
    const stillCols = kind === "left" || kind === "corner";
    const stillRows = kind === "top" || kind === "corner";
    const cols = stillCols ? allCols.still : allCols.moving;
    const rows = stillRows ? allRows.still : allRows.moving;
    if (!cols.length || !rows.length) return;
    const x0 = HEAD_W + (stillCols ? 0 : pins.w);
    const y0 = HEAD_H + (stillRows ? 0 : pins.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, stillCols ? pins.w : width - x0, stillRows ? pins.h : height - y0);
    ctx.clip();

    const drawCell = (r: number, c: number, cx: number, y: number, w: number, h: number) => {
      const data = store.getCell(r, c);
      const value = store.getValue(r, c);
      const { bg, color, bold } = store.look(r, c);
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(cx, y, w, h);
      }
      if (value === null) return;
      const shown =
        showFormulas && data?.v?.startsWith("=") ? { text: data.v, align: "left" as const, error: false } : formatValue(value, data?.s, data?.v, store.defaults);
      if (!shown.text) return;
      const size = Math.round(fontPx(data?.s));
      ctx.font = `${data?.s?.italic ? "italic " : ""}${bold ? 600 : 400} ${size}px ${data?.s?.font || family}`;
      ctx.fillStyle = color ?? (shown.error ? danger : (inkOn(bg) ?? text));
      ctx.textBaseline = "middle";
      ctx.textAlign = shown.align;
      const tx = shown.align === "right" ? cx + w - 6 : shown.align === "center" ? cx + w / 2 : cx + 5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, y, w - 1, h);
      ctx.clip();
      const parts = linesOf(ctx, shown.text, w - 11, !!data?.s?.wrap && typeof value === "string");
      const line = lineHeight(data?.s);
      const spare = Math.max(0, h - 1 - parts.length * line);
      const above = data?.s?.valign === "top" ? Math.min(2, spare / 2) : data?.s?.valign === "middle" ? spare / 2 : spare - Math.min(2, spare / 2);
      parts.forEach((part, i) => {
        const ty = y + above + (i + 0.5) * line;
        ctx.fillText(part, tx, ty + 1);
        const measured = ctx.measureText(part).width;
        const start = shown.align === "right" ? tx - measured : shown.align === "center" ? tx - measured / 2 : tx;
        ctx.fillRect(start, ty + size / 2 + 1, data?.s?.underline ? measured : 0, 1);
        ctx.fillRect(start, ty + 1, data?.s?.strike ? measured : 0, 1);
      });
      ctx.restore();
    };
    const merges = store.mergesOf();
    for (const { r, y, h } of rows) {
      for (const { c, x, w } of cols) if (!merges.at(r, c)) drawCell(r, c, x, y, w, h);
    }

    if (store.view.gridlines) {
      ctx.fillStyle = border;
      for (const { x: cx, w } of cols) ctx.fillRect(cx + w - 1, HEAD_H, 1, height);
      for (const { y, h } of rows) ctx.fillRect(HEAD_W, y + h - 1, width, 1);
    }

    // Merged cells cover the lines between the cells under them.
    for (const m of merges.touching({ r1: rows[0]!.r, c1: cols[0]!.c, r2: rows.at(-1)!.r, c2: cols.at(-1)!.c })) {
      const x = HEAD_W - (stillCols ? 0 : left) + store.leftOf(m.c1);
      const y = HEAD_H - (stillRows ? 0 : top) + lines.top(m.r1);
      const w = store.leftOf(m.c2 + 1) - store.leftOf(m.c1);
      const h = lines.top(m.r2 + 1) - lines.top(m.r1);
      if (!w || !h) continue;
      ctx.fillStyle = surface;
      ctx.fillRect(x, y, w - 1, h - 1);
      drawCell(m.r1, m.c1, x, y, w - 1, h - 1);
    }

    const edgeX = (i: number) => (i < cols.length ? cols[i]!.x : cols[i - 1]!.x + cols[i - 1]!.w) - HEAD_W;
    const edgeY = (i: number) => (i < rows.length ? rows[i]!.y : rows[i - 1]!.y + rows[i - 1]!.h) - HEAD_H;
    for (const run of borderRuns(rows.map((k) => k.r), cols.map((k) => k.c), (r, c) => merges.borderAt(r, c, store.getCell(r, c)?.s?.border))) {
      const { x: bx, y: by, w, h } = runBox(run, edgeX, edgeY);
      const { style, color } = run.line;
      ctx.fillStyle = color ?? text;
      const flat = run.axis === "row";
      const [on, step] = style === "dashed" ? [4, 6] : style === "dotted" ? [1, 3] : [0, 0];
      if (step) {
        for (let n = 0; n < (flat ? w : h); n += step) ctx.fillRect(HEAD_W + bx + (flat ? n : 0), HEAD_H + by + (flat ? 0 : n), flat ? on : w, flat ? h : on);
        continue;
      }
      ctx.fillRect(HEAD_W + bx, HEAD_H + by, w, h);
      if (style !== "double") continue;
      ctx.fillStyle = surface;
      ctx.fillRect(HEAD_W + bx + (flat ? 0 : 1), HEAD_H + by + (flat ? 1 : 0), flat ? w : BORDER_WIDTH.thin, flat ? BORDER_WIDTH.thin : h);
    }

    // The selection, so the model can see what the user has picked.
    const across = HEAD_W - (stillCols ? 0 : left);
    const down = HEAD_H - (stillRows ? 0 : top);
    const x1 = across + store.leftOf(sel.c1);
    const y1 = down + lines.top(sel.r1);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x1, y1, across + store.leftOf(sel.c2 + 1) - x1 - 1, down + lines.top(sel.r2 + 1) - y1 - 1);

    // Charts float above the cells; their place is read from the page.
    for (const figure of Array.from(grid.querySelectorAll<HTMLElement>(`[data-pane="${kind}"] figure`))) {
      const picture = figure.querySelector<HTMLImageElement>("img");
      if (picture) {
        const at = picture.getBoundingClientRect();
        if (picture.complete && picture.naturalWidth) ctx.drawImage(picture, (at.left - origin.left) / zoom, (at.top - origin.top) / zoom, at.width / zoom, at.height / zoom);
        continue;
      }
      const svg = figure.querySelector<SVGSVGElement>("svg[role=img]");
      const box = figure.getBoundingClientRect();
      const fx = (box.left - origin.left) / zoom;
      const fy = (box.top - origin.top) / zoom;
      if (fx > width || fy > height || fx + box.width / zoom < 0 || fy + box.height / zoom < 0) continue;
      ctx.fillStyle = surface;
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.fillRect(fx, fy, box.width / zoom, box.height / zoom);
      ctx.strokeRect(fx, fy, box.width / zoom, box.height / zoom);
      const title = figure.getAttribute("aria-label");
      if (title) {
        ctx.font = `500 13px ${family}`;
        ctx.fillStyle = text;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(title, fx + 10, fy + 15, box.width / zoom - 20);
      }
      const img = svg ? await chartImage(svg) : null;
      if (svg && img) {
        const s = svg.getBoundingClientRect();
        ctx.drawImage(img, (s.left - origin.left) / zoom, (s.top - origin.top) / zoom, s.width / zoom, s.height / zoom);
      }
    }
    ctx.restore();
  };
  for (const kind of ["main", "top", "left", "corner"] as const) await drawPart(kind);
  ctx.fillStyle = border;
  if (pins.h) ctx.fillRect(HEAD_W, HEAD_H + pins.h, width, 2);
  if (pins.w) ctx.fillRect(HEAD_W + pins.w, HEAD_H, 2, height);

  // Headers go on last so cells never cover them.
  ctx.font = `12px ${family}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = head;
  ctx.fillRect(0, 0, width, HEAD_H);
  ctx.fillRect(0, 0, HEAD_W, height);
  ctx.fillStyle = border;
  ctx.fillRect(0, HEAD_H - 1, width, 1);
  ctx.fillRect(HEAD_W - 1, 0, 1, height);
  for (const [cols, from, w0] of [[allCols.moving, HEAD_W + pins.w, width], [allCols.still, HEAD_W, pins.w]] as const) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(from, 0, w0, HEAD_H);
    ctx.clip();
    for (const { c, x: cx, w } of cols) {
      ctx.fillStyle = border;
      ctx.fillRect(cx + w - 1, 0, 1, HEAD_H);
      ctx.fillStyle = c >= sel.c1 && c <= sel.c2 ? text : muted;
      ctx.fillText(colToName(c), cx + w / 2, HEAD_H / 2);
    }
    ctx.restore();
  }
  for (const [rows, from, h0] of [[allRows.moving, HEAD_H + pins.h, height], [allRows.still, HEAD_H, pins.h]] as const) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, from, HEAD_W, h0);
    ctx.clip();
    for (const { r, y, h } of rows) {
      ctx.fillStyle = border;
      ctx.fillRect(0, y + h - 1, HEAD_W, 1);
      ctx.fillStyle = r >= sel.r1 && r <= sel.r2 ? text : muted;
      if (h >= 12) ctx.fillText(String(r + 1), HEAD_W / 2, y + h / 2);
    }
    ctx.restore();
  }

  try {
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch {
    return null;
  }
}
