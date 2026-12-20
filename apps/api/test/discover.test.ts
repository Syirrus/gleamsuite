import { describe, expect, it } from "vitest";
import { newSites } from "../src/websearch";

const r = (url: string) => ({ title: url, url, snippet: "" });

describe("Discover keeps what the big engines missed", () => {
  const main = [r("https://en.wikipedia.org/wiki/Sourdough"), r("https://www.kingarthurbaking.com/recipes/starter")];

  it("drops sites the mainstream search already returned, with or without www", () => {
    const kept = newSites([r("https://en.wikipedia.org/wiki/Bread"), r("https://kingarthurbaking.com/blog"), r("https://grimgrains.com/site/home")], main, 5);
    expect(kept.map((k) => k.url)).toEqual(["https://grimgrains.com/site/home"]);
    expect(kept[0]!.discovered).toBe(true);
  });

  it("leaves out sites nearly everyone knows, even when the usual search missed them", () => {
    const kept = newSites([r("https://en.wikipedia.org/wiki/Bread"), r("https://www.nytimes.com/wirecutter/x"), r("https://m.youtube.com/watch"), r("https://hunterirving.com/blog")], [], 5);
    expect(kept.map((k) => k.url)).toEqual(["https://hunterirving.com/blog"]);
  });

  it("keeps one page per site and stops at the limit", () => {
    const kept = newSites([r("https://a.example/1"), r("https://a.example/2"), r("https://b.example/"), r("https://c.example/")], [], 2);
    expect(kept.map((k) => k.url)).toEqual(["https://a.example/1", "https://b.example/"]);
  });
});
