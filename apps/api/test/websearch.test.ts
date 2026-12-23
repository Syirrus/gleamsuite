import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { searchWeb } from "../src/websearch";

describe("dates of search results", () => {
  let server: Server;
  let url = "";
  const results = [
    { url: "https://a.example/", title: "Iso", content: "x", publishedDate: "2026-11-05T08:30:00", pubdate: "2026-11-05 08:30:00+0000" },
    { url: "https://b.example/", title: "Only pubdate", content: "x", publishedDate: null, pubdate: "2025-02-01 00:00:00+0000" },
    { url: "https://c.example/", title: "None", content: "x", publishedDate: null },
    { url: "https://d.example/", title: "Not a date", content: "x", publishedDate: "yesterday" },
    { url: "https://e.example/", title: "Far ahead", content: "x", publishedDate: "2999-01-01T00:00:00" },
    { url: "https://f.example/", title: "No such month", content: "x", publishedDate: "2026-99-01" },
  ];
  beforeAll(async () => {
    server = createServer((_req, res) => res.setHeader("content-type", "application/json").end(JSON.stringify({ results })));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  it("keeps the day a page was published, and leaves out what is not one", async () => {
    const found = await searchWeb(url, "anything", undefined, 10);
    expect(found.map((r) => r.date)).toEqual(["2026-11-05", "2025-02-01", undefined, undefined, undefined, undefined]);
  });
});
