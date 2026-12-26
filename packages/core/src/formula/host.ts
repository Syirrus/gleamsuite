import { WorkbookEngine, type CellAddress, type RangeAddress, type SheetInfo } from "./engine";
import { inZone } from "./functions";
import type { Scalar } from "./values";

export type RawCell = [row: number, col: number, raw: string | null];
export type ValueCell = [row: number, col: number, value: Scalar];

/** Questions about the workbook that only the engine can answer. They change nothing. `extra` are tabs still to be added. */
export type EngineQuery =
  | { kind: "try"; sheetId: string; row: number; col: number; raw: string; extra?: SheetInfo[] }
  | { kind: "tryCells"; cells: { sheetId: string; row: number; col: number; raw: string }[]; extra?: SheetInfo[] }
  | { kind: "precedents"; sheetId: string; row: number; col: number }
  | { kind: "dependents"; sheetId: string; row: number; col: number };

export type EngineAnswer =
  | { kind: "try"; value: Scalar; changed: number; errors: number }
  | { kind: "tryCells"; values: Scalar[] }
  | { kind: "precedents"; ranges: RangeAddress[] }
  | { kind: "dependents"; cells: CellAddress[] };

export type EngineRequest =
  | { type: "sheets"; sheets: SheetInfo[] }
  | { type: "set"; sheets: Record<string, RawCell[]> }
  | { type: "drop"; sheetId: string }
  | { type: "ask"; id: number; query: EngineQuery };

export type EngineResponse =
  | { type: "values"; sheets: Record<string, ValueCell[]> }
  | { type: "answer"; id: number; answer: EngineAnswer };

/**
 * One formula engine for the whole workbook. Runs inside the worker, or right here when there is none. Today and now
 * are those of the time zone, or else of this machine.
 */
export function createEngineHost(post: (msg: EngineResponse) => void, zone = ""): (msg: EngineRequest) => void {
  const engine = new WorkbookEngine();
  const handle = (msg: EngineRequest) => {
    if (msg.type === "ask") {
      const q = msg.query;
      const answer: EngineAnswer =
        q.kind === "try"
          ? { kind: "try", ...engine.tryFormula(q.sheetId, q.row, q.col, q.raw, q.extra) }
          : q.kind === "tryCells"
            ? { kind: "tryCells", values: engine.tryCells(q.cells, q.extra) }
            : q.kind === "precedents"
            ? { kind: "precedents", ranges: engine.precedents(q.sheetId, q.row, q.col) }
            : { kind: "dependents", cells: engine.dependents(q.sheetId, q.row, q.col) };
      post({ type: "answer", id: msg.id, answer });
      return;
    }
    const updates =
      msg.type === "sheets"
        ? engine.setSheets(msg.sheets)
        : msg.type === "drop"
          ? engine.dropSheet(msg.sheetId)
          : engine.setCells(Object.fromEntries(Object.entries(msg.sheets).map(([id, cells]) => [id, cells.map(([row, col, raw]) => ({ row, col, raw }))])));
    if (!updates.length) return;
    const out: Record<string, ValueCell[]> = {};
    for (const u of updates) (out[u.sheetId] ??= []).push([u.row, u.col, u.value]);
    post({ type: "values", sheets: out });
  };
  return (msg) => inZone(zone, () => handle(msg));
}
