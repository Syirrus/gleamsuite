import type { Easel, Pen } from "../agent/easel";
import { LINE_WIDTH, SHAPES, SLIDE_H, SLIDE_W, dashOf, drawLine, parasOf, shapeOf, shapePath, type MasterSlide, type SlideElement } from "../index";
import { PART_TAG, partPlace, partText } from "../index";
import { drawSlideChart, isChart, slideChartFrame } from "./chart";
import { fontOf, layoutText } from "./text-layout";
import { LINE_HEIGHT, hasText, resolveFill, resolveStroke, mixColors, textPads, verticalAlign, type ResolvedText, type SlideData } from "./model";
import { tableLayout } from "./table-layout";

function placeholder(ctx: Pen, el: SlideElement, label: string) {
  ctx.fillStyle = "#2a2a2a";
  ctx.fillRect(el.x, el.y, el.w, el.h);
  ctx.fillStyle = "#d8d8d8";
  ctx.font = "14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, el.x + el.w / 2, el.y + el.h / 2, el.w - 8);
}

function drawBox(easel: Easel, ctx: Pen, el: SlideElement, master: MasterSlide) {
  const fill = resolveFill(el, master);
  const outline = easel.path(shapePath(el));
  const kind = shapeOf(el);
  const lid = kind && SHAPES[kind].lid?.(el.w, el.h);
  ctx.save();
  ctx.translate(el.x, el.y);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(outline);
    if (lid) {
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fill(easel.path(lid));
    }
  }
  if (setStroke(ctx, el, master)) {
    ctx.stroke(outline);
    if (lid) ctx.stroke(easel.path(lid));
  }
  ctx.restore();
  // Text that does not fit its box is cut off, as it is on the real slide.
  ctx.beginPath();
  ctx.rect(el.x, el.y, el.w, el.h);
  ctx.clip();
  drawWords(ctx, el, master);
}

/** Sets the pen for the border of a box or for a line; false when it has none. */
function setStroke(ctx: Pen, el: SlideElement, master: MasterSlide): boolean {
  const stroke = resolveStroke(el, master);
  if (!stroke) return false;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = el.strokeWidth ?? LINE_WIDTH;
  ctx.setLineDash(dashOf(el.dash, ctx.lineWidth) ?? []);
  return true;
}

function drawConnector(easel: Easel, ctx: Pen, el: SlideElement, slide: SlideData, master: MasterSlide) {
  if (!setStroke(ctx, el, master)) return;
  const { path, heads } = drawLine(el, slide.elements);
  ctx.lineJoin = "round";
  ctx.stroke(easel.path(path));
  ctx.fillStyle = ctx.strokeStyle;
  for (const head of heads) ctx.fill(easel.path(head));
}

function drawTable(ctx: Pen, el: SlideElement, master: MasterSlide) {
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

function drawWords(ctx: Pen, el: SlideElement, master: MasterSlide) {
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

function drawChartOn(easel: Easel, ctx: Pen, el: SlideElement, slide: SlideData, master: MasterSlide) {
  if (!isChart(el)) return;
  const frame = slideChartFrame(el, slide.background, master);
  const { ground } = frame.colors;
  if (resolveFill(el, master)) {
    ctx.fillStyle = ground;
    ctx.fillRect(el.x, el.y, el.w, el.h);
  }
  if (frame.title) drawWords(ctx, { ...frame.title, x: el.x + frame.title.x, y: el.y + frame.title.y }, master);
  ctx.translate(el.x + frame.plot.x, el.y + frame.plot.y);
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  for (const part of drawSlideChart(el.chart, frame).parts) {
    const at = partPlace(part, part.v);
    const pale = Number(at.opacity) * (part.t === "area" ? 0.16 : 1);
    if (part.t === "text") {
      const size = part.size ?? 11;
      ctx.font = `${part.bold ? 700 : 400} ${size}px ${frame.font}`;
      ctx.textAlign = part.anchor === "middle" ? "center" : (part.anchor ?? "start");
      ctx.fillStyle = part.fill;
      ctx.fillText(partText(part, part.v), Number(at.x), Number(at.y));
      continue;
    }
    const tag = PART_TAG[part.t];
    const [x, y, r] = [Number(at.cx), Number(at.cy), Number(at.r)];
    const path = easel.path(tag === "line" ? `M${at.x1},${at.y1}L${at.x2},${at.y2}` : tag === "circle" ? `M${x - r},${y}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z` : String(at.d));
    if (part.fill) {
      ctx.fillStyle = mixColors(part.fill, ground, pale);
      ctx.fill(path);
    }
    if (part.stroke) {
      ctx.strokeStyle = part.stroke;
      ctx.lineWidth = part.wide ?? 1;
      ctx.setLineDash(part.dash && part.t !== "line" ? part.dash.split(/[\s,]+/).map(Number) : []);
      ctx.stroke(path);
    }
  }
}

/** The fonts a slide's text is set in, as CSS names them. */
function fontsOn(slide: SlideData, master: MasterSlide): string[] {
  const boxes = slide.elements.flatMap((el) => (el.table ? tableLayout(el, master).cells.map((c) => c.el) : [el]));
  return [...new Set(boxes.flatMap((el) => [el.font, ...parasOf(el).flatMap((p) => p.runs.map((r) => r.font))]).filter((f): f is string => !!f))];
}

/** Draws a slide to a JPEG data URL for models that accept images. Null when it cannot be drawn. */
export async function slideImage(easel: Easel, slide: SlideData, master: MasterSlide): Promise<string | null> {
  const sheet = easel.canvas(SLIDE_W, SLIDE_H);
  if (!sheet) return null;
  const ctx = sheet.pen;
  await easel.fonts(fontsOn(slide, master));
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
    if (hasText(el)) drawBox(easel, ctx, el, master);
    else if (el.table) drawTable(ctx, el, master);
    else if (el.type === "chart") drawChartOn(easel, ctx, el, slide, master);
    else if (el.type === "line") drawConnector(easel, ctx, el, slide, master);
    else if (el.type === "image") {
      const img = el.src ? await easel.picture(el.src) : null;
      if (img) ctx.drawImage(img, el.x, el.y, el.w, el.h);
      else placeholder(ctx, el, "Image");
    } else placeholder(ctx, el, el.type === "video" ? "Video" : "Audio");
    ctx.restore();
  }
  return sheet.jpeg(0.85);
}
