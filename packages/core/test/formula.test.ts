import { describe, expect, it } from "vitest";
import { SheetEngine, colToName, nameToCol, refToA1, parseA1, parseRangeA1, rangeToA1, shiftFormula, parseLiteral, isError, FUNCTION_NAMES, type Scalar, WorkbookEngine, ERR, restructureFormula, renameSheetInFormula, moveFormulaRefs, quoteSheetName, hasBrokenRef, formatDate, formatDateAs, dayFirstToIso, commaNumberToPlain } from "../src/formula";
import { SUPPORTED_FUNCTIONS } from "../src/ai-tasks";

/** Builds an engine from A1-keyed inputs. */
function sheet(cells: Record<string, string> = {}): SheetEngine {
  const engine = new SheetEngine();
  engine.setMany(Object.entries(cells).map(([ref, raw]) => ({ ...parseA1(ref)!, raw })));
  return engine;
}

function get(engine: SheetEngine, ref: string): Scalar | string {
  const { row, col } = parseA1(ref)!;
  const v = engine.getValue(row, col);
  return isError(v) ? v.error : v;
}

/** Evaluates a formula in Z99 against optional data. */
function calc(formula: string, cells: Record<string, string> = {}): Scalar | string {
  return get(sheet({ ...cells, Z99: formula }), "Z99");
}

const DATA = {
  A1: "Name", B1: "Qty", C1: "Price",
  A2: "apple", B2: "3", C2: "1.5",
  A3: "banana", B3: "12", C3: "0.25",
  A4: "cherry", B4: "7", C4: "4",
  A5: "apple", B5: "20", C5: "1.4",
};

describe("reference helpers", () => {
  it("converts column names", () => {
    expect(colToName(0)).toBe("A");
    expect(colToName(25)).toBe("Z");
    expect(colToName(26)).toBe("AA");
    expect(colToName(701)).toBe("ZZ");
    expect(colToName(702)).toBe("AAA");
    expect(nameToCol("A")).toBe(0);
    expect(nameToCol("aa")).toBe(26);
    expect(nameToCol("1")).toBe(-1);
    for (const n of [0, 5, 27, 500, 16383]) expect(nameToCol(colToName(n))).toBe(n);
  });
  it("parses and prints A1 references", () => {
    expect(refToA1(6, 1)).toBe("B7");
    expect(parseA1("B7")).toEqual({ row: 6, col: 1 });
    expect(parseA1("$B$7")).toEqual({ row: 6, col: 1 });
    expect(parseA1("7B")).toBeNull();
    expect(parseA1("A0")).toBeNull();
    expect(parseRangeA1("A1:C5")).toEqual({ r1: 0, c1: 0, r2: 4, c2: 2 });
    expect(parseRangeA1("C5:A1")).toEqual({ r1: 0, c1: 0, r2: 4, c2: 2 });
    expect(parseRangeA1("B2")).toEqual({ r1: 1, c1: 1, r2: 1, c2: 1 });
    expect(parseRangeA1("nope")).toBeNull();
    expect(rangeToA1({ r1: 0, c1: 0, r2: 4, c2: 2 })).toBe("A1:C5");
    expect(rangeToA1({ r1: 1, c1: 1, r2: 1, c2: 1 })).toBe("B2");
  });
});

describe("raw input typing", () => {
  it("types literals", () => {
    expect(parseLiteral("12")).toBe(12);
    expect(parseLiteral("-3.5")).toBe(-3.5);
    expect(parseLiteral("12%")).toBeCloseTo(0.12);
    expect(parseLiteral("1,234.5")).toBe(1234.5);
    expect(parseLiteral("$1,000")).toBe(1000);
    expect(parseLiteral("1e3")).toBe(1000);
    expect(parseLiteral("true")).toBe(true);
    expect(parseLiteral("FALSE")).toBe(false);
    expect(parseLiteral("hello")).toBe("hello");
    expect(parseLiteral("12 apples")).toBe("12 apples");
    expect(parseLiteral("1,2")).toBe("1,2");
    expect(parseLiteral("-")).toBe("-");
    expect(parseLiteral("'007")).toBe("007");
    expect(parseLiteral("")).toBeNull();
  });
  it("stores typed values in the engine", () => {
    const e = sheet({ A1: "42", A2: "text", A3: "TRUE", A4: "=", A5: "50%" });
    expect(get(e, "A1")).toBe(42);
    expect(get(e, "A2")).toBe("text");
    expect(get(e, "A3")).toBe(true);
    expect(get(e, "A4")).toBe("=");
    expect(get(e, "A5")).toBe(0.5);
    expect(get(e, "B9")).toBeNull();
    expect(e.getRaw(0, 0)).toBe("42");
  });
});

describe("operators", () => {
  it("does arithmetic with precedence", () => {
    expect(calc("=1+2*3")).toBe(7);
    expect(calc("=(1+2)*3")).toBe(9);
    expect(calc("=10/4")).toBe(2.5);
    expect(calc("=2^3")).toBe(8);
    expect(calc("=2^3^2")).toBe(64);
    expect(calc("=2*3^2")).toBe(18);
    expect(calc("=10-4-3")).toBe(3);
    expect(calc("= 1 +  2 ")).toBe(3);
  });
  it("handles unary minus and percent", () => {
    expect(calc("=-5+2")).toBe(-3);
    expect(calc("=--5")).toBe(5);
    expect(calc("=-2^2")).toBe(4);
    expect(calc("=3*-2")).toBe(-6);
    expect(calc("=50%")).toBe(0.5);
    expect(calc("=200*10%")).toBe(20);
    expect(calc("=+7")).toBe(7);
  });
  it("concatenates", () => {
    expect(calc('="a"&"b"&1')).toBe("ab1");
    expect(calc('="say ""hi"""')).toBe('say "hi"');
    expect(calc('=1+2&"x"')).toBe("3x");
    expect(calc("=A1&B1", { A1: "x" })).toBe("x");
  });
  it("compares", () => {
    expect(calc("=1=1")).toBe(true);
    expect(calc("=1<>1")).toBe(false);
    expect(calc("=2>1")).toBe(true);
    expect(calc("=2<=1")).toBe(false);
    expect(calc("=2>=2")).toBe(true);
    expect(calc('="a"="A"')).toBe(true);
    expect(calc('="a"<"b"')).toBe(true);
    expect(calc('="a">5')).toBe(true);
    expect(calc("=1+1=2")).toBe(true);
    expect(calc("=A1=0")).toBe(true);
    expect(calc('=A1=""')).toBe(true);
  });
  it("coerces operands", () => {
    expect(calc('="3"*2')).toBe(6);
    expect(calc("=TRUE+1")).toBe(2);
    expect(calc("=A1+5")).toBe(5);
    expect(calc('="x"+1')).toBe("#VALUE!");
  });
  it("reads references, absolute or not", () => {
    const cells = { A1: "4", B2: "6" };
    expect(calc("=A1+B2", cells)).toBe(10);
    expect(calc("=$A$1*$B2+A$1", cells)).toBe(28);
    expect(calc("=a1", cells)).toBe(4);
  });
});

