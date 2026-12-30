"use client";
import * as React from "react";
import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import { NodeViewWrapper, ReactNodeViewRenderer, useEditorState, type ReactNodeViewProps } from "@tiptap/react";
import { ChartColumn, FileSpreadsheet, PencilLine, RefreshCw, Table as TableIcon } from "lucide-react";
import { flushSync } from "react-dom";
import {
  CHART_HEIGHTS, DOC_CHART, docChartTitle, isChartHeight, readDocChart, suggestKind, writeDocChart, type DocChart, type SlideElement,
} from "@gleamsuite/core";
import { ChartNode as DocChartNode, tableTexts, type ChartAttrs } from "@gleamsuite/core/docs";
import { chartOfRows, isChart } from "@gleamsuite/core/slides";
import { IconButton, Menu, Select } from "@gleamsuite/ui";
import { ChartView, PAGE_COLORS } from "@/components/chart/ChartView";
import { useFreshNumbers } from "@/components/slides/chartNumbers";
import { ChartTools, withNumbers } from "@/components/slides/chartTools";
import { useDark } from "@/lib/theme";
import { DOC_CHART_SCALE, docChartColors } from "./drawCharts";

/* Charts in a document: how they are drawn in the text, and the tools for the one that is selected. */

const heightOf = (height: unknown) => CHART_HEIGHTS[isChartHeight(height) ? height : "normal"];

/** A chart as an element of a slide, for the tools that both share. */
type OnSlide = SlideElement & { chart: DocChart };
const onSlide = ({ color, ...chart }: DocChart): OnSlide => ({ id: DOC_CHART, type: "chart", x: 0, y: 0, w: 0, h: 0, z: 0, chart, ...(color ? { color } : {}) });
const offSlide = (el: SlideElement): DocChart | null => {
  if (!isChart(el)) return null;
  const { play: _, ...chart } = el.chart;
  return { ...chart, ...(el.color ? { color: el.color } : {}) };
};

/* ---------------------------------- in the text ---------------------------------- */

const REST = { width: 0, height: 0 };

function ChartBlock({ node, editor, getPos }: ReactNodeViewProps) {
  const attrs = node.attrs as ChartAttrs;
  const chart = readDocChart(attrs.chart);
  const dark = useDark();
  const plot = React.useRef<HTMLDivElement>(null);
  const [size, setSize] = React.useState(REST);
  /** It grows once, when it is first looked at. On paper it is there. */
  const [seen, setSeen] = React.useState(false);
  const [paper, setPaper] = React.useState(false);
  const editable = useEditorState({ editor, selector: ({ editor: e }) => e.isEditable });
  const fresh = useFreshNumbers(chart?.source ? [onSlide(chart)] : [], editable && !!chart?.source).get(DOC_CHART);
  const colors = React.useMemo(() => (chart ? docChartColors(chart, dark) : PAGE_COLORS), [chart, dark]);

  React.useLayoutEffect(() => {
    const el = plot.current;
    if (!el) return;
    const measure = () => {
      const [width, height] = [el.clientWidth, el.clientHeight];
      if (width && height) setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  React.useEffect(() => {
    const el = plot.current;
    if (!el || seen) return;
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { threshold: 0.3 });
    watch.observe(el);
    return () => watch.disconnect();
  }, [seen]);
  React.useEffect(() => {
    const before = () => flushSync(() => setPaper(true));
    const after = () => setPaper(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);

  if (!chart) return <NodeViewWrapper />;
  const title = docChartTitle(chart);
  return (
    <NodeViewWrapper contentEditable={false}>
      {title && <p className="doc-chart-title" aria-hidden>{title}</p>}
      <div ref={plot} className="doc-chart-plot" style={{ aspectRatio: `100 / ${heightOf(attrs.height)}` }}>
        {size.width > 0 && (
          <ChartView
            key={paper ? "paper" : "screen"} data={chart.data} type={chart.kind} look={chart} title={title} width={size.width} height={size.height} colors={colors} scale={DOC_CHART_SCALE}
            grow={!paper} hold={!seen && !paper} still={paper}
          />
        )}
      </div>
      {fresh && (
        <button
          type="button" className="doc-chart-update no-print" title="The spreadsheet of this chart has new numbers"
          onMouseDown={(e) => e.preventDefault()} onDoubleClick={(e) => e.stopPropagation()}
          onClick={() => {
            const at = getPos();
            const next = offSlide(withNumbers(onSlide(chart), fresh));
            if (at !== undefined && next) editor.view.dispatch(editor.state.tr.setNodeAttribute(at, "chart", writeDocChart(next)));
          }}
        >
          <RefreshCw size={12} /> Update
        </button>
      )}
    </NodeViewWrapper>
  );
}

/** The chart block as the editor draws it. */
export const ChartNode = DocChartNode.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ChartBlock, {
      className: "doc-chart",
      attrs: ({ node }) => ({ "data-align": (node.attrs.align as string | null) ?? "", style: node.attrs.width ? `width: ${node.attrs.width}%` : "" }),
    });
  },
});

/* --------------------------------------- tools --------------------------------------- */

