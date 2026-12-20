import { describe, expect, it } from "vitest";
import { MAX_WEB_PAGES, MAX_WEB_SEARCHES, PAGE_CHARS, agentTools, searchAllowance } from "../src";

describe("search depth", () => {
  it("keeps the usual allowance by default and on a large model", () => {
    expect(searchAllowance(undefined)).toEqual({ searches: 3, pages: 3, chars: 5000 });
    expect(searchAllowance("standard", 100_000)).toEqual({ searches: 3, pages: 3, chars: 5000 });
    expect(searchAllowance("deep", 100_000)).toEqual({ searches: 6, pages: 4, chars: 6000 });
  });

  it("shrinks to fit a small context, but never to nothing", () => {
    const small = searchAllowance("deep", 8_000);
    expect(small.searches * ((small.pages * small.chars) / 4 + 300)).toBeLessThanOrEqual(4_000);
    expect(small.searches).toBeGreaterThanOrEqual(1);
    expect(searchAllowance("standard", 1_000)).toEqual({ searches: 1, pages: 1, chars: 2000 });
  });

  it("never goes past the limits requests are checked against", () => {
    for (const d of ["quick", "standard", "deep", "nonsense"]) {
      const a = searchAllowance(d);
      expect(a.searches).toBeLessThanOrEqual(MAX_WEB_SEARCHES);
      expect(a.pages).toBeLessThanOrEqual(MAX_WEB_PAGES);
      expect(a.chars).toBeLessThanOrEqual(PAGE_CHARS);
    }
  });

  it("tells the model its own allowance", () => {
    const tool = agentTools("drive", false, true, searchAllowance("deep"))!.find((t) => t.name === "search_web")!;
    expect(tool.description).toContain("at most 6 times");
    expect(tool.description).toContain("top 4 pages");
  });
});
