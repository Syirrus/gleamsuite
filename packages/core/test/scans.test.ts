import { describe, expect, it } from "vitest";
import { cleanScan, pageRanges, scannedPages, withScans } from "../src";

describe("scanned pages", () => {
  it("are the ones with no text of their own", () => {
    const text = "A page with a proper sentence on it.";
    expect(scannedPages({ pages: [[text], [], ["Page 3"], [text], ["12"]] })).toEqual([2, 3, 5]);
    expect(scannedPages({ pages: [[text]] })).toEqual([]);
  });

  it("take the places of the pictures once they are read", () => {
    const pdf = { pages: [["Typed."], [], []], total: 3 };
    expect(withScans(pdf, new Map([[2, "First line\n\nSecond line"], [3, ""]]))).toEqual({ pages: [["Typed."], ["First line", "Second line"], []], total: 3 });
  });

  it("are named in short", () => {
    expect(pageRanges([7, 1, 2, 3, 9, 10])).toBe("1-3, 7, 9-10");
    expect(pageRanges([])).toBe("");
  });
});

describe("a page the model wrote out", () => {
  it("has its tables as rows, with empty cells kept", () => {
    const raw = "# Miete\n\n| Posten | Betrag | Fällig |\n|---|---|:--|\n| Grundmiete | 1.137,50 € | 3. Werktag |\n| Heizung | | |\n\n**Summe** 1.513,65 €";
    expect(cleanScan(raw)).toBe("Miete\nPosten | Betrag | Fällig\nGrundmiete | 1.137,50 € | 3. Werktag\nHeizung | |\nSumme 1.513,65 €");
    expect(cleanScan("System\tMNLI\tQQP\nBERT\t86.7\t72.1")).toBe("System | MNLI | QQP\nBERT | 86.7 | 72.1");
  });

  it("loses only marks, never what they stand around", () => {
    expect(cleanScan("```text\nSee *Expenses* in Pub. 526.<br>5 * 3 * 2 = 30, file_name_2, #12, C#\n* a note\n```")).toBe("See Expenses in Pub. 526. 5 * 3 * 2 = 30, file_name_2, #12, C#\n* a note");
    // A line of dashes on a form is part of the page.
    expect(cleanScan("Signature\n-----------\nDate")).toBe("Signature\n-----------\nDate");
  });

  it("can be empty, or an excuse instead of a page", () => {
    expect(cleanScan("[blank]")).toBe("");
    expect(cleanScan("  ")).toBe("");
    expect(cleanScan("I'm sorry, but I cannot read the text in this image.")).toBeNull();
    // Someone else's words on the page are not the model's excuse.
    expect(cleanScan("Dear Ann, I'm sorry that I cannot come on Friday. Tobias")).toContain("Tobias");
  });

  it("is cut where the model began to repeat itself", () => {
    const loop = `Name | Amount\nRent | 900\n${"Total | 0\nVAT | 0\n".repeat(200)}`;
    expect(cleanScan(loop, true)).toBe("Name | Amount\nRent | 900\nTotal | 0\nVAT | 0\n[unreadable]");
    // Only when it had to be stopped: a form may well have the same line many times.
    expect(cleanScan("Yes | No\n".repeat(8))!.split("\n")).toHaveLength(8);
  });
});
