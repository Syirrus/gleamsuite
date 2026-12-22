import { asBitmap } from "@/lib/drawings";
import { SLIDE_H, SLIDE_W, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import {
  LINE_HEIGHT, TEXT_PAD_X, hasText, isNoColor, isShape, resolveFill, resolveText, toHex6, type SlideData,
} from "./model";

const inch = (px: number) => px / 96;
const pt = (px: number) => px * 0.75;
const hex = (color: string | undefined, fallback = "#000000") => toHex6(color, fallback).slice(1).toUpperCase();

/** First concrete family of a CSS font stack, mapped to a face PowerPoint has. */
function fontFace(stack: string): string {
  for (const raw of stack.split(",")) {
    const name = raw.trim().replace(/^['"]|['"]$/g, "");
    if (!name) continue;
    if (/^(system-ui|sans-serif|ui-sans-serif|-apple-system)$/i.test(name)) return "Arial";
    if (/^(serif|ui-serif)$/i.test(name)) return "Times New Roman";
    if (/^(monospace|ui-monospace)$/i.test(name)) return "Courier New";
    if (name === "Helvetica Neue") return "Helvetica";
    return name;
  }
  return "Arial";
}

async function fetchDataUrl(src: string): Promise<{ data: string; mime: string } | null> {
  try {
    const res = await fetch(new URL(src, window.location.href).href, { credentials: "same-origin" });
    if (!res.ok) return null;
    const blob = await asBitmap(await res.blob());
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { data, mime: blob.type };
  } catch {
    return null;
  }
}

function extension(src: string, mime: string, fallback: string): string {
  const fromMime = /^(?:video|audio)\/([a-z0-9]+)/i.exec(mime)?.[1];
  if (fromMime) return fromMime === "mpeg" ? "mp3" : fromMime === "quicktime" ? "mov" : fromMime;
  return /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(src)?.[1]?.toLowerCase() ?? fallback;
}

export interface PptxResult {
  blob: Blob;
  /** Images and media that could not be fetched (media is replaced by a link). */
  skipped: number;
}

export async function buildPptx(slides: SlideData[], master: MasterSlide, title: string): Promise<PptxResult> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = title;
  let skipped = 0;

  const box = (el: SlideElement) => ({ x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h) });

  for (const [index, data] of slides.entries()) {
    const slide = pptx.addSlide();
    if (data.skip) slide.hidden = true;
    slide.background = { color: hex(data.background || master.background, "#ffffff") };

    for (const el of data.elements) {
      const rotate = el.rotation ? ((el.rotation % 360) + 360) % 360 : undefined;

      if (hasText(el)) {
        const shape = isShape(el);
        const text = resolveText(el, master);
        const fill = resolveFill(el, master);
        slide.addText(el.text ?? "", {
          ...box(el),
          shape: el.type === "ellipse" ? pptx.ShapeType.ellipse : pptx.ShapeType.rect,
          fill: fill ? { color: hex(fill) } : undefined,
          line: isNoColor(el.stroke) ? undefined : { color: hex(el.stroke), width: 1.5 },
          fontSize: pt(text.fontSize),
          fontFace: fontFace(text.fontFamily),
          color: hex(text.color),
          bold: text.bold,
          italic: text.italic,
          underline: text.underline ? { style: "sng" } : undefined,
          strike: text.strike ? "sngStrike" : undefined,
          align: text.align,
          valign: shape ? "middle" : "top",
          margin: pt(TEXT_PAD_X),
          lineSpacingMultiple: LINE_HEIGHT / 1.2,
          fit: "none",
          rotate,
        });
        continue;
      }

      if (!el.src) continue;
      const fetched = await fetchDataUrl(el.src);
      const absolute = new URL(el.src, window.location.href).href;

      if (el.type === "image") {
        if (fetched) slide.addImage({ ...box(el), data: fetched.data, rotate, altText: el.alt });
        else skipped++;
        continue;
      }

      if (fetched) {
        slide.addMedia({
          ...box(el),
          type: el.type === "video" ? "video" : "audio",
          data: fetched.data,
          extn: extension(el.src, fetched.mime, el.type === "video" ? "mp4" : "mp3"),
        });
      } else {
        skipped++;
        slide.addText([{ text: `${el.type === "video" ? "Video" : "Audio"}: ${absolute}`, options: { hyperlink: { url: absolute } } }], {
          ...box(el), fontSize: 10, color: hex(master.bodyColor), fontFace: "Arial", valign: "middle", align: "center",
        });
      }
    }

    const small = { fontSize: 9, color: hex(master.bodyColor), fontFace: fontFace(master.bodyFont), margin: 0, transparency: 25 };
    if (master.footer) {
      slide.addText(master.footer, { x: inch(40), y: inch(SLIDE_H - 34), w: inch(SLIDE_W - 160), h: inch(20), align: "left", valign: "bottom", ...small });
    }
    if (master.showSlideNumber) {
      slide.addText(String(index + 1), { x: inch(SLIDE_W - 120), y: inch(SLIDE_H - 34), w: inch(80), h: inch(20), align: "right", valign: "bottom", ...small });
    }
    if (data.notes.trim()) slide.addNotes(data.notes);
  }

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;
  return { blob, skipped };
}
