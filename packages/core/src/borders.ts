import type { BorderLine, CellBorder, CellRange } from "./schema";

/** Lines around spreadsheet cells: which sides a choice sets, and where the lines run once cells are next to each other. */

export type BorderSide = keyof CellBorder;
export const BORDER_SIDES = ["top", "right", "bottom", "left"] as const satisfies readonly BorderSide[];

/** The kinds of line, lightest first. */
export const BORDER_STYLES = ["dotted", "dashed", "thin", "medium", "double", "thick"] as const satisfies readonly BorderLine["style"][];
/** How wide each is drawn, in pixels. */
export const BORDER_WIDTH: Record<BorderLine["style"], number> = { dotted: 1, dashed: 1, thin: 1, medium: 2, double: 3, thick: 3 };

export const OPPOSITE: Record<BorderSide, BorderSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** The choices of the Borders menu. */
export const BORDER_PLACES = ["all", "inner", "horizontal", "vertical", "outer", "left", "top", "right", "bottom", "none"] as const;
export type BorderPlace = (typeof BORDER_PLACES)[number];

/** The sides of one cell of a range that a choice reaches. */
export function sidesFor(place: BorderPlace, row: number, col: number, range: CellRange): BorderSide[] {
  const edge = { top: row === range.r1, right: col === range.c2, bottom: row === range.r2, left: col === range.c1 };
  return BORDER_SIDES.filter((side) => {
    const flat = side === "top" || side === "bottom";
    switch (place) {
      case "all":
      case "none":
        return true;
      case "outer":
        return edge[side];
      case "inner":
        return !edge[side];
      case "horizontal":
        return flat && !edge[side];
      case "vertical":
        return !flat && !edge[side];
      default:
        return place === side && edge[side];
    }
  });
}

/** The line drawn where two cells meet and each has its own idea of it: the heavier one. */
export function heavier(a: BorderLine | undefined, b: BorderLine | undefined): BorderLine | undefined {
  if (!a || !b) return a ?? b;
  return BORDER_STYLES.indexOf(b.style) > BORDER_STYLES.indexOf(a.style) ? b : a;
}

const same = (a: BorderLine | undefined, b: BorderLine | undefined) => a === b || (!!a && !!b && a.style === b.style && a.color === b.color);

/** A straight stretch of one kind of line. */
export interface BorderRun {
  /** Whether it runs along a row or along a column. */
  axis: "row" | "col";
  /** Which line of the grid it lies on: before `rows[at]` (or `cols[at]`), or after the last one. */
  at: number;
  /** The first and last column (or row) it passes, as places in the list. */
  from: number;
  to: number;
  line: BorderLine;
}

/**
 * The lines to draw for the given rows and columns, which are those on show, in order. Hidden ones are left out of the
 * lists, so cells on either side of them count as neighbours.
 */
export function borderRuns(rows: readonly number[], cols: readonly number[], borderAt: (row: number, col: number) => CellBorder | undefined): BorderRun[] {
  let any = false;
  const grid = rows.map((row) =>
    cols.map((col) => {
      const border = borderAt(row, col);
      if (border) any = true;
      return border;
    }),
  );
  if (!any) return [];
  const out: BorderRun[] = [];
  const trace = (axis: BorderRun["axis"], lines: number, length: number, lineAt: (at: number, i: number) => BorderLine | undefined) => {
    for (let at = 0; at <= lines; at++) {
      let run: BorderRun | null = null;
      for (let i = 0; i < length; i++) {
        const line = lineAt(at, i);
        if (run && same(run.line, line)) run.to = i;
        else {
          run = line ? { axis, at, from: i, to: i, line } : null;
          if (run) out.push(run);
        }
      }
    }
  };
  trace("row", rows.length, cols.length, (at, i) => heavier(grid[at - 1]?.[i]?.bottom, grid[at]?.[i]?.top));
  trace("col", cols.length, rows.length, (at, i) => heavier(grid[i]![at - 1]?.right, grid[i]![at]?.left));
  return out;
}

/** The lines a new row (or column) takes on between two others: those that run through the place it is put. */
export function bordersBetween(axis: "row" | "col", before: CellBorder | undefined, after: CellBorder | undefined): CellBorder | undefined {
  if (!before || !after) return undefined;
  const out: CellBorder = {};
  const along = axis === "row" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  for (const side of along) if (before[side] && after[side]) out[side] = before[side];
  const [near, far] = axis === "row" ? (["top", "bottom"] as const) : (["left", "right"] as const);
  // The cells before and after are ruled off from each other, so the new one is from both.
  if (before[far] && after[near]) {
    out[near] = before[far];
    out[far] = after[near];
  }
  return Object.keys(out).length ? out : undefined;
}
