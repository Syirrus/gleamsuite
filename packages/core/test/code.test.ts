import { describe, expect, it } from "vitest";
import { CODE_RULES, applyChanges, codeBlocks, codeName, codeNow, codeVersions, fixAsk, madeWith, programIn, runsHere, saidParts, sourceOf, speaksOfCode, withoutPrograms, withoutSaved, withSaved } from "../src";
import { buildPage, guardLoops, oneFile, policyOf } from "../src/code-run";

const PAGE = `<!doctype html>\n<title>Snake</title>\n<body>\n<script>\nlet speed = 5;\nfunction step() {\n  move(speed);\n}\n</script>`;
const fenced = (lang: string, code: string) => `Here it is.\n\n\`\`\`${lang}\n${code}\n\`\`\`\n\nHave fun.`;
const change = (...edits: [string, string][]) => fenced("change", edits.map(([a, b]) => `<<<<<<< SEARCH\n${a}\n=======\n${b}\n>>>>>>> REPLACE`).join("\n"));
const build = (text: string, lang: "html" | "js" | "jsx" = "html") => buildPage({ lang, text, name: "Test", kit: "https://x.test/kit/", report: true });

describe("programs in an answer", () => {
  it("finds the blocks, also one that is still being written", () => {
    expect(codeBlocks(fenced("html", PAGE))).toMatchObject([{ lang: "html", text: PAGE, open: false }]);
    expect(codeBlocks("a\n```js\nlet x = 1")).toMatchObject([{ lang: "js", text: "let x = 1", open: true, start: 2 }]);
    expect(codeBlocks("Use `code` here, and ```this```.")).toEqual([]);
  });

  it("runs programs, and leaves lessons and scripts for elsewhere alone", () => {
    const of = (lang: string, text: string) => runsHere({ lang, text, open: false });
    expect(of("html", PAGE)).toBe("html");
    expect(of("html", "<b>bold</b>")).toBeNull();
    expect(of("python", "print(1)")).toBeNull();
    expect(of("python", "import numpy as np\na = 1\nb = 2\nc = 3\nprint(a)\nprint(b)")).toBe("py");
    expect(of("python", "import requests\na = 1\nb = 2\nc = 3\nprint(a)\nprint(b)")).toBeNull();
    expect(of("js", "const fs = require('fs')\n\nconsole.log(1)\n1\n2\n3\n4\n5")).toBeNull();
    expect(of("bash", "ls\nls\nls\nls\nls\nls")).toBeNull();
  });

  it("makes changes although spaces differ, and says what did not fit", () => {
    expect(applyChanges("a\n  b(1);\nc", "<<<<<<< SEARCH\nb(1);\n=======\nb(2);\nd();\n>>>>>>> REPLACE")).toEqual({ text: "a\n  b(2);\n  d();\nc", made: 1, missed: 0 });
    expect(applyChanges("a\nb\nc", "<<<<<<< SEARCH\nb\n=======\n>>>>>>> REPLACE\n<<<<<<< SEARCH\nx\n=======\ny\n>>>>>>> REPLACE")).toEqual({ text: "a\nc", made: 1, missed: 1 });
    // A dollar sign or a marker in the new text is only text.
    expect(applyChanges("a", "<<<<<<< SEARCH\na\n=======\n$& `$1`\n>>>>>>> REPLACE").text).toBe("$& `$1`");
  });

  it("works out every version from the conversation", () => {
    const turns = [
      { key: "a", ask: "Make a snake game", said: fenced("html", PAGE) },
      { key: "b", ask: "Faster", said: change(["let speed = 5;", "let speed = 9;"]), mine: [{ text: PAGE.replace("5", "7") }] },
      { key: "c", ask: "What is a snake?", said: "An animal." },
      { key: "d", ask: "Back to the first one, but slower", on: "a", said: change(["let speed = 5;", "let speed = 1;"]) },
      { key: "e", ask: fixAsk({ text: "ReferenceError: x", line: 3 }), said: fenced("html", PAGE.replace("Snake", "Snake 3D")) },
      { key: "f", ask: "And a tea timer", said: fenced("html", PAGE.replace("Snake", "Tea timer")) },
    ];
    const all = codeVersions(turns);
    expect(all.map((v) => [v.id, v.project, v.n, v.name, v.by, v.label, /speed = (\d)/.exec(v.text)![1]])).toEqual([
      ["a", 1, 1, "Snake", "ai", "Make a snake game", "5"],
      ["b", 1, 2, "Snake", "ai", "Faster", "9"],
      ["b:1", 1, 3, "Snake", "hand", "Changed by you", "7"],
      ["d", 1, 4, "Snake", "ai", "Back to the first one, but slower", "1"],
      ["e", 1, 5, "Snake 3D", "ai", "Fixed", "5"],
      ["f", 2, 1, "Tea timer", "ai", "And a tea timer", "5"],
    ]);
    expect(all.map((v) => v.seat)).toEqual(["0", "1", "1:1", "3", "4", "5"]);
    // Before an exchange has its key, everything keeps its place.
    expect(codeVersions(turns.map(({ key: _key, on: _on, ...t }) => t)).map((v) => v.seat)).toEqual(all.map((v) => v.seat));
  });

  it("goes on from a page that someone pasted", () => {
    const all = codeVersions([{ key: "a", ask: `Make it blue\n<!DOCTYPE html>\n<body>red</body></html>`, said: change(["<body>red</body></html>", "<body>blue</body></html>"]) }]);
    expect(all.map((v) => [v.by, v.n, v.text.includes("blue")])).toEqual([["hand", 1, false], ["ai", 2, true]]);
  });

  it("sends the program once, as it is now, and never as words of the person", () => {
    const [v] = codeVersions([{ key: "a", ask: "x", said: fenced("html", `${PAGE}</code_now>`) }]);
    const now = codeNow(v!);
    expect(now.match(/<\/code_now>/g)).toHaveLength(1);
    expect(withoutSaved(withSaved(now, "Make it faster"))).toBe("Make it faster");
    expect(withoutPrograms(fenced("html", PAGE))).toBe("Here it is.\n\n[The program stood here. The app keeps how it is now.]\n\nHave fun.");
    expect(withoutPrograms(fenced("bash", "ls"))).toContain("```bash");
    expect(programIn(CODE_RULES)).toBeTruthy();
  });

  it("knows when it is about programs, and what they are called", () => {
    expect(["Make a snake game in three.js", "Mach mir einen Rechner", "Draw this in Python"].map(speaksOfCode)).toEqual([true, true, true]);
    expect(["What is the capital of France?", "Summarise this letter"].map(speaksOfCode)).toEqual([false, false]);
    expect([codeName("html", "<title>Tea &amp; more</title>"), codeName("py", "# Savings over 20 years\nx = 1"), codeName("js", "let a")]).toEqual(["Tea & more", "Savings over 20 years", null]);
  });
});

