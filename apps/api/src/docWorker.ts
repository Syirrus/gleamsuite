import { parentPort, workerData } from "node:worker_threads";
import { docStateFrom } from "@gleamsuite/core/doc-state";
import { readHtml } from "./htmlReader";

/*
 * Makes one new document out of Markdown, in a thread of its own: what a model writes may be so long or so deeply
 * nested that this takes minutes, and the server has others to answer meanwhile. See docState.ts.
 */

parentPort!.postMessage(docStateFrom(workerData as string, readHtml));
