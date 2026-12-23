import { colToName } from "@gleamsuite/core/formula";
import { formatValue, inkOn, matchesRule } from "./format";
import { DEFAULT_COL_W, HEAD_H, HEAD_W, ROW_H, type SheetStore } from "./store";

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
  const colW = (c: number) => widths.get(c) ?? DEFAULT_COL_W;
  const left = store.scroll.left / 1;
  const top = store.scroll.top / 1;

  // First visible column and where each visible column starts on the picture.
  const cols: { c: number; x: number; w: number }[] = [];
  let x = HEAD_W - left;
  for (let c = 0; c < store.colCount && x < width; c++) {
    const w = colW(c);
    if (x + w > HEAD_W) cols.push({ c, x, w });
    x += w;
  }
  const r0 = Math.floor(top / ROW_H);
  const rows: { r: number; y: number }[] = [];
  for (let r = r0; r < store.rowCount; r++) {
    const y = HEAD_H + r * ROW_H - top;
    if (y >= height) break;
    rows.push({ r, y });
  }

  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(HEAD_W, HEAD_H, width - HEAD_W, height - HEAD_H);
  ctx.clip();

  const rules = store.rules;
  const showFormulas = store.view.formulas;
  for (const { r, y } of rows) {
    for (const { c, x: cx, w } of cols) {
      const data = store.getCell(r, c);
      const value = store.getValue(r, c);
      let bg = data?.s?.bg;
      let color = data?.s?.color;
      let bold = data?.s?.bold;
      for (const rule of rules) {
        const q = rule.range;
        if (r < q.r1 || r > q.r2 || c < q.c1 || c > q.c2 || !matchesRule(rule, value)) continue;
        if (rule.bg) bg = rule.bg;
        if (rule.color) color = rule.color;
        if (rule.bold) bold = true;
        break;
      }
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(cx, y, w, ROW_H);
      }
      if (value === null) continue;
      const shown =
        showFormulas && data?.v?.startsWith("=") ? { text: data.v, align: "left" as const, error: false } : formatValue(value, data?.s, data?.v, store.defaults);
      if (!shown.text) continue;
      const size = data?.s?.size ? Math.round((data.s.size * 4) / 3) : 13;
      ctx.font = `${data?.s?.italic ? "italic " : ""}${bold ? 600 : 400} ${size}px ${data?.s?.font || family}`;
      ctx.fillStyle = color ?? (shown.error ? danger : (inkOn(bg) ?? text));
      ctx.textBaseline = "middle";
      ctx.textAlign = shown.align;
      const tx = shown.align === "right" ? cx + w - 6 : shown.align === "center" ? cx + w / 2 : cx + 5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, y, w - 1, ROW_H);
      ctx.clip();
      ctx.fillText(shown.text, tx, y + ROW_H / 2 + 1);
      const measured = ctx.measureText(shown.text).width;
      const start = shown.align === "right" ? tx - measured : shown.align === "center" ? tx - measured / 2 : tx;
      ctx.fillRect(start, y + ROW_H - 4, data?.s?.underline ? measured : 0, 1);
      ctx.fillRect(start, y + ROW_H / 2, data?.s?.strike ? measured : 0, 1);
      ctx.restore();
    }
  }

  if (store.view.gridlines) {
    ctx.fillStyle = border;
    for (const { x: cx, w } of cols) ctx.fillRect(cx + w - 1, HEAD_H, 1, height);
    for (const { y } of rows) ctx.fillRect(HEAD_W, y + ROW_H - 1, width, 1);
  }

  // The selection, so the model can see what the user has picked.
  const sel = store.range;
  const firstCol = cols.find((k) => k.c >= sel.c1);
  const lastCol = [...cols].reverse().find((k) => k.c <= sel.c2);
  if (firstCol && lastCol && lastCol.c >= firstCol.c) {
    const y1 = HEAD_H + sel.r1 * ROW_H - top;
    const y2 = HEAD_H + (sel.r2 + 1) * ROW_H - top;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(firstCol.x, y1, lastCol.x + lastCol.w - firstCol.x - 1, y2 - y1 - 1);
  }

  // Charts float above the cells; their place is read from the page.
  const origin = grid.getBoundingClientRect();
  for (const figure of Array.from(grid.querySelectorAll<HTMLElement>("figure"))) {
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
  ctx.save();
  ctx.beginPath();
  ctx.rect(HEAD_W, 0, width - HEAD_W, HEAD_H);
  ctx.clip();
  for (const { c, x: cx, w } of cols) {
    ctx.fillStyle = border;
    ctx.fillRect(cx + w - 1, 0, 1, HEAD_H);
    ctx.fillStyle = c >= sel.c1 && c <= sel.c2 ? text : muted;
    ctx.fillText(colToName(c), cx + w / 2, HEAD_H / 2);
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, HEAD_H, HEAD_W, height - HEAD_H);
  ctx.clip();
  for (const { r, y } of rows) {
    ctx.fillStyle = border;
    ctx.fillRect(0, y + ROW_H - 1, HEAD_W, 1);
    ctx.fillStyle = r >= sel.r1 && r <= sel.r2 ? text : muted;
    ctx.fillText(String(r + 1), HEAD_W / 2, y + ROW_H / 2);
  }
  ctx.restore();

  try {
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch {
    return null;
  }
}