/** The chart that is selected, and where it is. */
export function selectedChart(editor: Editor): { pos: number; attrs: ChartAttrs } | null {
  const { selection } = editor.state;
  return selection instanceof NodeSelection && selection.node.type.name === DOC_CHART ? { pos: selection.from, attrs: selection.node.attrs as ChartAttrs } : null;
}

/** Changes the selected chart, which stays selected. */
export function setChart(editor: Editor, patch: Partial<Omit<ChartAttrs, "chart">> & { chart?: DocChart }): void {
  const at = selectedChart(editor);
  if (!at) return;
  const { tr } = editor.state;
  for (const [name, value] of Object.entries(patch)) tr.setNodeAttribute(at.pos, name, name === "chart" ? writeDocChart(value as DocChart) : (value ?? null));
  editor.view.dispatch(tr);
}

/** Puts a chart where the cursor is, or below the table the cursor is in, and selects it. */
export function insertChart(editor: Editor, chart: DocChart, belowTable = false): void {
  const { state, view } = editor;
  const node = state.schema.nodes[DOC_CHART]!.create({ chart: writeDocChart(chart) });
  const { tr } = state;
  const table = belowTable ? tableAt(editor) : null;
  if (table) tr.insert(table.pos + table.node.nodeSize, node);
  else tr.replaceSelectionWith(node, false);
  let at = -1;
  tr.doc.descendants((n, pos) => {
    if (n === node) at = pos;
    return at < 0;
  });
  if (at >= 0) tr.setSelection(NodeSelection.create(tr.doc, at));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function tableAt(editor: Editor): { node: PMNode; pos: number } | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type.name === "table") return { node: $from.node(d), pos: $from.before(d) };
  return null;
}
/** A chart of the table the cursor is in. Says in words why it cannot be made. */
export function chartOfTable(editor: Editor): DocChart {
  const table = tableAt(editor);
  if (!table) throw new Error("Put the cursor in a table first.");
  const data = chartOfRows(tableTexts(table.node));
  return { kind: suggestKind(data), title: "", data };
}

/** The button that puts a chart into the text. */
export function InsertDocChart({ onSheet, onType, onTable }: { onSheet: () => void; onType: () => void; onTable?: () => void }) {
  return (
    <Menu
      trigger={
        <IconButton label="Insert chart" onMouseDown={(e) => e.preventDefault()}>
          <ChartColumn size={16} />
        </IconButton>
      }
      items={[
        { label: "From a spreadsheet", icon: <FileSpreadsheet size={14} />, onSelect: onSheet },
        { label: "Type or paste numbers", icon: <PencilLine size={14} />, onSelect: onType },
        ...(onTable ? [{ label: "From this table", icon: <TableIcon size={14} />, onSelect: onTable }] : []),
      ]}
    />
  );
}

const WIDTHS = [33, 40, 50, 60, 66, 75];

/** What the selected chart offers in the toolbar. */
export function DocChartTools({ editor, attrs, onNumbers }: { editor: Editor; attrs: ChartAttrs; onNumbers: () => void }) {
  const [open, setOpen] = React.useState(false);
  const chart = readDocChart(attrs.chart);
  const el = React.useMemo(() => (chart ? onSlide(chart) : null), [chart]);
  const fresh = useFreshNumbers(el ? [el] : [], !!chart?.source).get(DOC_CHART);
  // A double click opens the options, as on a slide.
  React.useEffect(() => {
    const { dom } = editor.view;
    const twice = (e: MouseEvent) => (e.target as Element).closest(".doc-chart") && setOpen(true);
    dom.addEventListener("dblclick", twice);
    return () => dom.removeEventListener("dblclick", twice);
  }, [editor]);
  if (!el) return null;
  return (
    <>
      <ChartTools
        el={el} accent="var(--gs-series-1)" fresh={fresh} open={open} onOpen={setOpen} onNumbers={onNumbers} inText beside={document.querySelector(".doc-chart.ProseMirror-selectednode")}
        onChange={(next) => {
          const made = offSlide(next);
          if (made) setChart(editor, { chart: made });
        }}
      />
      <Select
        aria-label="Width of the chart" className="h-8 w-32" value={attrs.width ? String(attrs.width) : ""} onMouseDown={(e) => e.stopPropagation()}
        onChange={(e) => setChart(editor, { width: e.target.value ? Number(e.target.value) : null })}
      >
        <option value="">Full width</option>
        {[...new Set([...WIDTHS, ...(attrs.width && attrs.width < 100 ? [attrs.width] : [])])].sort((a, b) => a - b).map((w) => (
          <option key={w} value={w}>
            {w}% wide
          </option>
        ))}
      </Select>
      <Select aria-label="Height of the chart" className="h-8 w-28" value={attrs.height ?? "normal"} onMouseDown={(e) => e.stopPropagation()} onChange={(e) => setChart(editor, { height: e.target.value === "normal" ? null : e.target.value })}>
        <option value="low">Low</option>
        <option value="normal">Normal</option>
        <option value="tall">Tall</option>
      </Select>
    </>
  );
}
