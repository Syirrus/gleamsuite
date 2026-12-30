/*
 * Puts the libraries that a project in Re:Search or an HTML page may use into public/kit, each as one plain script that
 * sets a global. They come from the packages in package-lock.json, so nothing is loaded from anyone else's server.
 * Runs before `dev` and `build`. With --python the libraries for Python are loaded as well: see python.mjs.
 */
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { putPython } from "./python.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../public/kit");
const require = createRequire(import.meta.url);
const find = (file) => require.resolve(file);

/** The folder of a package, also of one that does not let its package.json be asked for. */
async function packageOf(name) {
  for (let dir = path.dirname(find(name)); ; dir = path.dirname(dir)) {
    const about = await readFile(path.join(dir, "package.json"), "utf8").then(JSON.parse, () => null);
    if (about?.name === name) return { dir, version: about.version, license: about.license };
    if (dir === path.dirname(dir)) throw new Error(`${name} is not installed`);
  }
}
/** What the program that uses these files knows of them, from one place. */
async function fromCore(file) {
  const { outputFiles } = await build({ entryPoints: [path.join(here, "../../../packages/core/src", file)], bundle: true, write: false, format: "esm", logLevel: "warning" });
  return import(`data:text/javascript,${encodeURIComponent(outputFiles[0].text)}`);
}
const banner = async (...names) => `/*! ${(await Promise.all(names.map(async (n) => { const p = await packageOf(n); return `${n} ${p.version} (${p.license})`; }))).join(", ")} */`;

/** Written by hand, because each sets the global that code for a browser expects. */
const MADE = {
  three: {
    from: ["three"],
    code: `
      import * as THREE from "three";
      import { OrbitControls } from "three/addons/controls/OrbitControls.js";
      import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
      import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
      import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
      import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
      import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
      import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
      // Of the soft shadows that older code asks for, only a warning is left.
      window.THREE = { ...THREE, PCFSoftShadowMap: THREE.PCFShadowMap, OrbitControls, PointerLockControls, RoundedBoxGeometry, EffectComposer, RenderPass, UnrealBloomPass, OutputPass };
    `,
  },
  react: {
    from: ["react", "react-dom"],
    code: `
      import * as React from "react";
      import * as DOM from "react-dom";
      import * as Client from "react-dom/client";
      window.React = { ...React };
      window.ReactDOM = { ...DOM, ...Client };
    `,
  },
  d3: { from: ["d3"], code: `import * as d3 from "d3"; window.d3 = { ...d3 };` },
  matter: { from: ["matter-js"], code: `import Matter from "matter-js"; window.Matter = Matter;` },
};
/** Ready as they are. */
const PLAIN = { chart: ["chart.js", "dist/chart.umd.min.js"], tailwind: ["@tailwindcss/browser", "dist/index.global.js"] };

await mkdir(out, { recursive: true });
await Promise.all([
  copyFile(path.join(here, "frame.html"), path.join(out, "frame.html")),
  cp(path.join(here, "starts"), path.join(out, "starts"), { recursive: true }),
  ...Object.entries(MADE).map(async ([name, { from, code }]) =>
    build({
      stdin: { contents: code, resolveDir: here, loader: "js" },
      outfile: path.join(out, `${name}.js`),
      bundle: true, minify: true, format: "iife", target: "es2022", legalComments: "none", logLevel: "warning",
      define: { "process.env.NODE_ENV": '"production"' },
      banner: { js: await banner(...from) },
    }),
  ),
  ...Object.entries(PLAIN).map(async ([name, [pack, file]]) => {
    const code = await readFile(path.join((await packageOf(pack)).dir, file), "utf8");
    // The list of its lines, for a debugger, is not shipped.
    await writeFile(path.join(out, `${name}.js`), `${await banner(pack)}\n${code.replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, "\n")}`);
  }),
]);
const { PYTHON_PACKAGES, PYTHON_VERSION } = await fromCore("code-python.ts");
const { dir: pack, version } = await packageOf("pyodide");
if (version !== PYTHON_VERSION) throw new Error(`packages/core/src/code-python.ts expects pyodide ${PYTHON_VERSION}, and ${version} is installed`);
await putPython(path.join(out, "python"), { pack, libraries: PYTHON_PACKAGES, load: process.argv.includes("--python") });
