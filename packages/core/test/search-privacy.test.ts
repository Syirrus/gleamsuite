import { describe, expect, it } from "vitest";
import { searchLeaks } from "../src/search-privacy";

const BUDGET = "Budget 2026\n\nOur client Acme Corp expects revenue of 4,250,000 in the third quarter. Contact Dana Whitfield on 555-0142.\nThe new plant opens in the spring.";
const SHEET = 'Sheet "Week" (3 rows with content)\n1: Day | High | Low\n2: Monday | 71 | 44\n3: Tuesday | 73 | 46';

describe("searches that would carry file details", () => {
  it("catches names, amounts and phone numbers from the file", () => {
    expect(searchLeaks("Acme Corp revenue forecast", BUDGET, "How does our forecast compare?")).toEqual(["Acme", "Corp"]);
    expect(searchLeaks("company revenue 4,250,000 third quarter", BUDGET, "")).toContain("4,250,000");
    expect(searchLeaks("who is 555-0142", BUDGET, "")).toContain("555-0142");
    expect(searchLeaks("Dana Whitfield", BUDGET, "")).toEqual(["Dana", "Whitfield"]);
  });

  it("catches names in a table's cells, but not its headings", () => {
    const makers = 'Sheet "Makers" (3 rows with content)\n1: Company | Country | Notes\n2: Toyota | Japan | Industry consensus\n3: QuantumScape | United States | Samples';
    expect(searchLeaks("Toyota solid-state battery latest news", makers, "Find news about the first company listed")).toEqual(["Toyota"]);
    expect(searchLeaks("solid-state battery industry news 2026", makers, "")).toEqual([]);
    expect(searchLeaks("QuantumScape news United States", makers, "")).toEqual(["QuantumScape", "United", "States"]);
  });

  it("catches wording copied from the file", () => {
    expect(searchLeaks("the new plant opens in the spring", BUDGET, "")).toContain("the new plant opens");
  });

  it("lets general searches through", () => {
    expect(searchLeaks("average revenue growth manufacturing 2026", BUDGET, "")).toEqual([]);
    expect(searchLeaks("Tucson weather December 2025 daily high low", SHEET, "")).toEqual([]);
    expect(searchLeaks("record high temperature Tucson", SHEET, "")).toEqual([]);
  });

  it("never counts what the user said themselves", () => {
    expect(searchLeaks("Acme Corp revenue forecast", BUDGET, "Look up Acme Corp's competitors")).toEqual([]);
  });

  it("passes over short numbers, years and table cells", () => {
    expect(searchLeaks("71 degrees in 2026 on Monday", SHEET + "\n2026", "")).toEqual([]);
  });

  it("does not take a long file's everyday words for names, but keeps the names", () => {
    const body = "The deduction for this year is set by the law, and a deduction of last year may be carried over by Mark Hollis. ".repeat(12);
    const file = `Chapter on the Deduction in a Year\n${body}\nPlease mark the box. You may mark it twice.`;
    expect(searchLeaks("deduction rules each year", file, "")).toEqual([]);
    expect(searchLeaks("Mark Hollis tax adviser", file, "")).toEqual(["Mark", "Hollis"]);
  });

  it("keeps folders of one's own in, and lets what every system has out", () => {
    const notes = "# Restic\n\nList with:\n\nsudo restic -r /mnt/tank/backup snapshots\n\nThe settings are in /etc/nginx/nginx.conf.\n\n> **Caddy** is not used.";
    expect(searchLeaks("sudo restic -r /mnt/tank/backup snapshots", notes, "")).toEqual(["mnt/tank/backup"]);
    expect(searchLeaks("sudo restic -r /mnt/tank/backup snapshots", notes, "What is in /mnt/tank/backup?")).toEqual([]);
    expect(searchLeaks("restic list snapshots documentation", notes, "")).toEqual([]);
    expect(searchLeaks("nginx /etc/nginx/nginx.conf caddy", notes, "")).toEqual([]);
  });
});
