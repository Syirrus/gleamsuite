import { describe, expect, it } from "vitest";
import { markdownToHtml } from "../src/index";

/*
 * What a model writes may be steered by a page it read. If an answer could show a picture, its address could carry
 * something from the conversation to whoever runs that page, without a click.
 */
describe("an answer loads nothing by itself", () => {
  const tries = [
    "![a](https://other.example/x.png?d=secret)",
    "![a](https://other.example/x(1).png)",
    "![a][r]\n\n[r]: https://other.example/x.png",
    "[![a](https://other.example/x.png)](https://site.example)",
    "- ![a](//other.example/x.png)\n\n> ![b](https://other.example/y.png)",
    "| a |\n|---|\n| ![a](http://other.example/x.png) |",
    "# ![a](https://other.example/x.png)",
    '<img src="https://other.example/x.png">',
    '<svg onload="fetch(1)"></svg><iframe src="https://other.example"></iframe><script>fetch(1)</script>',
    '<p style="background:url(https://other.example/x.png)">a</p>',
    '**<img src=x onerror="fetch(1)">** `<img src=x>`',
    "```\n<img src=x>\n```",
  ];
  it.each(tries)("%s", (text) => {
    const html = markdownToHtml(text);
    expect(html).not.toMatch(/<\s*(img|svg|iframe|script|video|audio|object|embed|link|style|form|input\s[^>]*src)\b/i);
    expect(html).not.toMatch(/<[^>]*\s(src|srcset|style|on\w+)\s*=/i);
  });
  it("and a link runs no script", () => {
    for (const to of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x"]) expect(markdownToHtml(`[a](${to})`)).not.toMatch(/href="\s*(javascript|data|vbscript):/i);
  });
});

it("links to a place in the app only when it is one", () => {
  expect(markdownToHtml("[a](/m/c/abc)")).toContain('href="/m/c/abc"');
  for (const url of ["//other.example/x", "/\\other.example/x"]) expect(markdownToHtml(`[a](${url})`)).not.toContain("href");
});
