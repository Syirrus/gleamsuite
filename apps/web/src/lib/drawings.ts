import { ADD_DRAWING_TOOL, cleanDrawing, drawingUrl, type AIToolCall, type Drawing } from "@gleamsuite/core";
import { uploadMedia } from "./api";

/** Where a drawing's picture comes from: inside the page while it is only proposed, the file's own media once applied. */
export type DrawingSource = (d: Drawing) => string;

export const unsaved: DrawingSource = drawingUrl;

/** Saves the drawings among approved edits with the file, and says where each one is. */
export async function saveDrawings(fileId: string, calls: AIToolCall[]): Promise<DrawingSource> {
  const saved = new Map<string, string>();
  for (const call of calls) {
    if (call.name !== ADD_DRAWING_TOOL) continue;
    const { svg } = cleanDrawing(call.arguments.svg);
    if (!saved.has(svg)) saved.set(svg, await uploadMedia(fileId, new File([svg], "drawing.svg", { type: "image/svg+xml" })));
  }
  return (d) => saved.get(d.svg) ?? drawingUrl(d);
}

export const hasDrawing = (calls: AIToolCall[]) => calls.some((c) => c.name === ADD_DRAWING_TOOL);

export const drawingWords = (value: unknown): string => {
  const words = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (!words) throw new Error("description is empty. Say in a few words what the drawing shows.");
  return words;
};

/** The SVG of a drawing stored with a file. Throws for photos and for pictures kept on another site. */
export async function readDrawing(src: string | undefined): Promise<string> {
  const no = "This picture is a photo or comes from elsewhere, not a drawing, so its shapes cannot be read or changed.";
  if (!src) throw new Error(no);
  const url = new URL(src, location.href);
  if (url.protocol !== "data:" && url.origin !== location.origin) throw new Error(no);
  const res = await fetch(url.href, { credentials: "same-origin" });
  if (!res.ok) throw new Error("The drawing could not be loaded.");
  if (!/svg/i.test(res.headers.get("content-type") ?? "")) throw new Error(no);
  const { svg } = cleanDrawing(await res.text());
  if (svg.length > 30_000) throw new Error("This drawing is too detailed to read. Draw a new one instead.");
  return svg;
}

/** SVG as PNG, for Word, Excel and PowerPoint, which do not all show SVG. Other pictures come back as they are. */
export async function asBitmap(blob: Blob): Promise<Blob> {
  if (!/svg/i.test(blob.type)) return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 512;
    const h = img.naturalHeight || 512;
    const scale = 1600 / Math.max(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The drawing could not be converted."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
