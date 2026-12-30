import { Worker } from "node:worker_threads";
import type { PlacedChart } from "@gleamsuite/core";

/** A long report takes a second or two; what takes longer was made to. */
const LONGEST_MS = 20_000;
const MEMORY_MB = 512;

const source = import.meta.url.endsWith(".ts");
const workerFile = new URL(source ? "./docWorker.ts" : "./docWorker.js", import.meta.url);

/** One at a time, so that several long ones do not take every processor. */
let last: Promise<unknown> = Promise.resolve();

/**
 * The saved state of a new document holding the given Markdown, base64, made without a browser. It is worked out in a
 * thread of its own, which is ended when it takes too long or too much memory; the server goes on answering. `charts` stand where a line names them.
 */
export function docStateFromMarkdown(markdown: string, longest = LONGEST_MS, charts?: PlacedChart[]): Promise<string> {
  const mine = last.then(
    () =>
      new Promise<string>((resolve, reject) => {
        const worker = new Worker(workerFile, {
          workerData: { markdown, charts },
          // None of the server's settings and passwords go along.
          env: {},
          resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
          // Run from its source, the worker needs the same translation as the server.
          ...(source ? { execArgv: ["--import", "tsx"] } : {}),
        });
        const end = (state: string | null) => {
          clearTimeout(timer);
          worker.removeAllListeners();
          // Ended on purpose, it has nothing more to say.
          worker.on("error", () => {});
          void worker.terminate();
          if (state) resolve(state);
          else reject(new Error("the document is too long or too deeply nested to be made in one go. Ask for a shorter one."));
        };
        const timer = setTimeout(() => end(null), longest);
        worker.once("message", (state: string) => end(state));
        worker.once("error", () => end(null));
        worker.once("exit", () => end(null));
      }),
  );
  last = mine.catch(() => {});
  return mine;
}