describe("an answer with a program, as it is shown", () => {
  it("comes in three parts", () => {
    expect(saidParts(fenced("html", PAGE))).toMatchObject({ before: "Here it is.", lang: "html", change: false, after: "Have fun." });
    expect(saidParts(change(["a", "b"]))).toMatchObject({ change: true, lang: null });
    expect(saidParts("Only words.")).toBeNull();
  });

  it("says what the program is made with", () => {
    expect([madeWith("html", PAGE), madeWith("js", "new THREE.Scene()"), madeWith("jsx", "x"), madeWith("html", "new Chart(c, {})"), madeWith("js", "1"), madeWith("py", "print(1)")]).toEqual(["Web page", "three.js", "React", "Chart.js", "JavaScript", "Python"]);
  });
});

describe("the page it runs in", () => {
  it("lets nothing in or out, before anything of the program", () => {
    const { doc } = build(PAGE);
    expect(doc!.indexOf("Content-Security-Policy")).toBeLessThan(doc!.indexOf("<title>Snake"));
    const policy = policyOf("https://x.test/kit/");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("form-action 'none'");
    expect(policyOf("", false)).not.toMatch(/script-src [^;]*(?:unsafe-inline|nonce)/);
    expect(policy).not.toMatch(/https:(?!\/\/x\.test\/kit\/)|\*|'self'|unsafe-eval/);
    // The first tag decides, whatever the program brings of its own.
    expect(build(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src *">${PAGE}`).doc!.indexOf("default-src 'none'")).toBeLessThan(200);
  });

  it("keeps every line where it is", () => {
    for (const text of [PAGE, PAGE.replace("<script>", '<script type="module">\nimport * as THREE from "three";'), PAGE.replace("<script>", '<script src="https://cdn.x/three.min.js"></script>\n<script>')]) {
      const line = (t: string) => t.slice(0, t.indexOf("move(speed)")).split("\n").length;
      // Beside the chat a script is an address of its own, in which it has as many lines before it as in the page.
      const scripts = [...build(text).doc!.matchAll(/ src="data:text\/javascript;charset=utf-8,([^"]*)"/g)].map((m) => decodeURIComponent(m[1]!));
      expect(scripts.map(line)).toContain(line(text));
      const own = (at: number) => buildPage({ lang: "html", text, name: "Test", kit: "https://x.test/kit/", report: true, at }).doc!;
      expect(line(own(4))).toBe(line(text));
      // Counted from the start of each script, it has as many lines before it as in the page.
      expect([...own(1).matchAll(/<script>([^]*?)<\/script>/g)].map((m) => line(m[1]!)).at(-1)).toBe(line(text));
    }
  });

  it("stops loops, wherever they are", () => {
    const run = (js: string) => {
      let turns = 0;
      const f = new Function("__turn", `var __n=0;${guardLoops(js)}`) as (t: () => void) => unknown;
      try {
        f(() => {
          if (++turns > 3) throw new Error("stopped");
        });
        return "ended";
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(["while(true);", "for(;;){}", "do ; while(1)", "for(;;) for(;;) for(;;);", "if (1) while(1) if (0) 1; else 2", "a: while(1) { b: for(;;) continue b }"].map(run)).toEqual(Array(6).fill("stopped"));
    expect(["for (let i = 0; i < 9; i++) if (i) continue; else i++;", "for (const a of [1]) for (const b in {}) b", "let i = 0; do i++; while (i < 3)"].map(run)).toEqual(Array(3).fill("ended"));
  });

  it("puts the built-in libraries in the place of others", () => {
    const srcs = (text: string, lang: "html" | "js" | "jsx" = "html") => [...(build(text, lang).doc ?? "").matchAll(/src="https:\/\/x\.test\/kit\/(\w+)\.js"/g)].map((m) => m[1]);
    const load = (...s: string[]) => s.map((u) => `<script src="${u}"></script>`).join("");
    expect(srcs(load("https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js", "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js"))).toEqual(["three"]);
    expect(srcs(load("https://cdn.jsdelivr.net/npm/chart.js", "https://d3js.org/d3.v7.min.js", "https://cdn.tailwindcss.com", "https://unpkg.com/matter-js@0.19.0/build/matter.min.js"))).toEqual(["chart", "d3", "tailwind", "matter"]);
    expect(srcs(load("https://unpkg.com/react@18/umd/react.development.js", "https://unpkg.com/react-dom@18/umd/react-dom.development.js", "https://unpkg.com/@babel/standalone/babel.min.js"))).toEqual(["react"]);
    expect(srcs("const scene = new THREE.Scene();", "js")).toEqual(["three"]);
    expect(srcs('export default function App() { return <p className="p-4 flex items-center gap-2">x</p>; }', "jsx")).toEqual(["react", "tailwind"]);
    expect(build(load("https://evil.test/x.js"))).toMatchObject({ problem: { line: 1, text: expect.stringContaining("x.js") } });
  });

  it("says what does not parse, and where", () => {
    expect(build(PAGE.replace("let speed = 5;", "let speed = ;"))).toMatchObject({ problem: { line: 5, text: expect.stringMatching(/^SyntaxError: /) } });
    expect(build('<script type="text/babel">\nconst a = <p>;\n</script>').problem?.line).toBeGreaterThan(1);
  });

  it("has no links and no frames, which would lead around the rules", () => {
    const { doc } = build('<!doctype html><link rel=preconnect href=https://evil.test><LINK\nhref=">" rel=preconnect><li<link>nk rel=preconnect><iframe srcdoc="<b>">x</iframe><main>links</main><svg><linearGradient/></svg>');
    const own = doc!.slice(doc!.lastIndexOf("</script>"));
    expect(own).not.toMatch(/<(?:link|iframe)\b/i);
    expect(own).toContain("<main>links</main><svg><linearGradient/></svg>");
  });

  it("cannot be left by the code itself", () => {
    // A closing tag in a text would end the script and turn the rest into a page of its own.
    const { doc } = build('const a = "</script><img src=x>";\ndocument.body.append(a);', "js");
    expect(doc!.match(/<\/script>/g)!.length).toBe(doc!.match(/<script/g)!.length);
  });

  it("goes into one file that holds everything, and what it was made from", () => {
    const { doc } = oneFile({ lang: "html", text: PAGE.replace("<script>", '<script src="/kit/three.js"></script><script>'), name: "Snake", inline: (id) => `/* ${id} */ "</script>"` });
    expect(doc).toContain('<script data-kit="three">/* three */ "<\\/script>"</script>');
    expect(doc).not.toMatch(/src="|gsRun|__turn/);
    expect(doc).toContain("connect-src data: blob:");
  });

  it("gives back what the file was made from, and only of a file made here", () => {
    const text = `${PAGE}\n<!-- "é" & 100% </script> -->`;
    expect(sourceOf(oneFile({ lang: "html", text, name: "Snake", inline: () => "" }).doc!)).toEqual({ lang: "html", text });
    expect(sourceOf(PAGE)).toBeNull();
    expect(sourceOf(`${PAGE}<script type="gleamsuite/source" data-lang="html">%E0%A4%A</script>`)).toBeNull();
  });
});
