import { parentPort, workerData } from "node:worker_threads";
import { createEngineHost, type EngineRequest } from "@gleamsuite/core/formula";

/*
 * The formulas of one large spreadsheet, worked out in a thread of its own while the server answers others.
 * See fileWork.ts.
 */

const handle = createEngineHost((msg) => parentPort!.postMessage(msg), workerData as string);

parentPort!.on("message", (msg: EngineRequest) => handle(msg));
