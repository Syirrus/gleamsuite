import { describe, expect, it } from "vitest";
import { looksLikePdf, pdfExcerpt, pdfHasText, pdfParagraphs, pdfPiece, type PdfPiece } from "../src/pdf-text";

/** A line of text at a place, ten points high, about five points a letter. */
const at = (text: string, x: number, y: number, height = 10): PdfPiece => ({ text, x, y, width: text.length * height * 0.5, height });

describe("the text of a PDF page", () => {
  it("joins lines into paragraphs and begins a new one after a gap", () => {
    expect(pdfParagraphs([[at("The first line of a", 50, 700), at("paragraph ends here.", 50, 688), at("The second one stands apart.", 50, 660)]])).toEqual([["The first line of a paragraph ends here.", "The second one stands apart."]]);
  });

  it("joins a word that is split at a line's end, and keeps a hyphen the file uses itself", () => {
    const lines = [at("The impor-", 50, 700), at("tant long-term plan is a long-", 50, 688), at("term one.", 50, 676)];
    expect(pdfParagraphs([lines])[0]).toEqual(["The important long-term plan is a long-term one."]);
  });

  it("reads one column after the other, also when the file goes across both", () => {
    const left = Array.from({ length: 10 }, (_, i) => `left column line number ${i}`);
    const right = Array.from({ length: 10 }, (_, i) => `right column line number ${i}`);
    const across = left.flatMap((l, i) => [at(l, 50, 700 - i * 12), at(right[i]!, 320, 700 - i * 12)]);
    const [page] = pdfParagraphs([across]);
    const text = page!.join(" ");
    expect(text.indexOf("left column line number 9")).toBeLessThan(text.indexOf("right column line number 0"));
    expect(text).not.toContain("|");
  });

  it("keeps every number of a table in its own column when a cell is empty", () => {
    const row = (y: number, name: string, a: string, b: string) => [at(name, 50, y), ...(a ? [at(a, 200, y)] : []), ...(b ? [at(b, 300, y)] : [])];
    const page = [...row(700, "Region", "2024", "2025"), ...row(688, "North", "120", "140"), ...row(676, "South", "", "95"), ...row(664, "West", "80", ""), ...row(652, "East", "70", "75")];
    expect(pdfParagraphs([page])[0]).toEqual(["Region | 2024 | 2025", "North | 120 | 140", "South | | 95", "West | 80 |", "East | 70 | 75"]);
  });

  it("keeps raised numbers raised, so 10²⁰ is not read as 1020", () => {
    expect(pdfParagraphs([[at("It takes 10", 50, 700), { ...at("20", 105, 704, 7), width: 7 }, at("operations.", 116, 700)]])[0]).toEqual(["It takes 10²⁰ operations."]);
  });

  it("drops running titles and page numbers, but no figures", () => {
    const pages = Array.from({ length: 5 }, (_, i) => [
      at("Annual report 2025", 50, 800),
      at(`${["Sales grew", "Costs fell", "Staff stayed", "Stock rose", "Profit held"][i]} in this part of the year.`, 50, 700),
      at("Balance", 50, 100), at(`${1000 + i * 37}.50`, 300, 100),
      at(`${i + 1}`, 300, 60),
    ]);
    const out = pdfParagraphs(pages);
    expect(out[2]).toEqual(["Staff stayed in this part of the year.", "Balance | 1074.50"]);
  });

  it("lets a sentence run on over the page", () => {
    const pages = [[at("This sentence starts on the first page and", 50, 60)], [at("ends on the second.", 50, 700), at("Next.", 50, 660)]];
    expect(pdfParagraphs(pages)).toEqual([["This sentence starts on the first page and ends on the second."], ["Next."]]);
  });

  it("leaves out a stamp that runs up the margin", () => {
    expect(pdfParagraphs([[pdfPiece("arXiv:1706.03762", [0, 10, -10, 0, 20, 200], 100, 10), at("The real text.", 50, 700)]])[0]).toEqual(["The real text."]);
  });

  it("knows a scan from a file with text", () => {
    expect(pdfHasText({ pages: [[], [], ["Scanned by me"]] })).toBe(false);
    expect(pdfHasText({ pages: [["This page has a few real sentences on it, which is more than a scan has."]] })).toBe(true);
  });
});

describe("addresses of PDFs", () => {
  it("knows them by their name or folder", () => {
    for (const url of ["https://a.org/report.pdf", "https://a.org/Report.PDF?download=1#page=3", "https://arxiv.org/pdf/1706.03762"]) expect(looksLikePdf(url), url).toBe(true);
    for (const url of ["https://a.org/pdf/", "https://a.org/how-to-make-a-pdf", "https://a.org/?file=x.pdf", "nonsense"]) expect(looksLikePdf(url), url).toBe(false);
  });
});

describe("the parts of a long PDF", () => {
  const filler = (n: number) => Array.from({ length: n }, (_, i) => [`Page ${i + 1} is about the weather in the north and how it changed over the years in many small ways. `.repeat(6).trim()]);
  const pages = filler(40);
  pages[27] = ["The notice period for ending the contract is three months, counted from the first day of the next month."];

  it("gives all of a short one, with its pages marked", () => {
    expect(pdfExcerpt({ pages: [["One."], ["Two."]], total: 2 }, 500)).toEqual({ text: "[page 1]\nOne.\n[page 2]\nTwo.", cut: false });
  });

  it("finds the part that is asked for, far into the file, and gives the opening too", () => {
    const { text, cut } = pdfExcerpt({ pages, total: 40 }, 3000, "How long is the notice period of this contract?");
    expect(cut).toBe(true);
    expect(text.startsWith("[page 1]\n")).toBe(true);
    expect(text).toContain("[page 28]\nThe notice period for ending the contract is three months");
    expect(text.length).toBeLessThanOrEqual(3000);
  });

  it("takes the line beside the words that are asked for", () => {
    const book = filler(20);
    book[11] = ["Parental leave. " + "This chapter says how we deal with parental leave at our offices, for everyone. ".repeat(7).trim(), "Both of them receive nineteen weeks, of which eleven may be taken in part."];
    expect(pdfExcerpt({ pages: book, total: 20 }, 2200, "How much parental leave is there?").text).toContain("nineteen weeks");
  });

  it("begins at the beginning when nothing is asked, and stays within its size", () => {
    const { text } = pdfExcerpt({ pages, total: 40 }, 3000);
    expect(text).toContain("[page 2]");
    expect(text).not.toContain("[page 28]");
    expect(text.length).toBeLessThanOrEqual(3000);
  });

  it("copes with one endless paragraph", () => {
    const { text, cut } = pdfExcerpt({ pages: [["word ".repeat(5000)]], total: 1 }, 2000, "word");
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text.length).toBeGreaterThan(1000);
  });

  it("finds words in languages without spaces", () => {
    const jp = filler(20);
    jp[14] = ["契約の解約通知期間は三か月です。"];
    expect(pdfExcerpt({ pages: jp, total: 20 }, 2500, "解約通知はいつまで").text).toContain("三か月");
  });
});
