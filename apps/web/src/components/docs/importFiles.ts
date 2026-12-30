import { pdfParagraphs, pdfPiece, type PdfPiece } from "@gleamsuite/core";
import { escapeHtml } from "@gleamsuite/core";
import { takeCharts } from "./docxCharts";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
};

/** Converts a .docx file to HTML, and says what could not be kept. Embedded images are stored through `upload`; ones that fail are dropped. */
export async function docxToHtml(file: File, upload: (image: File) => Promise<string>): Promise<{ html: string; left: string[] }> {
  const mod = await import("mammoth/mammoth.browser.js");
  const mammoth = mod.default;
  const read = await takeCharts(await file.arrayBuffer());
  let count = 0;
  const convertImage = mammoth.images.imgElement(async (image) => {
    try {
      const bytes = await image.readAsArrayBuffer();
      const ext = EXTENSIONS[image.contentType] ?? "png";
      const src = await upload(new File([bytes], `imported-${++count}.${ext}`, { type: image.contentType }));
      return { src };
    } catch {
      return { src: "" };
    }
  });
  const result = await mammoth.convertToHtml({ arrayBuffer: read.file }, { convertImage });
  return { html: read.charts(result.value.replace(/<img[^>]*\ssrc=""[^>]*>/g, "")), left: read.left };
}

/** Extracts the text of a PDF as HTML paragraphs. Layout, images and formatting are not preserved. */
export async function pdfToHtml(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
  const pdf = await task.promise;
  const pages: PdfPiece[][] = [];

  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      pages.push(content.items.flatMap((item) => ("str" in item ? [pdfPiece(item.str, item.transform, item.width, item.height)] : [])));
    }
  } finally {
    await task.destroy();
  }

  return pdfParagraphs(pages).flat().map((text) => `<p>${escapeHtml(text)}</p>`).join("");
}