describe("aggregate functions", () => {
  it("SUM, AVERAGE, MIN, MAX, PRODUCT, MEDIAN", () => {
    expect(calc("=SUM(B2:B5)", DATA)).toBe(42);
    expect(calc("=SUM(B2:C5)", DATA)).toBeCloseTo(49.15);
    expect(calc("=SUM(B2:B5, 8, B2)", DATA)).toBe(53);
    expect(calc("=SUM(A1:A5)", DATA)).toBe(0);
    expect(calc("=sum(1,2,3)")).toBe(6);
    expect(calc('=SUM("4",TRUE)')).toBe(5);
    expect(calc('=SUM("x")')).toBe("#VALUE!");
    expect(calc("=AVERAGE(B2:B5)", DATA)).toBe(10.5);
    expect(calc("=AVERAGE(A1:A5)", DATA)).toBe("#DIV/0!");
    expect(calc("=MIN(B2:B5)", DATA)).toBe(3);
    expect(calc("=MAX(B2:B5, 100)", DATA)).toBe(100);
    expect(calc("=PRODUCT(2,3,4)")).toBe(24);
    expect(calc("=MEDIAN(B2:B5)", DATA)).toBe(9.5);
    expect(calc("=MEDIAN(5,1,3)")).toBe(3);
  });
  it("COUNT and COUNTA", () => {
    expect(calc("=COUNT(A1:C5)", DATA)).toBe(8);
    expect(calc("=COUNTA(A1:C5)", DATA)).toBe(15);
    expect(calc("=COUNTA(A1:A9)", DATA)).toBe(5);
    expect(calc('=COUNT(1,"2","x")')).toBe(2);
  });
  it("supports whole-column ranges", () => {
    expect(calc("=SUM(B:B)", DATA)).toBe(42);
    expect(calc("=COUNTA(A:C)", DATA)).toBe(15);
  });
});

describe("logical functions", () => {
  it("IF", () => {
    expect(calc('=IF(B2>2,"big","small")', DATA)).toBe("big");
    expect(calc('=IF(B2>5,"big","small")', DATA)).toBe("small");
    expect(calc("=IF(FALSE,1)")).toBe(false);
    expect(calc("=IF(1,2,3)")).toBe(2);
    expect(calc("=IF(TRUE,1,1/0)")).toBe(1);
    expect(calc('=IF(B2>5,"a",IF(B2>2,"b","c"))', DATA)).toBe("b");
  });
  it("IFERROR", () => {
    expect(calc('=IFERROR(1/0,"oops")')).toBe("oops");
    expect(calc('=IFERROR(4/2,"oops")')).toBe(2);
    expect(calc('=IFERROR(VLOOKUP("zzz",A2:C5,2,FALSE),0)', DATA)).toBe(0);
  });
  it("AND, OR, NOT", () => {
    expect(calc("=AND(TRUE,1,2>1)")).toBe(true);
    expect(calc("=AND(TRUE,FALSE)")).toBe(false);
    expect(calc("=OR(FALSE,0)")).toBe(false);
    expect(calc("=OR(FALSE,B2=3)", DATA)).toBe(true);
    expect(calc("=NOT(TRUE)")).toBe(false);
    expect(calc("=NOT(0)")).toBe(true);
    expect(calc("=AND(1/0,TRUE)")).toBe("#DIV/0!");
  });
  it("IS functions", () => {
    expect(calc("=ISBLANK(Q1)")).toBe(true);
    expect(calc("=ISNUMBER(B2)", DATA)).toBe(true);
    expect(calc("=ISTEXT(A2)", DATA)).toBe(true);
    expect(calc("=ISERROR(1/0)")).toBe(true);
  });
});

describe("lookup functions", () => {
  it("VLOOKUP exact and approximate", () => {
    expect(calc('=VLOOKUP("banana",A2:C5,2,FALSE)', DATA)).toBe(12);
    expect(calc('=VLOOKUP("BANANA",A2:C5,3,0)', DATA)).toBe(0.25);
    expect(calc('=VLOOKUP("kiwi",A2:C5,2,FALSE)', DATA)).toBe("#N/A");
    expect(calc('=VLOOKUP("apple",A2:C5,9,FALSE)', DATA)).toBe("#REF!");
    const tiers = { A1: "0", B1: "low", A2: "50", B2: "mid", A3: "90", B3: "high" };
    expect(calc("=VLOOKUP(75,A1:B3,2)", tiers)).toBe("mid");
    expect(calc("=VLOOKUP(90,A1:B3,2,TRUE)", tiers)).toBe("high");
    expect(calc("=VLOOKUP(-1,A1:B3,2)", tiers)).toBe("#N/A");
  });
  it("HLOOKUP", () => {
    expect(calc('=HLOOKUP("Price",A1:C5,3,FALSE)', DATA)).toBe(0.25);
    expect(calc('=HLOOKUP("Nope",A1:C5,2,FALSE)', DATA)).toBe("#N/A");
  });
  it("INDEX and MATCH", () => {
    expect(calc("=INDEX(A1:C5,3,2)", DATA)).toBe(12);
    expect(calc("=INDEX(A2:A5,3)", DATA)).toBe("cherry");
    expect(calc("=INDEX(A1:C1,2)", DATA)).toBe("Qty");
    expect(calc("=INDEX(A1:C5,9,1)", DATA)).toBe("#REF!");
    expect(calc('=MATCH("cherry",A1:A5,0)', DATA)).toBe(4);
    expect(calc('=MATCH("Price",A1:C1,0)', DATA)).toBe(3);
    expect(calc('=MATCH("nope",A1:A5,0)', DATA)).toBe("#N/A");
    expect(calc("=MATCH(8,A1:A3)", { A1: "1", A2: "5", A3: "10" })).toBe(2);
    expect(calc('=INDEX(C1:C5,MATCH("cherry",A1:A5,0))', DATA)).toBe(4);
  });
});

