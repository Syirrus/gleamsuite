import { MAX_COLS } from "./refs";
import { FormulaSyntaxError, parseFormula, type BinaryOp, type Node } from "./parser";
import { FUNCTIONS, type Arg } from "./functions";
import {
  ERR, compareValues, isError, isFormula, parseLiteral, sameValue, toNumber, toText,
  type Scalar,
} from "./values";

export * from "./refs";
export * from "./values";
export { shiftFormula, restructureFormula, parseFormula, FormulaSyntaxError } from "./parser";
export { FUNCTION_NAMES, criterion } from "./functions";

export interface CellInput {
  row: number;
  col: number;
  /** Raw text as typed; empty, null or undefined clears the cell. */
  raw: string | null | undefined;
}

export interface CellUpdate {
  row: number;
  col: number;
  value: Scalar;
}

interface RangeNode {
  id: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  dependents: Set<number>;
}

interface Cell {
  raw: string;
  /** Parsed formula; null for literals and formulas that failed to parse. */
  ast: Node | null;
  value: Scalar;
  refs: number[];
  ranges: RangeNode[];
}

const keyOf = (row: number, col: number) => row * MAX_COLS + col;

function binary(op: BinaryOp, a: Scalar, b: Scalar): Scalar {
  if (isError(a)) return a;
  if (isError(b)) return b;
  switch (op) {
    case "&": {
      return (toText(a) as string) + (toText(b) as string);
    }
    case "=": return compareValues(a, b) === 0;
    case "<>": return compareValues(a, b) !== 0;
    case "<": return compareValues(a, b) < 0;
    case ">": return compareValues(a, b) > 0;
    case "<=": return compareValues(a, b) <= 0;
    case ">=": return compareValues(a, b) >= 0;
  }
  const x = toNumber(a);
  if (isError(x)) return x;
  const y = toNumber(b);
  if (isError(y)) return y;
  let out: number;
  switch (op) {
    case "+": out = x + y; break;
    case "-": out = x - y; break;
    case "*": out = x * y; break;
    case "/":
      if (y === 0) return ERR.DIV0;
      out = x / y;
      break;
    default: out = x ** y;
  }
  return Number.isFinite(out) ? out : ERR.NUM;
}

/**
 * Raw cell inputs of one sheet with their computed values. Edits recompute only
 * the cells that depend on what changed, in dependency order.
 */
export class SheetEngine {
  private readonly cells = new Map<number, Cell>();
  /** Formula cells that reference a single cell, by the referenced cell. */
  private readonly refDependents = new Map<number, Set<number>>();
  private readonly ranges = new Map<string, RangeNode>();
  private readonly rangesByCol = new Map<number, Set<RangeNode>>();
  private maxRow = 0;
  private maxCol = 0;

  get size(): number {
    return this.cells.size;
  }

  getValue(row: number, col: number): Scalar {
    return this.cells.get(keyOf(row, col))?.value ?? null;
  }

  getRaw(row: number, col: number): string {
    return this.cells.get(keyOf(row, col))?.raw ?? "";
  }

  setCell(row: number, col: number, raw: string | null | undefined): CellUpdate[] {
    return this.setMany([{ row, col, raw }]);
  }

  /** Applies a batch of edits and returns every cell whose computed value changed. */
  setMany(changes: Iterable<CellInput>): CellUpdate[] {
    const before = new Map<number, Scalar>();
    const roots: number[] = [];

    for (const change of changes) {
      const { row, col } = change;
      if (!(row >= 0 && col >= 0 && col < MAX_COLS)) continue;
      const key = keyOf(row, col);
      const raw = change.raw ?? "";
      const old = this.cells.get(key);
      if ((old?.raw ?? "") === raw) continue;
      if (!before.has(key)) before.set(key, old ? old.value : null);
      if (old) this.unlink(key, old);
      if (raw === "") {
        this.cells.delete(key);
      } else {
        const cell = this.createCell(raw);
        this.cells.set(key, cell);
        this.link(key, cell);
        if (row > this.maxRow) this.maxRow = row;
        if (col > this.maxCol) this.maxCol = col;
      }
      roots.push(key);
    }
    if (roots.length === 0) return [];

    // Everything downstream of the edits, with the edges used to reach it.
    const edges = new Map<number, number[]>();
    const stack = roots.slice();
    while (stack.length) {
      const key = stack.pop()!;
      if (edges.has(key)) continue;
      const dependents = this.dependentsOf(key);
      edges.set(key, dependents);
      if (!before.has(key)) before.set(key, this.cells.get(key)?.value ?? null);
      for (const d of dependents) if (!edges.has(d)) stack.push(d);
    }

    const pending = new Map<number, number>();
    for (const key of edges.keys()) pending.set(key, 0);
    for (const dependents of edges.values()) {
      for (const d of dependents) pending.set(d, pending.get(d)! + 1);
    }
    const ready: number[] = [];
    for (const [key, count] of pending) if (count === 0) ready.push(key);
    while (ready.length) {
      const key = ready.pop()!;
      pending.delete(key);
      const cell = this.cells.get(key);
      if (cell?.ast) cell.value = this.evaluate(cell.ast);
      for (const d of edges.get(key)!) {
        const left = pending.get(d)! - 1;
        pending.set(d, left);
        if (left === 0) ready.push(d);
      }
    }
    // Whatever could not be ordered sits on a cycle or downstream of one.
    for (const key of pending.keys()) {
      const cell = this.cells.get(key);
      if (cell) cell.value = ERR.CYCLE;
    }

    const updates: CellUpdate[] = [];
    for (const [key, was] of before) {
      const value = this.cells.get(key)?.value ?? null;
      if (!sameValue(was, value)) {
        const col = key % MAX_COLS;
        updates.push({ row: (key - col) / MAX_COLS, col, value });
      }
    }
    return updates;
  }

