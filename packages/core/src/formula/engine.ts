import { MAX_COLS, MAX_ROWS } from "./refs";
import { FormulaSyntaxError, parseFormula, type BinaryOp, type Node } from "./parser";
import { FUNCTIONS, type Arg } from "./functions";
import {
  ERR, compareValues, isError, isFormula, parseDate, parseLiteral, sameValue, toNumber, toText,
  type Scalar,
} from "./values";

export * from "./refs";
export * from "./values";
export {
  shiftFormula, restructureFormula, moveFormulaRefs, renameSheetInFormula, quoteSheetName, hasBrokenRef, parseFormula, FormulaSyntaxError,
  type SheetTest,
} from "./parser";
export { FUNCTION_NAMES, DATE_FUNCTIONS, criterion } from "./functions";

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

export interface SheetInfo {
  id: string;
  name: string;
}

export interface WorkbookUpdate extends CellUpdate {
  sheetId: string;
}

export interface CellAddress {
  sheetId: string;
  row: number;
  col: number;
}

export interface RangeAddress {
  sheetId: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

interface RangeSpec {
  si: number;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

interface RangeNode extends RangeSpec {
  id: string;
  dependents: Set<number>;
}

interface Cell {
  raw: string;
  /** Parsed formula; null for literals and formulas that failed to parse. */
  ast: Node | null;
  value: Scalar;
  refs: number[];
  specs: RangeSpec[];
  ranges: RangeNode[];
  /** The formula names another tab, so it must be looked at again when tabs are renamed, added or removed. */
  named: boolean;
}

/** Cells of one tab occupy one span of keys; a cell's key is its tab's number times the span, plus its place. */
const SPAN = MAX_ROWS * MAX_COLS;
const keyOf = (si: number, row: number, col: number) => si * SPAN + row * MAX_COLS + col;

function binary(op: BinaryOp, a: Scalar, b: Scalar): Scalar {
  if (isError(a)) return a;
  if (isError(b)) return b;
  // A date written as text beside a number is meant as that date: A1>"2026-01-01".
  if (op !== "&" && typeof a === "number" && typeof b === "string") b = parseDate(b) ?? b;
  else if (op !== "&" && typeof b === "number" && typeof a === "string") a = parseDate(a) ?? a;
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
 * Raw cell inputs of every tab of a workbook with their computed values. A formula may refer to another tab
 * ("Sales!B2", "'Q1 totals'!A1:C9"). Edits recompute only the cells that depend on what changed, on any tab,
 * in dependency order.
 */
export class WorkbookEngine {
  private readonly cells = new Map<number, Cell>();
  /** Formula cells that reference a single cell, by the referenced cell. */
  private readonly refDependents = new Map<number, Set<number>>();
  private readonly ranges = new Map<string, RangeNode>();
  /** Ranges by the tab and column they cover (tab number times MAX_COLS, plus the column). */
  private readonly rangesByCol = new Map<number, Set<RangeNode>>();
  private readonly ids: string[] = [];
  private readonly index = new Map<string, number>();
  private names = new Map<string, number>();
  private readonly extents: { row: number; col: number }[] = [];
  private readonly named = new Set<number>();

  get size(): number {
    return this.cells.size;
  }

  private sheet(id: string): number {
    let si = this.index.get(id);
    if (si === undefined) {
      si = this.ids.length;
      this.ids.push(id);
      this.index.set(id, si);
      this.extents.push({ row: 0, col: 0 });
    }
    return si;
  }

  private address(key: number): { si: number; row: number; col: number } {
    const local = key % SPAN;
    const col = local % MAX_COLS;
    return { si: (key - local) / SPAN, row: (local - col) / MAX_COLS, col };
  }

  getValue(sheetId: string, row: number, col: number): Scalar {
    const si = this.index.get(sheetId);
    return si === undefined ? null : this.cells.get(keyOf(si, row, col))?.value ?? null;
  }

  getRaw(sheetId: string, row: number, col: number): string {
    const si = this.index.get(sheetId);
    return si === undefined ? "" : this.cells.get(keyOf(si, row, col))?.raw ?? "";
  }

  /**
   * Tells the engine which tabs exist and what they are called. Formulas that name a tab are looked at again, so
   * a renamed, added or removed tab takes effect.
   */
  setSheets(sheets: SheetInfo[]): WorkbookUpdate[] {
    const names = new Map<string, number>();
    for (const s of sheets) names.set(s.name.toLowerCase(), this.sheet(s.id));
    let same = names.size === this.names.size;
    if (same) for (const [name, si] of names) if (this.names.get(name) !== si) same = false;
    this.names = names;
    if (same) return [];
    const before = new Map<number, Scalar>();
    const roots: number[] = [];
    for (const key of [...this.named]) {
      const old = this.cells.get(key);
      if (!old) continue;
      before.set(key, old.value);
      this.unlink(key, old);
      const cell = this.createCell(this.address(key).si, old.raw);
      cell.value = old.value;
      this.cells.set(key, cell);
      this.link(key, cell);
      roots.push(key);
    }
    return this.recompute(roots, before);
  }

  setCell(sheetId: string, row: number, col: number, raw: string | null | undefined): WorkbookUpdate[] {
    return this.setCells({ [sheetId]: [{ row, col, raw }] });
  }

  /** Applies a batch of edits, on any number of tabs, and returns every cell whose computed value changed. */
  setCells(batches: Record<string, Iterable<CellInput>>): WorkbookUpdate[] {
    const before = new Map<number, Scalar>();
    const roots: number[] = [];
    for (const [sheetId, changes] of Object.entries(batches)) {
      const si = this.sheet(sheetId);
      const extent = this.extents[si]!;
      for (const change of changes) {
        const { row, col } = change;
        if (!(row >= 0 && col >= 0 && col < MAX_COLS && row < MAX_ROWS)) continue;
        const key = keyOf(si, row, col);
        const raw = change.raw ?? "";
        const old = this.cells.get(key);
        if ((old?.raw ?? "") === raw) continue;
        if (!before.has(key)) before.set(key, old ? old.value : null);
        if (old) this.unlink(key, old);
        if (raw === "") {
          this.cells.delete(key);
        } else {
          const cell = this.createCell(si, raw);
          this.cells.set(key, cell);
          this.link(key, cell);
          if (row > extent.row) extent.row = row;
          if (col > extent.col) extent.col = col;
        }
        roots.push(key);
      }
    }
    return this.recompute(roots, before);
  }

  /** Forgets a tab's cells. Formulas elsewhere that pointed at them recompute. */
  dropSheet(sheetId: string): WorkbookUpdate[] {
    const si = this.index.get(sheetId);
    if (si === undefined) return [];
    const gone: CellInput[] = [];
    for (const key of this.cells.keys()) {
      const at = this.address(key);
      if (at.si === si) gone.push({ row: at.row, col: at.col, raw: null });
    }
    this.extents[si] = { row: 0, col: 0 };
    return this.setCells({ [sheetId]: gone }).filter((u) => u.sheetId !== sheetId);
  }

  clear(): void {
    this.cells.clear();
    this.refDependents.clear();
    this.ranges.clear();
    this.rangesByCol.clear();
    this.named.clear();
    for (const extent of this.extents) extent.row = extent.col = 0;
  }

  /** The cells and ranges a formula cell reads directly. */
  precedents(sheetId: string, row: number, col: number): RangeAddress[] {
    const si = this.index.get(sheetId);
    const cell = si === undefined ? undefined : this.cells.get(keyOf(si, row, col));
    if (!cell) return [];
    const out: RangeAddress[] = [];
    for (const key of cell.refs) {
      const at = this.address(key);
      out.push({ sheetId: this.ids[at.si]!, r1: at.row, c1: at.col, r2: at.row, c2: at.col });
    }
    for (const r of cell.specs) {
      const extent = this.extents[r.si]!;
      out.push({ sheetId: this.ids[r.si]!, r1: r.r1, c1: r.c1, r2: Math.max(r.r1, Math.min(r.r2, extent.row)), c2: Math.max(r.c1, Math.min(r.c2, extent.col)) });
    }
    return out;
  }

  /** The formula cells that read a cell directly. */
  dependents(sheetId: string, row: number, col: number): CellAddress[] {
    const si = this.index.get(sheetId);
    if (si === undefined) return [];
    return [...new Set(this.dependentsOf(keyOf(si, row, col)))].map((key) => {
      const at = this.address(key);
      return { sheetId: this.ids[at.si]!, row: at.row, col: at.col };
    });
  }

  /**
   * What a cell would show if it held `raw`, and how many other cells would change, without keeping the change.
   * The trial runs through the real graph, so a formula that would loop back on itself is reported as such.
   */
  tryFormula(sheetId: string, row: number, col: number, raw: string, extra: SheetInfo[] = []): { value: Scalar; changed: number; errors: number } {
    const old = this.getRaw(sheetId, row, col);
    const names = this.withNames(extra);
    const updates = this.setCell(sheetId, row, col, raw);
    this.names = names;
    const value = this.getValue(sheetId, row, col);
    const others = updates.filter((u) => !(u.sheetId === sheetId && u.row === row && u.col === col));
    const result = { value, changed: others.length, errors: others.filter((u) => isError(u.value)).length };
    this.setCell(sheetId, row, col, old);
    return result;
  }

  /** Has formulas know tabs that are not there yet, for a trial. Returns the names to put back. */
  private withNames(extra: SheetInfo[]): Map<string, number> {
    const names = this.names;
    if (extra.length) this.names = new Map([...names, ...extra.map((s) => [s.name.toLowerCase(), this.sheet(s.id)] as const)]);
    return names;
  }

  /** What several cells would show if they were all written at once, with `extra` tabs added; nothing is kept. */
  tryCells(cells: { sheetId: string; row: number; col: number; raw: string }[], extra: SheetInfo[] = []): Scalar[] {
    const old = cells.map((c) => this.getRaw(c.sheetId, c.row, c.col));
    const names = this.withNames(extra);
    for (const c of cells) this.setCell(c.sheetId, c.row, c.col, c.raw);
    this.names = names;
    const values = cells.map((c) => this.getValue(c.sheetId, c.row, c.col));
    for (let i = cells.length - 1; i >= 0; i--) this.setCell(cells[i]!.sheetId, cells[i]!.row, cells[i]!.col, old[i]);
    return values;
  }

  private recompute(roots: number[], before: Map<number, Scalar>): WorkbookUpdate[] {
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

    const updates: WorkbookUpdate[] = [];
    for (const [key, was] of before) {
      const value = this.cells.get(key)?.value ?? null;
      if (!sameValue(was, value)) {
        const at = this.address(key);
        updates.push({ sheetId: this.ids[at.si]!, row: at.row, col: at.col, value });
      }
    }
    return updates;
  }

  private createCell(si: number, raw: string): Cell {
    const plain = (value: Scalar): Cell => ({ raw, ast: null, value, refs: [], specs: [], ranges: [], named: false });
    if (!isFormula(raw)) return plain(parseLiteral(raw));
    let ast: Node;
    try {
      ast = parseFormula(raw.slice(1));
    } catch (err) {
      if (!(err instanceof FormulaSyntaxError)) throw err;
      return plain(ERR.ERROR);
    }
    const refs = new Set<number>();
    const specs = new Map<string, RangeSpec>();
    let named = false;
    /** The tab a reference points at: its own, the one it names, or -1 when no tab has that name. */
    const resolve = (sheet: string | undefined): number => {
      if (sheet === undefined) return si;
      named = true;
      return this.names.get(sheet.toLowerCase()) ?? -1;
    };
    const walk = (node: Node) => {
      switch (node.t) {
        case "ref":
          node.si = resolve(node.sheet);
          if (node.si >= 0) refs.add(keyOf(node.si, node.row, node.col));
          break;
        case "range": {
          node.si = resolve(node.sheet);
          if (node.si < 0) break;
          const id = `${node.si},${node.r1},${node.c1},${node.r2},${node.c2}`;
          if (!specs.has(id)) specs.set(id, { si: node.si, r1: node.r1, c1: node.c1, r2: node.r2, c2: node.c2 });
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
    return { raw, ast, value: null, refs: [...refs], specs: [...specs.values()], ranges: [], named };
  }

  private rangeNode(r: RangeSpec): RangeNode {
    const id = `${r.si},${r.r1},${r.c1},${r.r2},${r.c2}`;
    let node = this.ranges.get(id);
    if (!node) {
      node = { ...r, id, dependents: new Set() };
      this.ranges.set(id, node);
      for (let c = r.c1; c <= r.c2; c++) {
        const at = r.si * MAX_COLS + c;
        let set = this.rangesByCol.get(at);
        if (!set) this.rangesByCol.set(at, (set = new Set()));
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
    cell.ranges = cell.specs.map((spec) => this.rangeNode(spec));
    for (const range of cell.ranges) range.dependents.add(key);
    if (cell.named) this.named.add(key);
  }

  private unlink(key: number, cell: Cell): void {
    this.named.delete(key);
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
          const at = range.si * MAX_COLS + c;
          const set = this.rangesByCol.get(at);
          if (set) {
            set.delete(range);
            if (set.size === 0) this.rangesByCol.delete(at);
          }
        }
      }
    }
    cell.ranges = [];
  }

  private dependentsOf(key: number): number[] {
    const out: number[] = [];
    const direct = this.refDependents.get(key);
    if (direct) for (const d of direct) out.push(d);
    const { si, row, col } = this.address(key);
    const ranges = this.rangesByCol.get(si * MAX_COLS + col);
    if (ranges) {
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
        // A tab that does not exist (deleted, or a name nobody has) is a broken reference.
        if (node.si === undefined || node.si < 0) return ERR.REF;
        return this.cells.get(keyOf(node.si, node.row, node.col))?.value ?? null;
      case "range": {
        if (node.si === undefined || node.si < 0) return ERR.REF;
        const extent = this.extents[node.si]!;
        const r2 = Math.max(node.r1, Math.min(node.r2, extent.row));
        const c2 = Math.max(node.c1, Math.min(node.c2, extent.col));
        const rows: Scalar[][] = [];
        for (let r = node.r1; r <= r2; r++) {
          const row: Scalar[] = new Array(c2 - node.c1 + 1);
          const base = keyOf(node.si, r, 0);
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

/** A workbook with one tab, for callers that only ever have one. */
export class SheetEngine {
  private readonly book = new WorkbookEngine();

  get size(): number {
    return this.book.size;
  }

  getValue(row: number, col: number): Scalar {
    return this.book.getValue("s", row, col);
  }

  getRaw(row: number, col: number): string {
    return this.book.getRaw("s", row, col);
  }

  setCell(row: number, col: number, raw: string | null | undefined): CellUpdate[] {
    return this.setMany([{ row, col, raw }]);
  }

  setMany(changes: Iterable<CellInput>): CellUpdate[] {
    return this.book.setCells({ s: changes }).map(({ row, col, value }) => ({ row, col, value }));
  }

  clear(): void {
    this.book.clear();
  }
}
