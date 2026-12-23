import { LINE_WIDTH, SHAPES, SLIDE_H, SLIDE_W, dashOf, drawLine, parasOf, shapeOf, shapePath, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { fontOf, layoutText } from "./textLayout";
import { LINE_HEIGHT, hasText, resolveFill, resolveStroke, textPads, verticalAlign, type ResolvedText, type SlideData } from "./model";
import { tableLayout } from "./tableLayout";

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let sameOrigin = true;
    try {
      sameOrigin = new URL(src, location.href).origin === location.origin;
    } catch {
      /* a malformed address simply fails to load */
    }
    // Without this a picture from another site would make the canvas unreadable.
    if (!sameOrigin) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function placeholder(ctx: CanvasRenderingContext2D, el: SlideElement, label: string) {
  ctx.fillStyle = "#2a2a2a";
  ctx.fillRect(el.x, el.y, el.w, el.h);
  ctx.fillStyle = "#d8d8d8";
  ctx.font = "14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, el.x + el.w / 2, el.y + el.h / 2, el.w - 8);
}

function drawBox(ctx: CanvasRenderingContext2D, el: SlideElement, master: MasterSlide) {
  const fill = resolveFill(el, master);
  const outline = new Path2D(shapePath(el));
  const kind = shapeOf(el);
  const lid = kind && SHAPES[kind].lid?.(el.w, el.h);
  ctx.save();
  ctx.translate(el.x, el.y);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(outline);
    if (lid) {
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fill(new Path2D(lid));
    }
  }
  if (setStroke(ctx, el, master)) {
    ctx.stroke(outline);
    if (lid) ctx.stroke(new Path2D(lid));
  }
  ctx.restore();
  // Text that does not fit its box is cut off, as it is on the real slide.
  ctx.beginPath();
  ctx.rect(el.x, el.y, el.w, el.h);
  ctx.clip();
  drawWords(ctx, el, master);
}

/** Sets the pen for the border of a box or for a line; false when it has none. */
function setStroke(ctx: CanvasRenderingContext2D, el: SlideElement, master: MasterSlide): boolean {
  const stroke = resolveStroke(el, master);
  if (!stroke) return false;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = el.strokeWidth ?? LINE_WIDTH;
  ctx.setLineDash(dashOf(el.dash, ctx.lineWidth) ?? []);
  return true;
}

function drawConnector(ctx: CanvasRenderingContext2D, el: SlideElement, slide: SlideData, master: MasterSlide) {
  if (!setStroke(ctx, el, master)) return;
  const { path, heads } = drawLine(el, slide.elements);
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D(path));
  ctx.fillStyle = ctx.strokeStyle;
  for (const head of heads) ctx.fill(new Path2D(head));
}

function drawTable(ctx: CanvasRenderingContext2D, el: SlideElement, master: MasterSlide) {
  const { cells, line } = tableLayout(el, master);
  for (const cell of cells) {
    const { x, y, w, h } = cell.el;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    if (cell.background) {
      ctx.fillStyle = cell.background;
      ctx.fill();
    }
    ctx.clip();
    drawWords(ctx, cell.el, cell.master);
    ctx.restore();
  }
  if (!line) return;
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  for (const { el: c } of cells) ctx.strokeRect(c.x, c.y, c.w, c.h);
}

function drawWords(ctx: CanvasRenderingContext2D, el: SlideElement, master: MasterSlide) {
  if (!el.text) return;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const { lines, height: total, step } = layoutText(el, master);
  const pads = textPads(el);
  const inner = el.w - pads.l - pads.r;
  const spare = Math.max(0, el.h - pads.t - pads.b - total);
  let y = el.y + pads.t + spare * { top: 0, middle: 0.5, bottom: 1 }[verticalAlign(el)];
  const draw = (text: string, look: ResolvedText, x: number, base: number, width: number) => {
    ctx.font = fontOf(look);
    ctx.fillStyle = look.color;
    ctx.fillText(text, x, base);
    const thick = Math.max(1, look.fontSize / 15);
    if (look.underline) ctx.fillRect(x, base + look.fontSize * 0.12, width, thick);
    if (look.strike) ctx.fillRect(x, base - look.fontSize * 0.28, width, thick);
  };
  for (const line of lines) {
    const height = line.size * LINE_HEIGHT;
    const base = y + height / 2 + line.size * 0.35;
    const width = line.pieces.reduce((sum, x) => sum + x.w, 0);
    const room = inner - line.indent - width;
    let x = el.x + pads.l + line.indent + (line.align === "center" ? room / 2 : line.align === "right" ? room : 0);
    if (line.mark) draw(line.mark.text, { ...line.mark.look, underline: false, strike: false }, x - step, base, 0);
    for (const piece of line.pieces) {
      draw(piece.text, piece.look, x, base, piece.w);
      x += piece.w;
    }
    y += height;
  }
}

/** Loads the fonts a slide's text is set in; a canvas does not wait for them and would draw another font. */
async function loadFonts(slide: SlideData, master: MasterSlide): Promise<void> {
  const boxes = slide.elements.flatMap((el) => (el.table ? tableLayout(el, master).cells.map((c) => c.el) : [el]));
  const fonts = new Set(boxes.flatMap((el) => [el.font, ...parasOf(el).flatMap((p) => p.runs.map((r) => r.font))]).filter((f): f is string => !!f));
  await Promise.all([...fonts].flatMap((f) => [`16px ${f}`, `700 16px ${f}`]).map((f) => document.fonts.load(f).catch(() => [])));
}

/** Draws a slide to a JPEG data URL for models that accept images. Null when the browser cannot produce one. */
export async function slideImage(slide: SlideData, master: MasterSlide): Promise<string | null> {
  const canvas = document.createElement("canvas");
  canvas.width = SLIDE_W;
  canvas.height = SLIDE_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  await loadFonts(slide, master);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
  ctx.fillStyle = slide.background || master.background;
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);

  for (const el of slide.elements) {
    ctx.save();
    if (el.rotation && el.type !== "line") {
      ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
      ctx.rotate((el.rotation * Math.PI) / 180);
      ctx.translate(-(el.x + el.w / 2), -(el.y + el.h / 2));
    }
    if (hasText(el)) drawBox(ctx, el, master);
    else if (el.table) drawTable(ctx, el, master);
    else if (el.type === "line") drawConnector(ctx, el, slide, master);
    else if (el.type === "image") {
      const img = el.src ? await loadImage(el.src) : null;
      if (img) ctx.drawImage(img, el.x, el.y, el.w, el.h);
      else placeholder(ctx, el, "Image");
    } else placeholder(ctx, el, el.type === "video" ? "Video" : "Audio");
    ctx.restore();
  }
  try {
    return canvas.toDataURL("image/jpeg", 0.85);
  } catch {
    return null;
  }
}
