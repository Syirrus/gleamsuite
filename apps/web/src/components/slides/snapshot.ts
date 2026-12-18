import { SLIDE_H, SLIDE_W, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y, hasText, isNoColor, isShape, resolveFill, resolveText, type SlideData } from "./model";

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

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/)) {
      if (ctx.measureText(line + word).width <= width || !line.trim()) {
        line += word;
        // A single word wider than the box is broken across lines.
        while (ctx.measureText(line).width > width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > width) cut--;
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else {
        lines.push(line.trimEnd());
        line = word.trim() ? word : "";
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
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

function drawText(ctx: CanvasRenderingContext2D, el: SlideElement, master: MasterSlide) {
  const shape = isShape(el);
  const fill = resolveFill(el, master);
  ctx.beginPath();
  if (el.type === "ellipse") ctx.ellipse(el.x + el.w / 2, el.y + el.h / 2, el.w / 2, el.h / 2, 0, 0, Math.PI * 2);
  else ctx.rect(el.x, el.y, el.w, el.h);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (!isNoColor(el.stroke)) {
    ctx.strokeStyle = el.stroke!;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  if (!el.text) return;
  // Text that does not fit its box is cut off, as it is on the real slide.
  ctx.clip();
  const t = resolveText(el, master);
  ctx.font = `${t.italic ? "italic " : ""}${t.bold ? 700 : 400} ${t.fontSize}px ${t.fontFamily}`;
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align;
  ctx.textBaseline = "middle";
  const lines = wrap(ctx, el.text, el.w - TEXT_PAD_X * 2);
  const lineHeight = t.fontSize * LINE_HEIGHT;
  const top = shape ? el.y + Math.max(TEXT_PAD_Y, (el.h - lines.length * lineHeight) / 2) : el.y + TEXT_PAD_Y;
  const x = t.align === "center" ? el.x + el.w / 2 : t.align === "right" ? el.x + el.w - TEXT_PAD_X : el.x + TEXT_PAD_X;
  lines.forEach((line, i) => ctx.fillText(line, x, top + i * lineHeight + lineHeight / 2));
}

/** Draws a slide to a JPEG data URL for models that accept images. Null when the browser cannot produce one. */
export async function slideImage(slide: SlideData, master: MasterSlide): Promise<string | null> {
  const canvas = document.createElement("canvas");
  canvas.width = SLIDE_W;
  canvas.height = SLIDE_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);
  ctx.fillStyle = slide.background || master.background;
  ctx.fillRect(0, 0, SLIDE_W, SLIDE_H);

  for (const el of slide.elements) {
    ctx.save();
    if (el.rotation) {
      ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
      ctx.rotate((el.rotation * Math.PI) / 180);
      ctx.translate(-(el.x + el.w / 2), -(el.y + el.h / 2));
    }
    if (hasText(el)) drawText(ctx, el, master);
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
