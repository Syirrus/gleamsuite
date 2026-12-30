"use client";
import * as React from "react";
import { ChartColumn, ExternalLink, FileSpreadsheet, PencilLine, RefreshCw, SlidersHorizontal, Table as TableIcon } from "lucide-react";
import {
  CHART_NAMES, chartTitle, fileHref, lookOfChart, suggestKind, withLook, type ChartData, type ChartKind, type FileMeta, type LookPatch, type SlideChart, type SlideElement,
} from "@gleamsuite/core";
import type { SheetNumbers } from "@gleamsuite/core/sheets";
import { chartOfRows, chartRows, toHex6 } from "@gleamsuite/core/slides";
import { Button, ColorPicker, Dialog, IconButton, Input, Menu, Spinner, cn, useToast } from "@gleamsuite/ui";
import { ChartOptions } from "@/components/chart/ChartOptions";
import { ChartView } from "@/components/chart/ChartView";
import { api, errorMessage } from "@/lib/api";
import { askNumbers, freshOf, readFresh, sameNumbers, type FreshNumbers } from "./chartNumbers";
import { copiedTable } from "./tableTools";

type ChartElement = SlideElement & { chart: SlideChart };

/** The button that puts a chart on the slide. */
export function InsertChart({ disabled, onSheet, onType, onTable }: { disabled: boolean; onSheet: () => void; onType: () => void; onTable?: () => void }) {
  return (
    <Menu
      trigger={
        <IconButton label="Insert chart" disabled={disabled}>
          <ChartColumn size={16} />
        </IconButton>
      }
      items={[
        { label: "From a spreadsheet", icon: <FileSpreadsheet size={14} />, onSelect: onSheet },
        { label: "Type or paste numbers", icon: <PencilLine size={14} />, onSelect: onType },
        ...(onTable ? [{ label: "From the selected table", icon: <TableIcon size={14} />, onSelect: onTable }] : []),
      ]}
    />
  );
}

/* ------------------------------ from a spreadsheet ------------------------------ */

const ROW = "flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 disabled:opacity-60";

export function SheetChartDialog({ onPick, onClose }: { onPick: (chart: SlideChart) => void; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  const [files, setFiles] = React.useState<FileMeta[] | null>(null);
  const [file, setFile] = React.useState<FileMeta | null>(null);
  const [book, setBook] = React.useState<SheetNumbers | null>(null);
  const [picked, setPicked] = React.useState<{ key: string; chart: SlideChart } | null>(null);
  const [error, setError] = React.useState("");
  const turn = React.useRef(0);

  React.useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => {
        const word = q.trim();
        api<{ files: FileMeta[] }>(word ? `/files?kind=sheet&q=${encodeURIComponent(word)}` : "/files?view=recent&kind=sheet").then(
          (r) => live && setFiles(r.files.filter((f) => f.kind === "sheet")),
          () => live && setFiles([]),
        );
      },
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);

  /** Reads a tab or a chart of the file, and shows how it will look. */
  const take = async (from: FileMeta, key: string, ask: Parameters<typeof askNumbers>[1], like?: SheetNumbers["charts"][number]) => {
    const mine = ++turn.current;
    setError("");
    setPicked(null);
    try {
      const got = await askNumbers(from.id, ask);
      if (mine !== turn.current) return;
      setBook(got);
      const fresh = freshOf(from.id, got);
      if (!fresh) return setError("There is no table with numbers here yet.");
      const own = got.charts.find((c) => c.id === got.found?.chart) ?? like;
      setPicked({ key: key || `tab ${fresh.source.sheet}`, chart: { kind: own?.kind ?? suggestKind(fresh.data), title: own?.title ?? "", ...own?.look, ...fresh } });
    } catch (err) {
      if (mine === turn.current) setError(errorMessage(err));
    }
  };
  const open = (f: FileMeta) => {
    setFile(f);
    setBook(null);
    void take(f, "", {});
  };
  const back = () => {
    turn.current++;
    setFile(null);
    setPicked(null);
    setError("");
  };
  const choice = (key: string, label: string, hint: string, icon: React.ReactNode, onClick: () => void, off = false) => (
    <li key={key}>
      <button type="button" role="radio" aria-checked={picked?.key === key} disabled={off} onClick={onClick} className={cn(ROW, picked?.key === key && "bg-accent/10 text-accent")}>
        {icon}
        <span className="min-w-0 flex-1 truncate" title={label}>{label}</span>
        <span className="shrink-0 text-xs text-muted">{hint}</span>
      </button>
    </li>
  );

  return (
    <Dialog
      open
      onClose={onClose}
      title={file ? file.name : "Chart from a spreadsheet"}
      width={file ? "max-w-2xl" : "max-w-lg"}
      footer={
        <>
          {file && <Button className="mr-auto" onClick={back}>Another spreadsheet</Button>}
          <Button onClick={onClose}>Cancel</Button>
          {file && (
            <Button
              variant="primary"
              disabled={!picked}
              onClick={() => {
                onPick(picked!.chart);
                onClose();
              }}
            >
              Add chart
            </Button>
          )}
        </>
      }
    >
      {!file ? (
        <>
          <Input autoFocus placeholder="Search your spreadsheets" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search spreadsheets" />
          <p className="mt-3 text-xs text-muted">{q.trim() ? "Spreadsheets found" : "Recently opened"}</p>
          <ul className="mt-1 h-72 overflow-y-auto">
            {files === null && <li className="p-2 text-sm text-muted">Loading…</li>}
            {files?.length === 0 && <li className="p-2 text-sm text-muted">{q.trim() ? "No spreadsheets found." : "You have no spreadsheets yet. You can also type the numbers."}</li>}
            {files?.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => open(f)} className={ROW}>
                  <FileSpreadsheet size={16} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div role="radiogroup" aria-label="What to show" className="max-h-72 overflow-y-auto">
            {!book && !error && <p className="p-2 text-sm text-muted">Reading…</p>}
            {!!book?.charts.length && (
              <>
                <p className="text-xs text-muted">Its charts</p>
                <ul className="mt-1 mb-3">
                  {book.charts.map((c) => choice(`chart ${c.id}`, c.said || CHART_NAMES[c.kind], "", <ChartColumn size={16} className="shrink-0" />, () => void take(file, `chart ${c.id}`, { chart: c.id }, c)))}
                </ul>
              </>
            )}
            {book && (
              <>
                <p className="text-xs text-muted">Its tabs</p>
                <ul className="mt-1">
                  {book.sheets.map((s) => choice(`tab ${s.id}`, s.name, s.range ?? "No numbers", <TableIcon size={16} className="shrink-0" />, () => void take(file, `tab ${s.id}`, { sheet: s.id }), !s.range))}
                </ul>
              </>
            )}
          </div>
          <Preview chart={picked?.chart ?? null} error={error} />
        </div>
      )}
    </Dialog>
  );
}

