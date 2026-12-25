import { Worker } from "node:worker_threads";
import type { EngineResponse } from "@gleamsuite/core/formula";
import type { EngineWorker } from "@gleamsuite/core/sheets";

/** Large spreadsheets take a second or two; what takes longer would go on for hours. */
const LONGEST_MS = 30_000;
const MEMORY_MB = 1024;

const source = import.meta.url.endsWith(".ts");
const workerFile = new URL(source ? "./formulaWorker.ts" : "./formulaWorker.js", import.meta.url);

/**
 * Works out the formulas of one spreadsheet in a thread of its own, which is ended when it takes too long or too much
 * memory; the server goes on answering. `failed` is told why no more answers come.
 */
export function startFormulas(zone: string, failed: (why: string) => void): EngineWorker {
  const worker = new Worker(workerFile, {
    workerData: zone,
    // None of the server's settings and passwords go along.
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    // Run from its source, the worker needs the same translation as the server.
    ...(source ? { execArgv: ["--import", "tsx"] } : {}),
  });
  // Nor does it hold up a server that is stopping.
  worker.unref();
  const waiting = new Map<number, NodeJS.Timeout>();
  let over = false;
  const end = (why?: string) => {
    if (over) return;
    over = true;
    waiting.forEach(clearTimeout);
    worker.removeAllListeners();
    // Ended on purpose, it has nothing more to say.
    worker.on("error", () => {});
    void worker.terminate();
    if (why) failed(why);
  };
  const tooMuch = () => end("The formulas in this spreadsheet take too long to work out here. Open it in a browser and ask there.");
  const engine: EngineWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (msg) => {
      if (over) return;
      if (msg.type === "ask") waiting.set(msg.id, setTimeout(tooMuch, LONGEST_MS));
      worker.postMessage(msg);
    },
    terminate: () => end(),
  };
  worker.on("message", (data: EngineResponse) => {
    if (data.type === "answer") {
      clearTimeout(waiting.get(data.id));
      waiting.delete(data.id);
    }
    engine.onmessage?.({ data });
  });
  worker.once("error", tooMuch);
  worker.once("exit", tooMuch);
  return engine;
}