describe("conditional aggregates", () => {
  it("SUMIF", () => {
    expect(calc('=SUMIF(B2:B5,">5")', DATA)).toBe(39);
    expect(calc('=SUMIF(A2:A5,"apple",B2:B5)', DATA)).toBe(23);
    expect(calc('=SUMIF(A2:A5,"<>apple",B2:B5)', DATA)).toBe(19);
    expect(calc('=SUMIF(A2:A5,"*an*",B2:B5)', DATA)).toBe(12);
    expect(calc("=SUMIF(B2:B5,12)", DATA)).toBe(12);
    expect(calc('=SUMIF(B2:B5,"<="&B4)', DATA)).toBe(10);
  });
  it("COUNTIF", () => {
    expect(calc('=COUNTIF(A2:A5,"apple")', DATA)).toBe(2);
    expect(calc('=COUNTIF(B2:B5,">=7")', DATA)).toBe(3);
    expect(calc('=COUNTIF(B2:B5,"<>3")', DATA)).toBe(3);
    expect(calc('=COUNTIF(A2:A5,"<>x")', DATA)).toBe(4);
    expect(calc('=COUNTIF(A2:A9,"")', DATA)).toBe(4);
  });
  it("AVERAGEIF", () => {
    expect(calc('=AVERAGEIF(A2:A5,"apple",C2:C5)', DATA)).toBeCloseTo(1.45);
    expect(calc('=AVERAGEIF(B2:B5,"<10")', DATA)).toBe(5);
    expect(calc('=AVERAGEIF(B2:B5,">100")', DATA)).toBe("#DIV/0!");
  });
});

describe("math functions", () => {
  it("rounds", () => {
    expect(calc("=ROUND(2.567,2)")).toBe(2.57);
    expect(calc("=ROUND(2.5)")).toBe(3);
    expect(calc("=ROUND(-2.5)")).toBe(-3);
    expect(calc("=ROUND(1.005,2)")).toBe(1.01);
    expect(calc("=ROUND(1234,-2)")).toBe(1200);
    expect(calc("=ROUNDUP(2.01,0)")).toBe(3);
    expect(calc("=ROUNDUP(-2.01,0)")).toBe(-3);
    expect(calc("=ROUNDUP(2.3,1)")).toBe(2.3);
    expect(calc("=ROUNDDOWN(2.99,0)")).toBe(2);
    expect(calc("=ROUNDDOWN(2.567,2)")).toBe(2.56);
  });
  it("ABS, SQRT, POWER, MOD, INT", () => {
    expect(calc("=ABS(-4)")).toBe(4);
    expect(calc("=SQRT(16)")).toBe(4);
    expect(calc("=SQRT(-1)")).toBe("#NUM!");
    expect(calc("=POWER(2,10)")).toBe(1024);
    expect(calc("=MOD(10,3)")).toBe(1);
    expect(calc("=MOD(-1,3)")).toBe(2);
    expect(calc("=MOD(5,0)")).toBe("#DIV/0!");
    expect(calc("=INT(2.9)")).toBe(2);
    expect(calc("=INT(-2.1)")).toBe(-3);
  });
});