function Preview({ chart, error }: { chart: SlideChart | null; error: string }) {
  const [w, h] = [340, 230];
  return (
    <div className="flex min-h-72 min-w-0 flex-col items-center justify-center rounded-lg border border-border p-2">
      {chart ? (
        <>
          <p className="mb-1 line-clamp-2 self-start px-1 text-sm font-semibold">{chartTitle(chart.title, chart.data, chart.kind, chart)}</p>
          <div className="w-full [&_svg]:h-auto [&_svg]:max-w-full">
            <ChartView data={chart.data} type={chart.kind} look={chart} width={w} height={h} grow />
          </div>
        </>
      ) : error ? (
        <p className="px-4 text-center text-sm text-muted">{error}</p>
      ) : (
        <Spinner />
      )}
    </div>
  );
}

/* --------------------------------- typed numbers --------------------------------- */

const EXAMPLE = [["", "Series 1"], ["", ""], ["", ""], ["", ""]];
/** One empty row and column more than is filled in, to go on typing. */
function roomy(rows: string[][]): string[][] {
  const filled = (r: string[]) => r.some((c) => c.trim());
  let last = rows.length;
  while (last > 0 && !filled(rows[last - 1]!)) last--;
  const cols = Math.max(0, ...rows.map((r) => r.reduce((n, c, i) => (c.trim() ? i + 1 : n), 0)));
  const [h, w] = [Math.min(101, Math.max(4, last + 1)), Math.min(9, Math.max(3, cols + 1))];
  return Array.from({ length: h }, (_, r) => Array.from({ length: w }, (_, c) => rows[r]?.[c] ?? ""));
}