  clear(): void {
    this.cells.clear();
    this.refDependents.clear();
    this.ranges.clear();
    this.rangesByCol.clear();
    this.maxRow = 0;
    this.maxCol = 0;
  }

  private createCell(raw: string): Cell {
    if (!isFormula(raw)) return { raw, ast: null, value: parseLiteral(raw), refs: [], ranges: [] };
    let ast: Node;
    try {
      ast = parseFormula(raw.slice(1));
    } catch (err) {
      if (!(err instanceof FormulaSyntaxError)) throw err;
      return { raw, ast: null, value: ERR.ERROR, refs: [], ranges: [] };
    }
    const refs = new Set<number>();
    const ranges = new Map<string, RangeNode>();
    const walk = (node: Node) => {
      switch (node.t) {
        case "ref":
          refs.add(keyOf(node.row, node.col));
          break;
        case "range": {
          const id = `${node.r1},${node.c1},${node.r2},${node.c2}`;
          if (!ranges.has(id)) ranges.set(id, this.rangeNode(id, node));
          break;
        }
        case "unary":
        case "pct":
          walk(node.arg);
          break;
        case "binary":
          walk(node.l);
          walk(node.r);
          break;
        case "call":
          node.args.forEach(walk);
          break;
      }
    };
    walk(ast);
    return { raw, ast, value: null, refs: [...refs], ranges: [...ranges.values()] };
  }

  private rangeNode(id: string, r: { r1: number; c1: number; r2: number; c2: number }): RangeNode {
    let node = this.ranges.get(id);
    if (!node) {
      node = { id, r1: r.r1, c1: r.c1, r2: r.r2, c2: r.c2, dependents: new Set() };
      this.ranges.set(id, node);
      for (let c = r.c1; c <= r.c2; c++) {
        let set = this.rangesByCol.get(c);
        if (!set) this.rangesByCol.set(c, (set = new Set()));
        set.add(node);
      }
    }
    return node;
  }

  private link(key: number, cell: Cell): void {
    for (const ref of cell.refs) {
      let set = this.refDependents.get(ref);
      if (!set) this.refDependents.set(ref, (set = new Set()));
      set.add(key);
    }
    for (const range of cell.ranges) range.dependents.add(key);
  }

  private unlink(key: number, cell: Cell): void {
    for (const ref of cell.refs) {
      const set = this.refDependents.get(ref);
      if (set) {
        set.delete(key);
        if (set.size === 0) this.refDependents.delete(ref);
      }
    }
    for (const range of cell.ranges) {
      range.dependents.delete(key);
      if (range.dependents.size === 0) {
        this.ranges.delete(range.id);
        for (let c = range.c1; c <= range.c2; c++) {
          const set = this.rangesByCol.get(c);
          if (set) {
            set.delete(range);
            if (set.size === 0) this.rangesByCol.delete(c);
          }
        }
      }
    }
  }

  private dependentsOf(key: number): number[] {
    const out: number[] = [];
    const direct = this.refDependents.get(key);
    if (direct) for (const d of direct) out.push(d);
    const col = key % MAX_COLS;
    const ranges = this.rangesByCol.get(col);
    if (ranges) {
      const row = (key - col) / MAX_COLS;
      for (const range of ranges) {
        if (row >= range.r1 && row <= range.r2) for (const d of range.dependents) out.push(d);
      }
    }
    return out;
  }

  private evaluate(node: Node): Scalar {
    const v = this.evalArg(node);
    if (!Array.isArray(v)) return v;
    return v.length === 1 && v[0]!.length === 1 ? v[0]![0]! : ERR.VALUE;
  }

  private evalScalar(node: Node): Scalar {
    return this.evaluate(node);
  }

  private evalArg(node: Node): Arg {
    switch (node.t) {
      case "num":
      case "str":
      case "bool":
      case "err":
        return node.v;
      case "empty":
        return null;
      case "ref":
        return this.cells.get(keyOf(node.row, node.col))?.value ?? null;
      case "range": {
        const r2 = Math.max(node.r1, Math.min(node.r2, this.maxRow));
        const c2 = Math.max(node.c1, Math.min(node.c2, this.maxCol));
        const rows: Scalar[][] = [];
        for (let r = node.r1; r <= r2; r++) {
          const row: Scalar[] = new Array(c2 - node.c1 + 1);
          const base = r * MAX_COLS;
          for (let c = node.c1; c <= c2; c++) row[c - node.c1] = this.cells.get(base + c)?.value ?? null;
          rows.push(row);
        }
        return rows;
      }
      case "unary": {
        const v = this.evalScalar(node.arg);
        if (isError(v)) return v;
        const n = toNumber(v);
        if (isError(n)) return n;
        return node.op === "-" ? -n : n;
      }
      case "pct": {
        const n = toNumber(this.evalScalar(node.arg));
        return isError(n) ? n : n / 100;
      }
      case "binary":
        return binary(node.op, this.evalScalar(node.l), this.evalScalar(node.r));
      case "call": {
        const fn = FUNCTIONS[node.name];
        if (!fn) return ERR.NAME;
        return fn(node.args.map((a) => this.evalArg(a)));
      }
    }
  }
}