describe("text functions", () => {
  it("CONCAT, LEN, case and TRIM", () => {
    expect(calc('=CONCAT("a",1,"b")')).toBe("a1b");
    expect(calc("=CONCATENATE(A2,\" \",A3)", DATA)).toBe("apple banana");
    expect(calc("=CONCAT(A2:A4)", DATA)).toBe("applebananacherry");
    expect(calc('=LEN("hello")')).toBe(5);
    expect(calc("=LEN(123)")).toBe(3);
    expect(calc('=UPPER("abc")')).toBe("ABC");
    expect(calc('=LOWER("ABC")')).toBe("abc");
    expect(calc('=TRIM("  a   b  ")')).toBe("a b");
  });
  it("LEFT, RIGHT, MID", () => {
    expect(calc('=LEFT("hello",2)')).toBe("he");
    expect(calc('=LEFT("hello")')).toBe("h");
    expect(calc('=RIGHT("hello",3)')).toBe("llo");
    expect(calc('=RIGHT("hello")')).toBe("o");
    expect(calc('=MID("hello",2,3)')).toBe("ell");
    expect(calc('=MID("hello",0,3)')).toBe("#VALUE!");
  });
  it("TODAY and NOW", () => {
    expect(formatDate(Number(calc("=TODAY()")))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatDate(Number(calc("=NOW()")), true)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});

describe("errors", () => {
  it("produces error values", () => {
    expect(calc("=1/0")).toBe("#DIV/0!");
    expect(calc("=NOPE(1)")).toBe("#NAME?");
    expect(calc("=foo")).toBe("#NAME?");
    expect(calc('="a"*2')).toBe("#VALUE!");
    expect(calc("=1+")).toBe("#ERROR!");
    expect(calc("=(1+2")).toBe("#ERROR!");
    expect(calc('="abc')).toBe("#ERROR!");
    expect(calc("=SUM(1,2")).toBe("#ERROR!");
    expect(calc("=1 2")).toBe("#ERROR!");
    expect(calc("=#REF!+1")).toBe("#REF!");
    expect(calc("=IF()")).toBe("#N/A");
  });
  it("propagates errors through references and functions", () => {
    const e = sheet({ A1: "=1/0", A2: "=A1+1", A3: "=SUM(A1:A2)", A4: "=IFERROR(A3,-1)", A5: '=A1&"x"' });
    expect(get(e, "A2")).toBe("#DIV/0!");
    expect(get(e, "A3")).toBe("#DIV/0!");
    expect(get(e, "A4")).toBe(-1);
    expect(get(e, "A5")).toBe("#DIV/0!");
  });
  it("implements every function the AI layer advertises", () => {
    for (const name of SUPPORTED_FUNCTIONS) expect(FUNCTION_NAMES).toContain(name);
  });
});

describe("cycles", () => {
  it("flags self references and loops", () => {
    const e = sheet({ A1: "=A1+1", B1: "=B2", B2: "=B3", B3: "=B1", C1: "=B1+1", D1: "5", D2: "=D1*2" });
    expect(get(e, "A1")).toBe("#CYCLE!");
    expect(get(e, "B1")).toBe("#CYCLE!");
    expect(get(e, "B2")).toBe("#CYCLE!");
    expect(get(e, "B3")).toBe("#CYCLE!");
    expect(get(e, "C1")).toBe("#CYCLE!");
    expect(get(e, "D2")).toBe(10);
  });
  it("detects a cycle through a range", () => {
    const e = sheet({ A1: "1", A2: "2", A3: "=SUM(A1:A3)" });
    expect(get(e, "A3")).toBe("#CYCLE!");
  });
  it("recovers when the cycle is broken", () => {
    const e = sheet({ A1: "=B1", B1: "=A1", C1: "=A1+1" });
    expect(get(e, "C1")).toBe("#CYCLE!");
    e.setCell(1 - 1, 1, "4");
    expect(get(e, "A1")).toBe(4);
    expect(get(e, "B1")).toBe(4);
    expect(get(e, "C1")).toBe(5);
  });
});

describe("incremental recalculation", () => {
  const refs = (updates: { row: number; col: number }[]) => updates.map((u) => refToA1(u.row, u.col)).sort();

  it("returns only the cells whose value changed", () => {
    const e = sheet({ A1: "1", A2: "2", A3: "=A1+A2", B1: "=A3*2", C1: "=A2", D1: "99", D2: "=D1+1" });
    const updates = e.setCell(0, 0, "10");
    expect(refs(updates)).toEqual(["A1", "A3", "B1"]);
    expect(updates.find((u) => u.row === 0 && u.col === 1)!.value).toBe(24);
    expect(get(e, "D2")).toBe(100);
  });
  it("skips downstream cells whose value stays the same", () => {
    const e = sheet({ A1: "5", B1: "=A1>0", C1: '=IF(B1,"pos","neg")' });
    expect(refs(e.setCell(0, 0, "7"))).toEqual(["A1"]);
    expect(refs(e.setCell(0, 0, "-7"))).toEqual(["A1", "B1", "C1"]);
    expect(e.setCell(0, 0, "-7")).toEqual([]);
  });
  it("recalculates dependents of ranges", () => {
    const e = sheet({ A1: "1", A2: "2", A3: "3", B1: "=SUM(A1:A3)", B2: "=B1*10", C1: "=SUM(A:A)" });
    expect(get(e, "B1")).toBe(6);
    const updates = e.setCell(1, 0, "20");
    expect(refs(updates)).toEqual(["A2", "B1", "B2", "C1"]);
    expect(get(e, "B2")).toBe(240);
    e.setCell(9, 0, "100");
    expect(get(e, "B1")).toBe(24);
    expect(get(e, "C1")).toBe(124);
  });
  it("handles cleared and replaced cells", () => {
    const e = sheet({ A1: "3", B1: "=A1*2", C1: "=SUM(A1:B1)" });
    expect(get(e, "C1")).toBe(9);
    e.setCell(0, 0, "");
    expect(get(e, "A1")).toBeNull();
    expect(get(e, "B1")).toBe(0);
    e.setCell(0, 1, "=A1+1");
    e.setCell(0, 0, "4");
    expect(get(e, "B1")).toBe(5);
    expect(get(e, "C1")).toBe(9);
    e.setCell(0, 1, "plain");
    expect(refs(e.setCell(0, 0, "5"))).toEqual(["A1", "C1"]);
    expect(e.size).toBe(3);
  });
  it("applies a batch in dependency order regardless of input order", () => {
    const e = new SheetEngine();
    e.setMany([
      { row: 2, col: 0, raw: "=A2*2" },
      { row: 1, col: 0, raw: "=A1+1" },
      { row: 0, col: 0, raw: "1" },
    ]);
    expect(get(e, "A3")).toBe(4);
  });
  it("stays fast on a long dependency chain and large sheets", () => {
    const e = new SheetEngine();
    const rows = 20000;
    const inputs = [{ row: 0, col: 0, raw: "1" }];
    for (let r = 1; r < rows; r++) inputs.push({ row: r, col: 0, raw: `=A${r}+1` });
    for (let r = 0; r < rows; r++) inputs.push({ row: r, col: 1, raw: `=A${r + 1}*2` }, { row: r, col: 2, raw: String(r) });
    e.setMany(inputs);
    expect(get(e, `A${rows}`)).toBe(rows);
    expect(get(e, `B${rows}`)).toBe(rows * 2);

    const t0 = performance.now();
    const leaf = e.setCell(rows - 1, 2, "123");
    const single = performance.now() - t0;
    expect(leaf).toHaveLength(1);
    expect(single).toBeLessThan(20);

    const t1 = performance.now();
    const all = e.setCell(0, 0, "2");
    expect(all).toHaveLength(rows * 2);
    expect(get(e, `A${rows}`)).toBe(rows + 1);
    expect(performance.now() - t1).toBeLessThan(2000);
  });
});

describe("shiftFormula", () => {
  it("moves relative references", () => {
    expect(shiftFormula("=A1+B2", 1, 1)).toBe("=B2+C3");
    expect(shiftFormula("=SUM(A1:A3)*2", 0, 2)).toBe("=SUM(C1:C3)*2");
    expect(shiftFormula("=a1", 2, 0)).toBe("=A3");
  });
  it("respects absolute markers", () => {
    expect(shiftFormula("=$A$1+A1", 3, 3)).toBe("=$A$1+D4");
    expect(shiftFormula("=$A1+A$1", 1, 1)).toBe("=$A2+B$1");
    expect(shiftFormula("=SUM($A$1:A5)", 5, 0)).toBe("=SUM($A$1:A10)");
  });
  it("leaves strings, functions and non-formulas alone", () => {
    expect(shiftFormula('=IF(A1="A1",LOG10(1),B1)', 1, 0)).toBe('=IF(A2="A1",LOG10(1),B2)');
    expect(shiftFormula("A1", 1, 1)).toBe("A1");
    expect(shiftFormula("=A1", 0, 0)).toBe("=A1");
    expect(shiftFormula("=SUM(A:A)", 3, 1)).toBe("=SUM(B:B)");
  });
  it("marks references pushed off the sheet", () => {
    expect(shiftFormula("=A1+B5", -1, 0)).toBe("=#REF!+B4");
    expect(shiftFormula("=B2", 0, -5)).toBe("=#REF!");
  });
});

describe("restructureFormula", () => {
  it("moves references when rows or columns are inserted", async () => {
    const { restructureFormula } = await import("../src/formula");
    expect(restructureFormula("=A1+A5+$B$7", "row", 2, 2)).toBe("=A1+A7+$B$9");
    expect(restructureFormula("=SUM(A1:A5)", "row", 2, 1)).toBe("=SUM(A1:A6)");
    expect(restructureFormula("=B1+C1", "col", 1, 1)).toBe("=C1+D1");
    expect(restructureFormula('="A5"&A5', "row", 0, 1)).toBe('="A5"&A6');
  });
  it("shrinks ranges and marks deleted references", async () => {
    const { restructureFormula } = await import("../src/formula");
    expect(restructureFormula("=A1+A3+A5", "row", 2, -1)).toBe("=A1+#REF!+A4");
    expect(restructureFormula("=SUM(A1:A5)", "row", 3, -2)).toBe("=SUM(A1:A3)");
    expect(restructureFormula("=SUM(A2:A3)", "row", 1, -2)).toBe("=SUM(#REF!)");
    expect(restructureFormula("=SUM(B:D)", "col", 2, -1)).toBe("=SUM(B:C)");
  });
});

describe("references across tabs", () => {
  const book = () => {
    const wb = new WorkbookEngine();
    wb.setSheets([{ id: "a", name: "Summary" }, { id: "b", name: "Sales" }, { id: "c", name: "Q1 totals" }]);
    return wb;
  };

  it("reads a cell and a range on another tab and follows edits there", () => {
    const wb = book();
    wb.setCells({ b: [{ row: 0, col: 0, raw: "10" }, { row: 1, col: 0, raw: "20" }], a: [{ row: 0, col: 0, raw: "=Sales!A1*2" }, { row: 1, col: 0, raw: "=SUM(Sales!A1:A9)" }] });
    expect(wb.getValue("a", 0, 0)).toBe(20);
    expect(wb.getValue("a", 1, 0)).toBe(30);
    const updates = wb.setCell("b", 0, 0, "100");
    expect(updates.map((u) => `${u.sheetId}:${u.row},${u.col}=${String(u.value)}`).sort()).toEqual(["a:0,0=200", "a:1,0=120", "b:0,0=100"]);
  });

  it("accepts quoted tab names, whole columns and any letter case", () => {
    const wb = book();
    wb.setCells({ c: [{ row: 0, col: 1, raw: "7" }, { row: 4, col: 1, raw: "3" }], a: [{ row: 0, col: 0, raw: "='Q1 totals'!B1" }, { row: 1, col: 0, raw: "=sum('q1 TOTALS'!B:B)" }] });
    expect(wb.getValue("a", 0, 0)).toBe(7);
    expect(wb.getValue("a", 1, 0)).toBe(10);
  });

  it("gives #REF! for a tab that does not exist, and recovers when it appears or is renamed", () => {
    const wb = book();
    wb.setCell("a", 0, 0, "=Costs!A1+1");
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.REF);
    wb.setCell("d", 0, 0, "5");
    wb.setSheets([{ id: "a", name: "Summary" }, { id: "b", name: "Sales" }, { id: "d", name: "Costs" }]);
    expect(wb.getValue("a", 0, 0)).toBe(6);
    wb.setSheets([{ id: "a", name: "Summary" }, { id: "d", name: "Spend" }]);
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.REF);
  });

  it("recomputes other tabs when a tab is dropped", () => {
    const wb = book();
    wb.setCells({ b: [{ row: 0, col: 0, raw: "4" }], a: [{ row: 0, col: 0, raw: "=Sales!A1" }] });
    wb.dropSheet("b");
    wb.setSheets([{ id: "a", name: "Summary" }]);
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.REF);
  });

  it("finds a loop that runs through two tabs", () => {
    const wb = book();
    wb.setCells({ a: [{ row: 0, col: 0, raw: "=Sales!A1" }], b: [{ row: 0, col: 0, raw: "=Summary!A1" }] });
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.CYCLE);
    expect(wb.getValue("b", 0, 0)).toEqual(ERR.CYCLE);
  });

  it("reports what a cell reads and what reads it", () => {
    const wb = book();
    wb.setCells({ b: [{ row: 0, col: 0, raw: "1" }, { row: 1, col: 0, raw: "2" }], a: [{ row: 0, col: 0, raw: "=Sales!A1+SUM(Sales!A1:A2)" }] });
    expect(wb.precedents("a", 0, 0)).toEqual([
      { sheetId: "b", r1: 0, c1: 0, r2: 0, c2: 0 },
      { sheetId: "b", r1: 0, c1: 0, r2: 1, c2: 0 },
    ]);
    expect(wb.dependents("b", 1, 0)).toEqual([{ sheetId: "a", row: 0, col: 0 }]);
  });

  it("tries a formula without keeping it", () => {
    const wb = book();
    wb.setCells({ b: [{ row: 0, col: 0, raw: "8" }], a: [{ row: 0, col: 0, raw: "=#REF!+1" }, { row: 1, col: 0, raw: "=A1*2" }] });
    expect(wb.tryFormula("a", 0, 0, "=Sales!A1+1")).toEqual({ value: 9, changed: 1, errors: 0 });
    expect(wb.getRaw("a", 0, 0)).toBe("=#REF!+1");
    expect(wb.getValue("a", 1, 0)).toEqual(ERR.REF);
    expect(wb.tryFormula("a", 0, 0, "=A2").value).toEqual(ERR.CYCLE);
  });
});