/** The numbers of a chart as a small sheet to type or paste into. */
export function NumbersDialog({ chart, onDone, onClose }: { chart?: SlideChart; onDone: (data: ChartData) => void; onClose: () => void }) {
  const [rows, setRows] = React.useState(() => roomy(chart ? chartRows(chart) : EXAMPLE));
  const [tried, setTried] = React.useState(false);
  const grid = React.useRef<HTMLTableElement>(null);
  const read = React.useMemo((): { data: ChartData | null; error: string } => {
    try {
      return { data: chartOfRows(rows), error: "" };
    } catch (err) {
      return { data: null, error: (err as Error).message };
    }
  }, [rows]);
  const shown = React.useRef<ChartData | null>(null);
  if (read.data) shown.current = read.data;
  const change = (r: number, c: number, block: string[][]) =>
    setRows((was) => {
      const next = was.map((row) => [...row]);
      block.forEach((line, i) => line.forEach((v, j) => ((next[r + i] ??= [])[c + j] = v)));
      return roomy(Array.from(next, (row) => Array.from(row ?? [], (v) => v ?? "")));
    });
  const go = (r: number, c: number) => {
    const cell = grid.current?.querySelector<HTMLInputElement>(`[data-cell="${r},${c}"]`);
    cell?.focus();
    cell?.select();
    return !!cell;
  };
  const done = () => {
    setTried(true);
    if (!read.data) return;
    if (!chart || !sameNumbers(read.data, chart.data)) onDone(read.data);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={chart ? "Numbers of the chart" : "Chart from your numbers"}
      width="max-w-3xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={done}>
            {chart ? "Save" : "Add chart"}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">Labels go in the first column and numbers beside them. You can paste cells from any spreadsheet.{chart?.source && ` Once changed here, the numbers no longer follow “${chart.source.name}”.`}</p>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="max-h-80 overflow-auto rounded-lg border border-border">
          <table ref={grid} className="w-full border-collapse text-sm">
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {row.map((value, c) => (
                    <td key={c} className={cn("border-b border-r border-border p-0 last:border-r-0", r === 0 && "sticky top-0 bg-surface-2")}>
                      <input
                        data-cell={`${r},${c}`}
                        value={value}
                        autoFocus={r === (chart ? 1 : 0) && c === (chart ? 1 : 0)}
                        inputMode={r && c ? "decimal" : undefined}
                        aria-label={r === 0 ? (c === 0 ? "Heading of the labels" : `Name of series ${c}`) : c === 0 ? `Label of row ${r}` : `${rows[0]![c] || `Series ${c}`}, ${row[0] || `row ${r}`}`}
                        placeholder={r === 0 ? (c === 0 ? "Month" : c === 1 ? "Sales" : "") : c === 0 && r < 3 ? ["May", "June"][r - 1] : ""}
                        onChange={(e) => change(r, c, [[e.target.value]])}
                        onPaste={(e) => {
                          const text = e.clipboardData.getData("text/plain");
                          const block = copiedTable(e.clipboardData.getData("text/html"), text) ?? (/\n./.test(text.trim()) ? text.trim().split(/\r?\n/).map((l) => [l]) : null);
                          if (!block) return;
                          e.preventDefault();
                          change(r, c, block.map((line) => line.map((v) => v.replace(/\s+/g, " ").trim())));
                        }}
                        onKeyDown={(e) => {
                          const by = { ArrowUp: -1, ArrowDown: 1, Enter: 1 }[e.key];
                          if (!by || e.nativeEvent.isComposing) return;
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") return done();
                          if (go(r + by, c)) e.preventDefault();
                        }}
                        className={cn("h-8 w-full min-w-20 bg-transparent px-2 outline-none focus:bg-accent/10 focus:shadow-[inset_0_0_0_1.5px_var(--accent)]", r > 0 && c > 0 && "text-right tabular-nums", r === 0 && "font-medium")}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex min-h-60 min-w-0 flex-col items-center justify-center rounded-lg border border-border p-2 [&_svg]:h-auto [&_svg]:max-w-full">
          {shown.current ? (
            <ChartView data={shown.current} type={chart?.kind ?? suggestKind(shown.current)} look={chart} width={340} height={230} grow />
          ) : (
            <p className="px-4 text-center text-sm text-muted">The chart appears here as soon as there are numbers.</p>
          )}
        </div>
      </div>
      <p role={tried ? "alert" : undefined} className={cn("mt-2 min-h-5 text-xs", tried ? "text-danger" : "text-muted")}>
        {read.error && (tried || shown.current) ? read.error : ""}
      </p>
    </Dialog>
  );
}

/* ------------------------------------ options ------------------------------------ */

const field = "h-7 min-w-0 rounded border border-border bg-surface px-1.5 text-xs focus:border-accent focus:outline-none";
const LINE = "flex h-8 items-center justify-between gap-3 whitespace-nowrap text-sm";
const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32];

/** Typed and then used, so that a title does not jump with every letter. */
function TitleField({ value, onChange }: { value: string; onChange: (title: string) => void }) {
  const [text, setText] = React.useState(value);
  React.useEffect(() => setText(value), [value]);
  const done = () => text.trim() !== value && onChange(text.trim());
  const latest = React.useRef(done);
  latest.current = done;
  // Closing the panel by a click beside it takes the field away before it loses the focus.
  React.useEffect(() => () => void latest.current(), []);
  return (
    <label className="mb-1 block text-sm">
      Title
      <input
        value={text} maxLength={300} placeholder="For example: {top} sold the most" onChange={(e) => setText(e.target.value)} onBlur={done}
        onKeyDown={(e) => e.key === "Enter" && done()} className={cn(field, "mt-1 block h-8 w-full text-sm")}
      />
    </label>
  );
}

const when = (at: number) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(at);

/** What a selected chart offers in the toolbar: its options, its numbers and, when its spreadsheet has new ones, those. */
export function ChartTools({ el, accent, fresh, open, onOpen, onChange, onNumbers, inText = false, beside }: {
  el: ChartElement; accent: string; fresh?: FreshNumbers; open: boolean; onOpen: (open: boolean) => void; onChange: (next: SlideElement) => void; onNumbers: () => void;
  /** In the text of a document: nothing about presenting, and words as large as everywhere in it. */
  inText?: boolean;
  /** The chart on the page, when it is not one of a slide. */
  beside?: Element | null;
}) {
  const button = React.useRef<HTMLButtonElement>(null);
  const { chart } = el;
  const patch = (next: Partial<SlideChart>) => onChange({ ...el, chart: withLook(chart, next as LookPatch) as SlideChart });
  return (
    <>
      <IconButton ref={button} label="Chart options" active={open} aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpen(!open)}>
        <SlidersHorizontal size={16} />
      </IconButton>
      <IconButton label="Numbers of the chart" onClick={onNumbers}>
        <PencilLine size={16} />
      </IconButton>
      {open && (
        <ChartOptions
          anchor={button.current} beside={inText ? beside : document.querySelector(`[data-chart-grip="${CSS.escape(el.id)}"]`)} type={chart.kind} look={lookOfChart(chart)} data={chart.data} onClose={() => onOpen(false)}
          onChange={({ type, ...look }) => patch({ ...(type ? { kind: type as ChartKind } : {}), ...look } as Partial<SlideChart>)}
        >
          <div className="mt-2 border-t border-border pt-2">
            <TitleField key={el.id} value={chart.title} onChange={(title) => patch({ title })} />
            {!inText && <><label className={LINE}>
              When presenting
              <select value={chart.play ?? ""} onChange={(e) => patch({ play: (e.target.value || undefined) as SlideChart["play"] })} className={cn(field, "w-32")}>
                <option value="">Grows by itself</option>
                <option value="steps">Step by step</option>
                <option value="none">Stands still</option>
              </select>
            </label>
            <label className={LINE}>
              Size of its words
              <select value={el.fontSize ?? ""} onChange={(e) => onChange({ ...el, fontSize: Number(e.target.value) || undefined })} className={cn(field, "w-32")}>
                <option value="">Fits the chart</option>
                {[...new Set([...SIZES, ...(el.fontSize ? [el.fontSize] : [])])].sort((a, b) => a - b).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label></>}
            <div className={LINE}>
              Main color
              <ColorPicker
                label="Main color" value={toHex6(el.color ?? accent, "#2b6cb0")} onPick={(color) => onChange({ ...el, color })} onReset={() => onChange({ ...el, color: undefined })} resetLabel={inText ? "Usual color" : "Theme color"}
              >
                <span className="gs-chart size-4 rounded-full ring-1 ring-border" style={{ background: el.color ?? accent }} />
              </ColorPicker>
            </div>
          </div>
          {chart.source && <Source el={el} fresh={fresh} onChange={onChange} />}
        </ChartOptions>
      )}
    </>
  );
}

function Source({ el, fresh, onChange }: { el: ChartElement; fresh?: FreshNumbers; onChange: (next: SlideElement) => void }) {
  const toast = useToast();
  const source = el.chart.source!;
  const [busy, setBusy] = React.useState(false);
  const update = async () => {
    setBusy(true);
    try {
      const got = await readFresh(source, true);
      if (!got) return toast("There are no numbers in that place of the spreadsheet any more", "error");
      onChange(withNumbers(el, got));
      if (!fresh) toast("The numbers are up to date");
    } catch (err) {
      toast(`The spreadsheet could not be read: ${errorMessage(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 border-t border-border pt-2 text-sm">
      <p className="truncate" title={`${source.name}, ${source.tab}, ${source.range}`}>
        Numbers from <span className="font-medium">{source.name}</span>
      </p>
      <p className="text-xs text-muted">{fresh ? "The spreadsheet has new numbers." : `${source.tab}, ${source.range}. Taken ${when(source.at)}.`}</p>
      <div className="mt-2 flex gap-2">
        <Button size="sm" variant={fresh ? "primary" : undefined} disabled={busy} onClick={() => void update()}>
          <RefreshCw size={13} className={busy ? "animate-spin" : undefined} /> Update
        </Button>
        <Button size="sm" variant="ghost" onClick={() => window.open(fileHref({ id: source.fileId, kind: "sheet" }), "_blank", "noopener")}>
          <ExternalLink size={13} /> Open it
        </Button>
      </div>
    </div>
  );
}

export const withNumbers = (el: ChartElement, { data, source }: FreshNumbers): SlideElement => ({ ...el, chart: { ...el.chart, data, source } });
