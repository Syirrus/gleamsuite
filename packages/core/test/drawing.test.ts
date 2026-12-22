import { describe, expect, it } from "vitest";
import { agentTools, cleanDrawing, drawingUrl, fitDrawing, isReadTool } from "../src";

const wrap = (inside: string, attrs = 'viewBox="0 0 400 300"') => `<svg ${attrs}>${inside}</svg>`;
const DOT = '<circle cx="5" cy="5" r="4" fill="red"/>';

describe("cleaning a drawing", () => {
  it("keeps shapes, groups and gradients, and gives the file a size", () => {
    const d = cleanDrawing(
      wrap(`<defs><linearGradient id="g"><stop offset="0%" stop-color="#fff"/><stop offset="1" stop-color="rgb(1, 2, 3)"/></linearGradient></defs>
        <g transform="translate(10 20) rotate(-5)"><path d="M0,0 C1 2 3 4 5 6Z" fill="url(#g)" stroke-width="2px"/></g><text x="4" y="5">Tom &amp; Jerry</text>`),
    );
    expect(d.svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 400 300" width="1024" height="768">/);
    expect(d.svg).toContain('<path d="M0,0 C1 2 3 4 5 6Z" fill="url(#g)" stroke-width="2"/>');
    expect(d.svg).toContain('<linearGradient id="g">');
    expect(d.svg).toContain("Tom &amp; Jerry");
    expect([d.width, d.height]).toEqual([1024, 768]);
  });

  it("leaves out everything that could run or fetch something", () => {
    const { svg } = cleanDrawing(
      wrap(
        `<script>alert(1)</script><script href="https://x.test/a.js"/>
        <style>@import url(https://x.test/a.css); .a{fill:url(https://x.test/b)} .b{fill:green}</style>
        <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/><circle r="9"/></body></foreignObject>
        <image href="https://x.test/p.png"/><iframe src="https://x.test"></iframe>
        <a href="javascript:alert(1)"><rect class="a b" width="5" height="5" onclick="alert(1)" style="background:url(https://x.test/c)"/></a>
        <use href="https://x.test/d.svg#a"/><use xlink:href="data:image/svg+xml,x"/>
        <rect width="1" height="1" fill="url(https://x.test/e)" filter="url(#f)"><animate attributeName="href" to="javascript:alert(1)"/><set attributeName="x"/></rect>
        ${DOT}`,
        'viewBox="0 0 10 10" onload="alert(1)" xmlns:xlink="http://www.w3.org/1999/xlink"',
      ),
    );
    expect(svg).not.toMatch(/script|x\.test|on\w+=|javascript|foreignObject|<image|iframe|animate|<set|<use|style|class|filter|<a[ >]|r="9"/i);
    expect(svg).toContain('fill="green"');
    expect(svg.match(/https?:/g)).toEqual(["http:"]);
  });

  it("cannot be broken out of through attribute values or text", () => {
    const { svg } = cleanDrawing(
      wrap(`<text x="1" font-family="a&quot; onload=&quot;alert(1)">&lt;script&gt;alert(1)&lt;/script&gt;</text><path d="M0 0&quot;/&gt;&lt;script&gt;"/><g id='a"><script>'>${DOT}</g>`),
    );
    expect(svg).not.toContain("<script");
    expect(svg).not.toMatch(/ onload=/);
    expect(svg).toContain("&lt;script&gt;");
  });

  it("does not let copies of copies multiply", () => {
    const levels = Array.from({ length: 12 }, (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`).join("");
    const { svg } = cleanDrawing(wrap(`<defs><g id="l0">${DOT}</g>${levels}</defs><use href="#l12"/><use href="#l0" x="3"/>`));
    expect(svg).toContain('<use x="3" href="#l0"/>');
    expect(svg).not.toContain('href="#l12"');
  });

  it("forgives the slips small models make", () => {
    expect(cleanDrawing(`Here it is:\n\`\`\`svg\n${wrap(DOT)}\n\`\`\``).svg).toContain("<circle");
    expect(cleanDrawing(`<svg viewBox=\\"0 0 10 10\\">\\n<circle cx=\\"5\\" cy=\\"5\\" r=\\"4\\"/></svg>`).svg).toContain('<circle cx="5"');
    expect(cleanDrawing('<svg viewBox="0 0 10 10"><g><circle r="4"><rect width="2" height="2"/>').svg).toMatch(/<g><circle r="4"><rect width="2" height="2"\/><\/circle><\/g><\/svg>$/);
    expect(cleanDrawing(wrap(DOT, 'width="200px" height="100"')).svg).toContain('viewBox="0 0 200 100"');
    expect(cleanDrawing(wrap('<lineargradient id="a"/><rect width="1" height="1" style="fill: url(#a); stroke: red"/>')).svg).toContain('fill="url(#a)" stroke="red"');
  });

  it("says what is wrong when a drawing cannot be used", () => {
    expect(() => cleanDrawing("")).toThrow(/empty/);
    expect(() => cleanDrawing("a cat")).toThrow(/starts with <svg/);
    expect(() => cleanDrawing("<svg><circle r='1'/></svg>")).toThrow(/viewBox/);
    expect(() => cleanDrawing(wrap(DOT, 'viewBox="0 0 0 10"'))).toThrow(/sensible/);
    expect(() => cleanDrawing(wrap("<defs><circle r='1'/></defs>"))).toThrow(/no shapes/);
    expect(() => cleanDrawing(wrap('<circle r="1" fill="url(#gone)"/>'))).toThrow(/#gone/);
    expect(() => cleanDrawing(wrap(DOT.repeat(5000)))).toThrow(/too|more/);
  });

  it("stays quick on hostile input", () => {
    const t = Date.now();
    for (const s of ["<svg viewBox='0 0 1 1'>" + "<".repeat(50_000), "<svg " + "a=".repeat(25_000) + ">", "<svg viewBox='0 0 1 1'><style>" + "{".repeat(50_000), "<svg viewBox='0 0 1 1'>" + "<script>".repeat(6_000)]) {
      expect(() => cleanDrawing(s)).toThrow();
    }
    expect(Date.now() - t).toBeLessThan(1500);
  });

  it("fits a box keeping its shape, and shows before it is stored", () => {
    expect(fitDrawing({ width: 1024, height: 512 }, { x: 60, y: 130, w: 400, h: 340 })).toEqual({ x: 60, y: 200, w: 400, h: 200 });
    expect(drawingUrl(cleanDrawing(wrap(DOT)))).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
  });
});

describe("the drawing tools", () => {
  it("are offered in every editor, also in simple mode, but not in Drive", () => {
    const names = (m: Parameters<typeof agentTools>[0], simple = false) => (agentTools(m, simple) ?? []).map((t) => t.name);
    for (const m of ["docs", "sheets", "slides"] as const) {
      expect(names(m)).toEqual(expect.arrayContaining(["add_drawing", "read_drawing"]));
      expect(names(m, true)).toContain("add_drawing");
    }
    expect(names("drive")).not.toContain("add_drawing");
    expect(isReadTool("read_drawing")).toBe(true);
    expect(isReadTool("add_drawing")).toBe(false);
  });
});