describe("rewriting formulas when the sheet changes", () => {
  const on = (name: string) => (sheet: string | undefined) => sheet !== undefined && sheet.toLowerCase() === name.toLowerCase();

  it("leaves another tab's references alone when rows move on this tab", () => {
    expect(restructureFormula("=A5+Sales!A5", "row", 2, 1)).toBe("=A6+Sales!A5");
  });

  it("moves only the references to the tab that changed, seen from another tab", () => {
    expect(restructureFormula("=A5+Sales!A5+SUM(Sales!A1:A9)", "row", 2, 1, on("Sales"))).toBe("=A5+Sales!A6+SUM(Sales!A1:A10)");
    expect(restructureFormula("='Q1 totals'!$B$3", "col", 0, 2, on("q1 totals"))).toBe("='Q1 totals'!$D$3");
  });

  it("keeps the tab name when the cell it names is deleted", () => {
    const broken = restructureFormula("=Sales!B2*2", "row", 1, -1, on("Sales"));
    expect(broken).toBe("=Sales!#REF!*2");
    expect(hasBrokenRef(broken)).toBe(true);
    const wb = new WorkbookEngine();
    wb.setSheets([{ id: "a", name: "Summary" }, { id: "b", name: "Sales" }]);
    wb.setCell("a", 0, 0, broken);
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.REF);
  });

  it("shows #REF!, not a syntax error, for a range that lost its cells", () => {
    const wb = new WorkbookEngine();
    wb.setCells({ a: [{ row: 0, col: 0, raw: "=SUM(#REF!:#REF!)" }, { row: 1, col: 0, raw: "=SUM(#REF!:B4)+SUM(B4:#REF!)" }] });
    expect(wb.getValue("a", 0, 0)).toEqual(ERR.REF);
    expect(wb.getValue("a", 1, 0)).toEqual(ERR.REF);
  });

  it("renames a tab inside formulas, quoting when needed", () => {
    expect(renameSheetInFormula("=Sales!A1+SUM(sales!B:B)+Other!A1", "Sales", "2024 sales")).toBe("='2024 sales'!A1+SUM('2024 sales'!B:B)+Other!A1");
    // "Q1" is also a cell address, so it stays quoted.
    expect(renameSheetInFormula("='Q1 totals'!A1", "Q1 totals", "Q1")).toBe("='Q1'!A1");
    expect(renameSheetInFormula("='Q1 totals'!A1", "Q1 totals", "Totals")).toBe("=Totals!A1");
    expect(renameSheetInFormula("=A1+1", "Sales", "X")).toBe("=A1+1");
    expect(quoteSheetName("It's")).toBe("'It''s'");
    expect(quoteSheetName("A1")).toBe("'A1'");
  });

  it("follows cells that were moved, anchored or not", () => {
    const from = { r1: 0, c1: 0, r2: 1, c2: 0 };
    expect(moveFormulaRefs("=A1+$A$2+A3+SUM(A1:A2)+SUM(A1:A3)", from, 4, 2)).toBe("=C5+$C$6+A3+SUM(C5:C6)+SUM(A1:A3)");
    expect(moveFormulaRefs("=Sales!A1+A1", from, 0, 1, on("Sales"))).toBe("=Sales!B1+A1");
    // A formula cut to another tab keeps reading the cells that stayed behind.
    expect(moveFormulaRefs("=Z1+A1+SUM(Y1:Y9)+Other!B2", from, 0, 0, undefined, null, "Sheet 1")).toBe("='Sheet 1'!Z1+A1+SUM('Sheet 1'!Y1:Y9)+Other!B2");
  });

  it("names the new tab when cells move to another tab, and drops the name when they land on the formula's own", () => {
    const from = { r1: 0, c1: 0, r2: 0, c2: 0 };
    expect(moveFormulaRefs("=A1*2", from, 2, 0, undefined, "Archive")).toBe("=Archive!A3*2");
    expect(moveFormulaRefs("=Sales!A1*2", from, 2, 0, on("Sales"), null)).toBe("=A3*2");
  });
});

