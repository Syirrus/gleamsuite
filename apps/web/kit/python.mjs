/*
 * Puts Python for the programs of Re:Search into public/kit/python: see packages/core/src/code-python.ts. Python itself
 * comes with the npm package "pyodide". The libraries for it are in none, so they come from the release of the same
 * version, and only as they stand in the list the package brings: each is checked against its sum there.
 */
/* global AbortSignal, Buffer, URL, console, fetch, setTimeout */
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const BACK = 3;
const from = (version) => process.env.PYODIDE_FILES ?? `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;
const sum = (data) => createHash("sha256").update(data).digest("hex");

async function get(url) {
  for (let turn = 1; ; turn++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (turn === BACK) throw new Error(`${url} could not be loaded: ${err.cause?.message ?? err.message}`, { cause: err });
      await new Promise((go) => setTimeout(go, turn * 2_000));
    }
  }
}

/** `libraries` are loaded only when asked for. Without them, those that are there already are kept. */
export async function putPython(to, { pack, libraries, load }) {
  const { version } = JSON.parse(await readFile(path.join(pack, "package.json"), "utf8"));
  const out = path.join(to, version);
  await mkdir(out, { recursive: true });
  for (const old of await readdir(to)) if (old !== version) await rm(path.join(to, old), { recursive: true });
  await Promise.all(["pyodide.asm.wasm", "python_stdlib.zip"].map((f) => copyFile(path.join(pack, f), path.join(out, f))));
  for (const f of ["pyodide.mjs", "pyodide.asm.mjs"]) await writeFile(path.join(out, f), (await readFile(path.join(pack, f), "utf8")).replace(/\n?\/\/# sourceMappingURL=\S+\s*$/, "\n"));

  const list = JSON.parse(await readFile(path.join(pack, "pyodide-lock.json"), "utf8"));
  const wanted = new Set();
  const want = (name) => {
    if (!list.packages[name]) throw new Error(`Python ${version} has no "${name}"`);
    if (!wanted.has(name)) [name, ...list.packages[name].depends].forEach((n, i) => (i ? want(n) : wanted.add(n)));
  };
  libraries.forEach(want);
  const there = {};
  await Promise.all(
    [...wanted].map(async (name) => {
      const { file_name: file, sha256 } = list.packages[name];
      const place = path.join(out, file);
      const kept = await readFile(place).catch(() => null);
      if (!kept || sum(kept) !== sha256) {
        if (!load) return;
        const data = await get(new URL(file, from(version)).href);
        if (sum(data) !== sha256) throw new Error(`${file} is not the file it should be`);
        await writeFile(place, data);
      }
      there[name] = list.packages[name];
    }),
  );
  // Only what is here is in the list, so anything else is said to be missing instead of being looked for.
  const whole = Object.fromEntries(Object.entries(there).filter(([, p]) => p.depends.every((d) => there[d])));
  await writeFile(path.join(out, "pyodide-lock.json"), JSON.stringify({ ...list, packages: whole }));
  console.log(`Python ${version} with ${Object.keys(whole).length ? Object.keys(whole).join(", ") : "no libraries: run this with --python to load them"}`);
}
