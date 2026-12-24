import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, initDb } from "../src/db";
import { ScanStop, copyScans, drawArgs, drawPage, dropScans, scanProgress, scanTexts, startScan, stopScan, withStoredScans, type PageReader } from "../src/scans";

/** A PDF whose pages have black bars on them, as many as given, and no text. */
function barsPdf(bars: number[]): Buffer {
  const kids = bars.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${bars.length} >>`];
  bars.forEach((n, i) => {
    const stream = Array.from({ length: n }, (_, b) => `60 ${700 - b * 40} 400 12 re f`).join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${4 + i * 2} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return start;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const until = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 200 && !(await done()); i++) await new Promise((r) => setTimeout(r, 50));
};
const settled = (key: string, pages: number[]) => async () => ["done", "idle"].includes(scanProgress(key, pages, await scanTexts(key)).state);

beforeAll(initDb);
afterAll(() => db.query("delete from scan_pages"));

describe("drawing a page", () => {
  it("gives a picture, and knows an empty page and one that is not there", async () => {
    const pdf = barsPdf([3, 0]);
    const [page, blank, none, broken] = await Promise.all([drawPage(pdf, 1), drawPage(pdf, 2), drawPage(pdf, 3), drawPage(Buffer.from("%PDF-1.4 nonsense"), 1)]);
    expect(Buffer.isBuffer(page) && page.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    expect([blank, none, broken]).toEqual(["blank", null, null]);
  });

  it("happens where no other files can be opened and nothing else started", () => {
    const run = (code: string) => spawnSync(process.execPath, [...drawArgs(), "-e", code], { env: {}, encoding: "utf8" });
    expect(run("1").status).toBe(0);
    for (const code of [`require("fs").readFileSync(${JSON.stringify(fileURLToPath(import.meta.url))})`, `require("fs").writeFileSync("/tmp/x", "")`, `require("child_process").execSync("ls")`]) {
      expect(run(code).stderr, code).toContain("ERR_ACCESS_DENIED");
    }
  });
});

describe("reading scans", () => {
  it("reads every page once, without asking the model about empty ones", async () => {
    const pages = [1, 2, 3];
    let asked = 0;
    const read: PageReader = async () => `Page read ${++asked}`;
    startScan("blobs/a/1", pages, "ada", async () => barsPdf([2, 0, 4]), read);
    startScan("blobs/a/1", pages, "bob", async () => barsPdf([1]), read);
    expect(scanProgress("blobs/a/1", pages, new Map())).toMatchObject({ total: 3, done: 0 });
    expect(scanProgress("blobs/a/1", pages, new Map()).left).toBeGreaterThan(0);
    await until(settled("blobs/a/1", pages));
    const { pdf } = await withStoredScans("blobs/a/1", { pages: [[], [], []], total: 3 });
    expect(pdf.pages).toEqual([["Page read 1"], [], ["Page read 2"]]);
    expect(asked).toBe(2);
    await copyScans("blobs/a/1", "blobs/copy/1");
    await dropScans(["blobs/a/1"]);
    expect((await scanTexts("blobs/a/1")).size).toBe(0);
    expect((await scanTexts("blobs/copy/1")).size).toBe(3);
  });

  it("takes files in turns, so a short one does not wait for a long one", async () => {
    const order: string[] = [];
    const reader = (name: string): PageReader => async () => (order.push(name), name);
    startScan("blobs/long/1", [1, 2, 3], "ada", async () => barsPdf([1, 1, 1]), reader("long"));
    startScan("blobs/short/1", [1], "bob", async () => barsPdf([1]), reader("short"));
    await until(settled("blobs/long/1", [1, 2, 3]));
    expect(order).toEqual(["long", "short", "long", "long"]);
  });

  it("stops when nobody needs it any more, and keeps what was read", async () => {
    let asked = 0;
    startScan("blobs/s/1", [1, 2, 3], "ada", async () => barsPdf([1, 1, 1]), async () => {
      asked++;
      stopScan("blobs/s/1", "someone else");
      if (asked === 2) stopScan("blobs/s/1", "ada");
      return "Text";
    });
    await until(settled("blobs/s/1", [1, 2, 3]));
    await until(async () => (await scanTexts("blobs/s/1")).size === 2);
    expect(scanProgress("blobs/s/1", [1, 2, 3], await scanTexts("blobs/s/1"))).toEqual({ total: 3, done: 2, state: "idle" });
  });

  it("says why it cannot go on, and tries again when asked", async () => {
    startScan("blobs/p/1", [1], "ada", async () => barsPdf([1]), () => Promise.reject(new ScanStop("blind")));
    await until(settled("blobs/p/1", [1]));
    expect(scanProgress("blobs/p/1", [1], new Map())).toEqual({ total: 1, done: 0, state: "idle", problem: "blind" });
    // Nothing useful came back: that page is marked, so the file is finished all the same.
    startScan("blobs/p/1", [1], "ada", async () => barsPdf([1]), async () => null);
    await until(settled("blobs/p/1", [1]));
    expect(await scanTexts("blobs/p/1")).toEqual(new Map([[1, "[unreadable]"]]));
  });
});
