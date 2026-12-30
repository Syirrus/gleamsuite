import { describe, expect, it } from "vitest";
import { hushed, lockPage, pagePolicy, scriptsIn } from "../src/page-lock";

/** What is left when the scripts, which are addresses now, are taken out. */
const markup = (html: string) => lockPage(html).replace(/<script[^>]*src="data:[^"]*"><\/script>/g, "");

describe("pages that anyone may have written", () => {
  it("come behind the script that locks them in, with their own scripts as addresses", () => {
    const out = lockPage(`<!doctype html><title>x</title><script defer type="module">a("<b>")</script><script src="/kit/three.js"></script>`);
    expect(out).toMatch(/^<!doctype html><script crossorigin src="data:text\/javascript[^"]*RTCPeerConnection[^"]*"><\/script><title>x/);
    expect(out).toContain(`<script type="module" crossorigin src="data:text/javascript;charset=utf-8,a(%22%3Cb%3E%22)"></script>`);
    expect(out).toContain(`<script src="/kit/three.js"></script>`);
    expect(pagePolicy("https://x.test/kit/")).not.toMatch(/script-src [^;]*(?:unsafe-inline|nonce|blob)/);
  });

  it("keep no link and no frame, wherever a browser might find one", () => {
    const link = `<link rel=preconnect href=//x.test>`;
    for (const html of [
      link,
      `<svg><script><p>${link}</script></svg>`,
      `<b title="<script>">${link}<i title="</script>">`,
      `<svg><title><p>${link}</title></svg>`,
      `<script><!--<script></script><textarea></script>--></script>${link}`,
      `<!-->${link}-->`,
      `<script type="text/x"><p>${link}</script>`,
      `<script <link rel=x>${link}</script>`,
      `<LINK/rel=preconnect href=x><iframe srcdoc="<script>1</script>">`,
      `<script src=x>${link}</script >`,
      `<script>${link}`,
    ])
      expect(markup(html), html).not.toMatch(/<(?:link|iframe)/i);
  });

  it("keep their text, their data and their lines", () => {
    expect(markup(`<p>é ✓</p><script type="application/json">{"a":"</b>"}</script>`)).toContain(`<p>é ✓</p><script type="application/json">{"a":"</b>"}</script>`);
    expect(hushed("a<!-- <script>\n -->b<!-- c")).toBe(`a${" ".repeat(13)}\n${" ".repeat(4)}b<!-- c`);
    expect([...scriptsIn("<scripts><script a>1</SCRIPT x><script>2")].map((m) => [m.index, m[1], m[2]])).toEqual([[9, " a", "1"]]);
  });

  it("are read once, however they are made", () => {
    const most = 5_000_000;
    for (const part of ["<script>", "<script ", "<!--", "<link '", "<link \"x", "</script", "<iframe", "<script>x</script ", "<script></script>", "\n", "<script type "]) {
      const from = performance.now();
      lockPage(part.repeat(Math.floor(most / part.length)));
      expect(performance.now() - from, part).toBeLessThan(5_000);
    }
  }, 60_000);
});
