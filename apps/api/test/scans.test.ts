import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { barsPdf } from "./bars-pdf";
import { db, initDb } from "../src/db";
import { ScanStop, copyScans, drawArgs, drawPage, dropScans, scanPages, scanProgress, scanTexts, startScan, stopScan, withStoredScans, type PageReader } from "../src/scans";

const until = async (done: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 200 && !(await done()); i++) await new Promise((r) => setTimeout(r, 50));
};
const settled = (key: string, pages: number[]) => async () => ["done", "idle"].includes(scanProgress(key, pages, await scanTexts(key), "ada").state);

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
    expect(scanProgress("blobs/a/1", pages, new Map(), "ada")).toMatchObject({ total: 3, done: 0 });
    expect(scanProgress("blobs/a/1", pages, new Map(), "ada").left).toBeGreaterThan(0);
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
    expect(scanProgress("blobs/s/1", [1, 2, 3], await scanTexts("blobs/s/1"), "ada")).toEqual({ total: 3, done: 2, state: "idle" });
  });

  it("leaves the text as somebody saw it when they go on with the pages so far", async () => {
    let go = () => {};
    const slow = new Promise<void>((r) => (go = r));
    let asked = 0;
    const read: PageReader = async () => (++asked === 2 && (await slow), `Page ${asked}`);
    const load = async () => barsPdf([1, 1, 1]);
    startScan("blobs/n/1", [1, 2, 3], "ada", load, read);
    await until(() => asked === 2);
    stopScan("blobs/n/1", "ada", true);
    // Wanted again while that page is still at the model: it is read anew, and not twice.
    startScan("blobs/n/1", [2, 3], "ada", load, read);
    go();
    await until(settled("blobs/n/1", [1, 2, 3]));
    expect([...(await scanTexts("blobs/n/1")).values()]).toEqual(["Page 1", "Page 3", "Page 4"]);
  });

  it("asks what is private on each page, also on those that were read before", async () => {
    const seen: string[] = [];
    const names = async (text: string) => (seen.push(text), [{ text, kind: "person" as const }]);
    const read: PageReader = async () => "Ann Example";
    startScan("blobs/w/1", [1], "ada", async () => barsPdf([1, 1]), read);
    await until(settled("blobs/w/1", [1]));
    expect((await scanPages("blobs/w/1")).named.size).toBe(0);
    startScan("blobs/w/1", [1, 2], "bob", async () => barsPdf([1, 0]), read, { names });
    await until(async () => (await scanPages("blobs/w/1")).named.size === 2);
    expect(seen).toEqual(["Ann Example"]);
    expect([...(await scanPages("blobs/w/1")).named]).toEqual([[1, [{ text: "Ann Example", kind: "person" }]], [2, []]]);
    await copyScans("blobs/w/1", "blobs/w/2");
    expect((await scanPages("blobs/w/2")).named.size).toBe(2);
  });

  it("says why it cannot go on, and tries again when asked", async () => {
    startScan("blobs/p/1", [1], "ada", async () => barsPdf([1]), () => Promise.reject(new ScanStop("blind")));
    await until(settled("blobs/p/1", [1]));
    expect(scanProgress("blobs/p/1", [1], new Map(), "ada")).toEqual({ total: 1, done: 0, state: "idle", problem: "blind" });
    // What stops one person, such as their choice of model, is not said to another.
    expect(scanProgress("blobs/p/1", [1], new Map(), "bob")).toEqual({ total: 1, done: 0, state: "idle" });
    // Nothing useful came back: that page is marked, so the file is finished all the same.
    startScan("blobs/p/1", [1], "ada", async () => barsPdf([1]), async () => null);
    await until(settled("blobs/p/1", [1]));
    expect(await scanTexts("blobs/p/1")).toEqual(new Map([[1, "[unreadable]"]]));
  });

  it("takes only so many files of one person at once, and the others still get their turn", async () => {
    let go = () => {};
    const wait = new Promise<void>((r) => (go = r));
    const begin = (n: number, who: string) => startScan(`blobs/m/${n}`, [1], who, async () => barsPdf([1]), async () => (await wait, "Text"), { draw: async () => Buffer.from("x") });
    const took = Array.from({ length: 30 }, (_, n) => begin(n, "ada"));
    expect(took.filter(Boolean)).toHaveLength(24);
    // Asking again for one in line is no other file.
    expect(begin(3, "ada")).toBe(true);
    expect(begin(29, "bob")).toBe(true);
    go();
    await until(async () => (await scanTexts("blobs/m/23")).size === 1 && (await scanTexts("blobs/m/29")).size === 1);
    expect(begin(25, "ada")).toBe(true);
    await until(async () => (await scanTexts("blobs/m/25")).size === 1);
  });
});
