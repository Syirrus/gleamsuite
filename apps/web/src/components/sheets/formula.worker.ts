import { createEngineHost, type EngineRequest } from "./engineHost";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const handle = createEngineHost((msg) => scope.postMessage(msg));

scope.onmessage = (event: MessageEvent<EngineRequest>) => handle(event.data);