describe("dates", () => {
  const value = (cells: Record<string, string>, at: string) => {
    const engine = sheet(cells);
    const pos = parseA1(at)!;
    return engine.getValue(pos.row, pos.col);
  };

  it("reads typed dates as day numbers, matching other spreadsheets", () => {
    expect(parseLiteral("2026-03-09")).toBe(46090);
    expect(parseLiteral("3/9/2026")).toBe(46090);
    expect(parseLiteral("9 Mar 2026")).toBe(46090);
    expect(parseLiteral("March 9, 2026")).toBe(46090);
    expect(parseLiteral("2026-03-09 12:00")).toBe(46090.5);
    expect(formatDate(46090)).toBe("2026-03-09");
    expect(formatDate(46090.5)).toBe("2026-03-09 12:00");
  });

  it("reads day-first dates where the text leaves no doubt, and writes dates in other formats", () => {
    expect(parseLiteral("31/12/2026")).toBe(parseLiteral("2026-12-31"));
    expect(parseLiteral("09.03.2026")).toBe(46090);
    expect(parseLiteral("31-12-2026")).toBe(parseLiteral("2026-12-31"));
    expect(parseLiteral("31/02/2026")).toBe("31/02/2026");
    expect(dayFirstToIso("03/09/2026")).toBe("2026-09-03");
    expect(dayFirstToIso("3/9/2026 14:30")).toBe("2026-09-03 14:30");
    expect(dayFirstToIso("31/02/2026")).toBeNull();
    expect(dayFirstToIso("hello")).toBeNull();
    expect(formatDateAs(46090, "dmy")).toBe("09/03/2026");
    expect(formatDateAs(46090, "mdy")).toBe("03/09/2026");
    expect(formatDateAs(46090, "dmy-dot")).toBe("09.03.2026");
    expect(formatDateAs(46090, "ymd-slash")).toBe("2026/03/09");
    expect(formatDateAs(46090, "d-mon-y")).toBe("9 Mar 2026");
    expect(formatDateAs(46090, "month-d-y")).toBe("March 9, 2026");
    expect(formatDateAs(46090.5, "d-month-y")).toBe("9 March 2026 12:00");
    expect(formatDateAs(46090, "nonsense")).toBe("2026-03-09");
    expect(parseLiteral("€1,234.50")).toBe(1234.5);
    expect(parseLiteral("£5")).toBe(5);
  });

  it("rewrites numbers typed with a decimal comma", () => {
    expect(commaNumberToPlain("12,50")).toBe("12.50");
    expect(commaNumberToPlain("1.234,50")).toBe("1234.50");
    expect(commaNumberToPlain("1 234,5")).toBe("1234.5");
    expect(commaNumberToPlain("-0,5")).toBe("-0.5");
    expect(commaNumberToPlain(",5")).toBe("0.5");
    expect(commaNumberToPlain("12,5%")).toBe("12.5%");
    expect(commaNumberToPlain("12,50 €")).toBe("€12.50");
    expect(commaNumberToPlain("1.234 €")).toBe("€1234");
    expect(commaNumberToPlain("€12,50")).toBe("€12.50");
    expect(commaNumberToPlain("12.5")).toBeNull();
    expect(commaNumberToPlain("1.234")).toBe("1234");
    expect(commaNumberToPlain("1.234.567")).toBe("1234567");
    expect(commaNumberToPlain("1.23")).toBeNull();
    expect(commaNumberToPlain("a,b")).toBeNull();
    expect(commaNumberToPlain("1,2,3")).toBeNull();
    expect(commaNumberToPlain("Berlin, Paris")).toBeNull();
    expect(parseLiteral(commaNumberToPlain("1.234,50")!)).toBe(1234.5);
  });

  it("leaves text that is not a real date alone", () => {
    expect(parseLiteral("2026-02-30")).toBe("2026-02-30");
    expect(parseLiteral("1/2")).toBe("1/2");
    expect(parseLiteral("Marble 9, 2026")).toBe("Marble 9, 2026");
    expect(parseLiteral("'2026-03-09")).toBe("2026-03-09");
  });

  it("does arithmetic and comparisons on dates", () => {
    expect(value({ A1: "2026-03-09", A2: "2026-03-01", B1: "=A1-A2" }, "B1")).toBe(8);
    expect(value({ A1: "2026-03-09", B1: '=A1>"2026-01-01"' }, "B1")).toBe(true);
    expect(value({ A1: "2026-03-09", B1: "=A1+7" }, "B1")).toBe(46097);
  });

  it("takes dates apart and builds them", () => {
    const cells = { A1: "2026-03-09 14:30" };
    expect(value({ ...cells, B1: "=YEAR(A1)*10000+MONTH(A1)*100+DAY(A1)" }, "B1")).toBe(20260309);
    expect(value({ ...cells, B1: "=HOUR(A1)*100+MINUTE(A1)" }, "B1")).toBe(1430);
    expect(value({ B1: "=DATE(2026,3,9)" }, "B1")).toBe(46090);
    expect(value({ B1: "=DATE(2026,14,1)" }, "B1")).toBe(parseLiteral("2027-02-01"));
    expect(value({ ...cells, B1: "=WEEKDAY(A1)" }, "B1")).toBe(2);
    expect(value({ ...cells, B1: "=WEEKDAY(A1,2)" }, "B1")).toBe(1);
    expect(value({ B1: '=DATEVALUE("2026-03-09 14:30")' }, "B1")).toBe(46090);
  });

  it("moves by months and finds month ends", () => {
    expect(value({ A1: "2026-01-31", B1: "=EDATE(A1,1)" }, "B1")).toBe(parseLiteral("2026-02-28"));
    expect(value({ A1: "2026-01-15", B1: "=EOMONTH(A1,1)" }, "B1")).toBe(parseLiteral("2026-02-28"));
    expect(value({ A1: "2024-01-15", B1: "=EOMONTH(A1,1)" }, "B1")).toBe(parseLiteral("2024-02-29"));
    expect(value({ A1: "2026-03-15", B1: "=EDATE(A1,-3)" }, "B1")).toBe(parseLiteral("2025-12-15"));
  });

  it("measures the time between dates", () => {
    const cells = { A1: "2024-01-31", A2: "2026-03-09" };
    expect(value({ ...cells, B1: "=DAYS(A2,A1)" }, "B1")).toBe(768);
    expect(value({ ...cells, B1: '=DATEDIF(A1,A2,"Y")' }, "B1")).toBe(2);
    expect(value({ ...cells, B1: '=DATEDIF(A1,A2,"M")' }, "B1")).toBe(25);
    expect(value({ ...cells, B1: '=DATEDIF(A1,A2,"YM")' }, "B1")).toBe(1);
    expect(value({ A1: "2026-03-09", A2: "2026-03-20", B1: "=NETWORKDAYS(A1,A2)" }, "B1")).toBe(10);
    expect(value({ A1: "2026-03-09", A2: "2026-03-20", A3: "2026-03-11", B1: "=NETWORKDAYS(A1,A2,A3)" }, "B1")).toBe(9);
    expect(value({ A1: "2026-03-06", B1: "=WORKDAY(A1,1)" }, "B1")).toBe(parseLiteral("2026-03-09"));
  });

  it("gives today as a whole day number", () => {
    const today = value({ A1: "=TODAY()" }, "A1") as number;
    expect(Number.isInteger(today)).toBe(true);
    expect(today).toBeGreaterThan(46000);
    expect(value({ A1: "=NOW()-TODAY()" }, "A1")).toBeLessThan(1);
  });

  it("writes numbers and dates as text in a pattern", () => {
    expect(value({ A1: "1234.5", B1: '=TEXT(A1,"#,##0.00")' }, "B1")).toBe("1,234.50");
    expect(value({ A1: "0.256", B1: '=TEXT(A1,"0.0%")' }, "B1")).toBe("25.6%");
    expect(value({ A1: "1234.5", B1: '=TEXT(A1,"$#,##0")' }, "B1")).toBe("$1,235");
    expect(value({ A1: "2026-03-09 14:05", B1: '=TEXT(A1,"mmm d, yyyy")' }, "B1")).toBe("Mar 9, 2026");
    expect(value({ A1: "2026-03-09 14:05", B1: '=TEXT(A1,"dddd dd/mm/yy hh:mm")' }, "B1")).toBe("Monday 09/03/26 14:05");
    expect(value({ A1: "2026-03-09 14:05", B1: '=TEXT(A1,"h:mm AM/PM")' }, "B1")).toBe("2:05 PM");
  });
});

