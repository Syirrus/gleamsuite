import { escapeHtml } from "./markdown";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
};

/** Converts a .docx file to HTML. Embedded images are stored through `upload`; ones that fail are dropped. */
export async function docxToHtml(file: File, upload: (image: File) => Promise<string>): Promise<string> {
  const mod = await import("mammoth/mammoth.browser.js");
  const mammoth = mod.default;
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
  const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { convertImage });
  return result.value.replace(/<img[^>]*\ssrc=""[^>]*>/g, "");
}

interface Line {
  y: number;
  height: number;
  endX: number;
  text: string;
}

/** Extracts the text of a PDF as HTML paragraphs. Layout, images and formatting are not preserved. */
export async function pdfToHtml(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
  const pdf = await task.promise;
  const paragraphs: string[] = [];

  try {
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const lines: Line[] = [];
      let line: Line | null = null;

      for (const item of content.items) {
        if (!("str" in item)) continue;
        const x = Number(item.transform[4]);
        const y = Number(item.transform[5]);
        const height = item.height || Math.abs(Number(item.transform[3])) || 10;
        if (!line || Math.abs(y - line.y) > Math.max(line.height, height) * 0.5) {
          line = { y, height, endX: x, text: "" };
          lines.push(line);
        } else if (x - line.endX > height * 0.2 && line.text && !/\s$/.test(line.text) && !/^\s/.test(item.str)) {
          line.text += " ";
        }
        line.text += item.str;
        line.endX = x + item.width;
        line.height = Math.max(line.height, height);
      }

      let para: string[] = [];
      let prev: Line | null = null;
      const flush = () => {
        const text = para.join(" ").replace(/\s+/g, " ").trim();
        if (text) paragraphs.push(text);
        para = [];
      };
      for (const l of lines) {
        if (!l.text.trim()) continue;
        if (prev && Math.abs(prev.y - l.y) > Math.max(prev.height, l.height) * 1.7) flush();
        para.push(l.text.trim());
        prev = l;
      }
      flush();
    }
  } finally {
    await task.destroy();
  }

  return paragraphs.map((text) => `<p>${escapeHtml(text)}</p>`).join("");
}
