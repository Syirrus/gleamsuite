import { SheetEngine, type Scalar } from "@gleamsuite/core/formula";

export type RawCell = [row: number, col: number, raw: string | null];
export type ValueCell = [row: number, col: number, value: Scalar];

export type EngineRequest =
  | { type: "set"; sheets: Record<string, RawCell[]> }
  | { type: "drop"; sheetId: string };

export interface EngineResponse {
  type: "values";
  sheets: Record<string, ValueCell[]>;
}

/** One formula engine per sheet tab. Runs inside the worker, or on the main thread when workers are unavailable. */
export function createEngineHost(post: (msg: EngineResponse) => void): (msg: EngineRequest) => void {
  const engines = new Map<string, SheetEngine>();
  return (msg) => {
    if (msg.type === "drop") {
      engines.delete(msg.sheetId);
      return;
    }
    const out: Record<string, ValueCell[]> = {};
    let any = false;
    for (const [sheetId, cells] of Object.entries(msg.sheets)) {
      let engine = engines.get(sheetId);
      if (!engine) engines.set(sheetId, (engine = new SheetEngine()));
      const updates = engine.setMany(cells.map(([row, col, raw]) => ({ row, col, raw })));
      if (updates.length) {
        out[sheetId] = updates.map((u) => [u.row, u.col, u.value]);
        any = true;
      }
    }
    if (any) post({ type: "values", sheets: out });
  };
}