describe("more functions", () => {
  const data = {
    A1: "Region", B1: "Item", C1: "Units", D1: "Date",
    A2: "North", B2: "Apple", C2: "10", D2: "2026-01-05",
    A3: "South", B3: "Pear", C3: "4", D3: "2026-02-10",
    A4: "North", B4: "Pear", C4: "7", D4: "2026-03-15",
    A5: "North", B5: "Apple", C5: "3", D5: "2026-03-20",
  };
  const value = (formula: string) => sheet({ ...data, F1: formula }).getValue(0, 5);

  it("adds, counts and averages on several conditions", () => {
    expect(value('=SUMIFS(C2:C5,A2:A5,"North",B2:B5,"Apple")')).toBe(13);
    expect(value('=COUNTIFS(A2:A5,"North",C2:C5,">5")')).toBe(2);
    expect(value('=AVERAGEIFS(C2:C5,A2:A5,"North")')).toBeCloseTo(20 / 3);
    expect(value('=MAXIFS(C2:C5,B2:B5,"Pear")')).toBe(7);
    expect(value('=MINIFS(C2:C5,A2:A5,"North")')).toBe(3);
    expect(value('=SUMIFS(C2:C5,D2:D5,">=2026-03-01")')).toBe(10);
    expect(value('=SUMIF(D2:D5,"<2026-03-01",C2:C5)')).toBe(14);
  });

  it("looks things up with XLOOKUP", () => {
    expect(value('=XLOOKUP("Pear",B2:B5,C2:C5)')).toBe(4);
    expect(value('=XLOOKUP("Plum",B2:B5,C2:C5,"none")')).toBe("none");
    expect(isError(value('=XLOOKUP("Plum",B2:B5,C2:C5)'))).toBe(true);
    expect(value("=XLOOKUP(5,C2:C5,B2:B5,,-1)")).toBe("Pear");
    expect(value("=XLOOKUP(5,C2:C5,A2:A5,,1)")).toBe("North");
  });

  it("chooses between cases", () => {
    expect(value('=IFS(C2>20,"big",C2>5,"mid",TRUE,"small")')).toBe("mid");
    expect(value('=SWITCH(A3,"North",1,"South",2,0)')).toBe(2);
    expect(value('=SWITCH("East","North",1,"South",2,0)')).toBe(0);
    expect(value('=IFNA(VLOOKUP("x",A2:C5,3,FALSE),"missing")')).toBe("missing");
    expect(value('=ISNA(MATCH("x",A2:A5,0))')).toBe(true);
  });

  it("ranks and multiplies", () => {
    expect(value("=SUMPRODUCT(C2:C5,C2:C5)")).toBe(174);
    expect(value("=LARGE(C2:C5,2)")).toBe(7);
    expect(value("=SMALL(C2:C5,1)")).toBe(3);
    expect(value("=RANK(C4,C2:C5)")).toBe(2);
    expect(value("=COUNTUNIQUE(A2:A5)")).toBe(2);
    expect(value("=TRUNC(-3.78,1)")).toBe(-3.7);
    expect(value("=LOG(8,2)")).toBeCloseTo(3);
  });

  it("works on text", () => {
    expect(value('=SUBSTITUTE("a-b-c","-","+")')).toBe("a+b+c");
    expect(value('=SUBSTITUTE("a-b-c","-","+",2)')).toBe("a-b+c");
    expect(value('=REPLACE("abcdef",2,3,"X")')).toBe("aXef");
    expect(value('=FIND("b","abcabc",3)')).toBe(5);
    expect(value('=SEARCH("B?A","abcabca")')).toBe(2);
    expect(isError(value('=FIND("z","abc")'))).toBe(true);
    expect(value('=PROPER("ada o\'neil-smith")')).toBe("Ada O'neil-Smith");
    expect(value('=TEXTJOIN(", ",TRUE,B2:B5)')).toBe("Apple, Pear, Pear, Apple");
    expect(value('=REPT("ab",3)')).toBe("ababab");
    expect(value('=EXACT("a","A")')).toBe(false);
    expect(value('=VALUE("1,234.5")+1')).toBe(1235.5);
  });
});

describe("trying several cells at once", () => {
  it("shows what new formulas would give over new values, and keeps nothing", () => {
    const wb = new WorkbookEngine();
    wb.setSheets([{ id: "a", name: "Sheet1" }]);
    wb.setCell("a", 0, 0, "1");
    const values = wb.tryCells([
      { sheetId: "a", row: 1, col: 0, raw: "2.5" },
      { sheetId: "a", row: 2, col: 0, raw: "=SUM(A1:A2)" },
      { sheetId: "a", row: 3, col: 0, raw: "=A3*B9/B8" },
    ]);
    expect(values[1]).toBe(3.5);
    expect(values[2]).toEqual(ERR.DIV0);
    expect(wb.getRaw("a", 1, 0)).toBeFalsy();
    expect(wb.getRaw("a", 2, 0)).toBeFalsy();
    expect(wb.getValue("a", 0, 0)).toBe(1);
  });
});
