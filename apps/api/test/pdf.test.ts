import { describe, expect, it } from "vitest";
import { MAX_PDF_BYTES, PdfError, readPdf, storedPdf } from "../src/pdf";
import { isPdf } from "../src/webpage";

/** A small PDF with the given lines on each page. */
function makePdf(pages: string[][]): Buffer {
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  pages.forEach((lines, i) => {
    const stream = `BT /F1 12 Tf 14 TL 50 750 Td ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const trouble = (p: Promise<unknown>) => p.then(() => "none", (e: unknown) => (e instanceof PdfError ? e.trouble : String(e)));

describe("reading PDFs", () => {
  it("gives the text of each page", async () => {
    const pdf = await readPdf(makePdf([["The rent is 1,250 euros a month and is", "paid on the first day."], ["The notice period is three months for both sides."]]));
    expect(pdf).toEqual({ pages: [["The rent is 1,250 euros a month and is paid on the first day."], ["The notice period is three months for both sides."]], total: 2 });
  });

  it("reads Japanese that needs the tables of character codes", async () => {
    const words = "契約の解約通知期間は三か月です。更新は毎年四月に行われます。敷金は家賃の二か月分とし退去後一か月以内に返金します。";
    const hex = Buffer.from(words, "utf16le").swap16().toString("hex");
    const plain = makePdf([["x"]]).toString("latin1");
    const stream = `BT /F1 8 Tf 50 750 Td <${hex}> Tj ET`;
    // No table in the file itself says which letters these are; the offsets no longer fit, which every reader repairs.
    const pdf = plain
      .replace("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type0 /BaseFont /Mincho /Encoding /UniJIS-UTF16-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /Mincho /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> >>] >>")
      .replace(/<< \/Length \d+ >>\nstream\n[\s\S]*?\nendstream/, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    expect((await readPdf(Buffer.from(pdf, "latin1"))).pages[0]!.join("")).toBe(words);
  });

  it("says why there is no text", async () => {
    const found = await Promise.all([
      trouble(readPdf(makePdf([[], [], []]))),
      trouble(readPdf(Buffer.from("<html>Not a PDF at all</html>"))),
      trouble(readPdf(Buffer.from("%PDF-1.7\nnothing that follows makes sense"))),
      trouble(readPdf(Buffer.alloc(MAX_PDF_BYTES + 1))),
    ]);
    expect(found).toEqual(["scan", "broken", "broken", "large"]);
  });

  it("reads files with large pictures in them, two at once, and leaves the caller's bytes alone", async () => {
    const [head, tail] = [makePdf([["The pump costs 1,250 euros and is checked every year."]]).toString("latin1"), "\nendstream\nendobj\n"].map((s) => Buffer.from(s, "latin1"));
    // Something of 44 MB that no page shows, before the list of what stands where.
    const at = head!.lastIndexOf("xref\n0");
    const size = 44 * 1024 * 1024;
    const large = Buffer.concat([head!.subarray(0, at), Buffer.from(`9 0 obj\n<< /Length ${size} >>\nstream\n`), Buffer.alloc(size, 7), tail!, head!.subarray(at)]);
    const all = await Promise.all([readPdf(large), readPdf(async () => Buffer.from(large)), readPdf(large)]);
    for (const pdf of all) expect(pdf.pages).toEqual([["The pump costs 1,250 euros and is checked every year."]]);
    expect(large.length).toBeGreaterThan(size);
  }, 30_000);

  it("stops a file that takes too long", async () => {
    const big = makePdf(Array.from({ length: 300 }, (_, i) => Array.from({ length: 40 }, (_x, n) => `Line ${n} of page ${i} with a few words on it`)));
    expect(await trouble(readPdf(big, 1))).toBe("slow");
  });

  it("leaves the caller's bytes as they are, and reads several files at once", async () => {
    const bytes = makePdf([["A sentence that is long enough to be taken for real text."]]);
    const before = Buffer.from(bytes);
    const all = await Promise.all(Array.from({ length: 5 }, () => readPdf(bytes)));
    expect(all.every((p) => p.pages[0]![0] === "A sentence that is long enough to be taken for real text.")).toBe(true);
    expect(bytes.equals(before)).toBe(true);
  });

  it("reads a stored file once", async () => {
    let loads = 0;
    const load = async () => (loads++, makePdf([["A stored file with enough words in it to be read as text."]]));
    const [a, b] = await Promise.all([storedPdf("blobs/x/1", load), storedPdf("blobs/x/1", load)]);
    expect(a).toBe(b);
    expect(loads).toBe(1);
    const scan = await storedPdf("blobs/x/2", async () => makePdf([[]]));
    expect(scan).toBeInstanceOf(PdfError);
    await expect(storedPdf("blobs/x/3", () => Promise.reject(new Error("gone")))).rejects.toThrow("gone");
    // A file that could not be loaded is tried again the next time.
    expect(await storedPdf("blobs/x/3", load)).not.toBeInstanceOf(PdfError);
  });
});

describe("telling a PDF from a page", () => {
  it("goes by the type, and by the name when the type says nothing", () => {
    const u = (path: string) => new URL(`https://example.com${path}`);
    expect(isPdf("application/pdf", u("/a"))).toBe(true);
    expect(isPdf("application/pdf;charset=binary", u("/a"))).toBe(true);
    expect(isPdf("application/octet-stream", u("/report.PDF"))).toBe(true);
    expect(isPdf("application/octet-stream", u("/get?id=3"), 'attachment; filename="report.pdf"')).toBe(true);
    expect(isPdf("application/octet-stream", u("/setup.exe"))).toBe(false);
    expect(isPdf("text/html; charset=utf-8", u("/report.pdf"))).toBe(false);
  });
});
