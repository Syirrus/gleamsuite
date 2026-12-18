// Small HTTP wrapper around LibreOffice's headless converter.
// POST /convert?from=doc&to=docx with the file as the request body; the answer is the converted file.
// Modern files (docx, xlsx, pptx) can also be turned into PDF, for "Download as PDF".
import { Buffer } from "node:buffer";
import http from "node:http";
import { clearTimeout, setTimeout } from "node:timers";
import { URL } from "node:url";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const ALLOWED = { doc: ["docx"], odt: ["docx"], rtf: ["docx"], xls: ["xlsx"], ods: ["xlsx"], ppt: ["pptx"], odp: ["pptx"], docx: ["pdf"], xlsx: ["pdf"], pptx: ["pdf"] };
const MAX_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

// One conversion at a time: LibreOffice is heavy, and a queue keeps memory use predictable.
let queue = Promise.resolve();
const inTurn = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};

async function convert(body, from, to) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "convert-"));
  try {
    await writeFile(path.join(dir, `input.${from}`), body);
    await new Promise((resolve, reject) => {
      const child = spawn(
        "soffice",
        [`-env:UserInstallation=file://${dir}/profile`, "--headless", "--norestore", "--nolockcheck", "--convert-to", to, "--outdir", dir, path.join(dir, `input.${from}`)],
        { stdio: "ignore" },
      );
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("The conversion took too long"));
      }, TIMEOUT_MS);
      child.on("error", reject);
      child.on("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`The converter stopped with code ${code}`));
      });
    });
    return await readFile(path.join(dir, `input.${to}`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://converter");
    const send = (status, message) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: message }));
    };
    if (req.method === "GET" && url.pathname === "/health") return send(200, "ok");
    if (req.method !== "POST" || url.pathname !== "/convert") return send(404, "Not found");
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    if (!Object.hasOwn(ALLOWED, from) || !ALLOWED[from].includes(to)) return send(400, "This conversion is not supported");
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BYTES) {
        send(413, "The file is too large to convert");
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (size > MAX_BYTES || res.writableEnded) return;
      inTurn(() => convert(Buffer.concat(chunks), from, to)).then(
        (out) => {
          res.writeHead(200, { "content-type": "application/octet-stream", "content-length": out.length });
          res.end(out);
        },
        (err) => send(500, err.message || "The file could not be converted"),
      );
    });
  })
  .listen(8080, "0.0.0.0");
