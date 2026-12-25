import type { DrawingStore } from "@gleamsuite/core/agent";
import { uploadMedia } from "./api";

/** Where a file open in this browser keeps its drawings. */
export const drawingsOf = (fileId: string): DrawingStore => ({
  save: (svg) => uploadMedia(fileId, new File([svg], "drawing.svg", { type: "image/svg+xml" })),
  load: async (src) => {
    const url = new URL(src, location.href);
    if (url.protocol !== "data:" && url.origin !== location.origin) return null;
    const res = await fetch(url.href, { credentials: "same-origin" });
    if (!res.ok) throw new Error("The drawing could not be loaded.");
    return /svg/i.test(res.headers.get("content-type") ?? "") ? res.text() : null;
  },
});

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
