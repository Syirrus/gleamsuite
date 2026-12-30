"use client";
import * as React from "react";
import * as Y from "yjs";
import { SHEETS_COLS, SLIDE_H, SLIDE_W, TEMPLATES, chartTitle, markdownWithCharts, type Template } from "@gleamsuite/core";
import { SheetStore, chartDataOf } from "@gleamsuite/core/sheets";
import { isChart, readMaster, readSlides, type SlideData } from "@gleamsuite/core/slides";
import { templateDoc, templateState } from "@gleamsuite/core/template-state";
import { Dialog, cn } from "@gleamsuite/ui";
import { ChartView } from "@/components/chart/ChartView";
import { ScaledSlide } from "@/components/slides/SlideView";
import { playInto, type SlidePlay } from "@/components/slides/play";
import { KIND_LABEL } from "./KindIcon";
import { drawChartsIn } from "@/components/docs/drawCharts";
import "@/components/docs/docs.css";

/** How long the preview of a deck stays on a slide. */
const STAY_MS = 1900;

/** What a file made of the template holds, to draw it small. */
function useMade(template: Template): Y.Doc {
  return React.useMemo(() => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, templateState(template)!);
    return doc;
  }, [template]);
}

/** The first slide with a chart, and all of those one after the other while somebody points at it. */
function DeckPreview({ template, width, on }: { template: Template; width: number; on: boolean }) {
  const doc = useMade(template);
  const { shown, master } = React.useMemo(() => {
    const slides = readSlides(doc);
    const charts = slides.flatMap((slide, i) => (slide.elements.some(isChart) ? [{ slide, number: i + 1 }] : []));
    return { shown: charts.length ? charts : slides.slice(0, 1).map((slide) => ({ slide, number: 1 })), master: readMaster(doc) };
  }, [doc]);
  const [now, setNow] = React.useState<{ at: number; play?: SlidePlay }>({ at: 0 });
  React.useEffect(() => {
    if (!on || !template.moves || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const come = (at: number, before?: SlideData) => setNow({ at, play: playInto(before, shown[at]!.slide, master.background) });
    let at = 0;
    come(0);
    const timer = setInterval(() => {
      const before = shown[at]!.slide;
      at = (at + 1) % shown.length;
      come(at, at ? before : undefined);
    }, STAY_MS);
    return () => {
      clearInterval(timer);
      setNow({ at: 0 });
    };
  }, [on, template, shown, master]);
  const { slide, number } = shown[now.at]!;
  return <ScaledSlide key={`${now.at}${now.play ? "p" : ""}`} width={width} slide={slide} master={master} number={number} media={now.play ? "live" : "static"} play={now.play} />;
}

function SheetPreview({ template, width, on }: { template: Template; width: number; on: boolean }) {
  const doc = useMade(template);
  const store = React.useMemo(() => new SheetStore({ doc, readOnly: true }), [doc]);
  React.useEffect(() => () => store.destroy(), [store]);
  const tab = store.sheets[0]!;
  const chart = store.chartsOn(tab.id)[0];
  const rows = template.sheet!.rows.slice(0, 13);
  const data = chart && chartDataOf(store, chart);
  const cols = rows[0]!.map((_, c) => doc.getMap<number>(SHEETS_COLS).get(`${tab.id}!${c}`) ?? 100);
  return (
    <div style={{ width, height: (width * SLIDE_H) / SLIDE_W, overflow: "hidden" }}>
      <div className="flex bg-surface text-text" style={{ width: 720, height: 405, transform: `scale(${width / 720})`, transformOrigin: "0 0" }}>
        <div className="shrink-0">
          {rows.map((row, r) => (
            <div key={r} className="flex">
              {row.map((_, c) => {
                const cell = store.display(r, c, tab.id);
                return (
                  <span key={c} className={cn("h-[31px] truncate border-b border-r border-border px-2 text-[12.5px] leading-[30px]", (r === 0 || template.sheet!.headers?.includes(r)) && "font-semibold", template.sheet!.currency?.includes(c) && "text-right")} style={{ width: cols[c]! * (chart ? 0.85 : 1) }}>
                    {cell.text}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        {chart && data && (
          <div className="min-w-0 flex-1 px-4 pt-4">
            <p className="mb-2 truncate text-[16px] font-semibold">{chartTitle(chart.title, data, chart.type, chart)}</p>
            <ChartView key={on ? "on" : "off"} data={data} type={chart.type} look={chart} width={720 - cols.reduce((n, w) => n + w * 0.85, 0) - 32} height={330} scale={1.15} grow={on && !!template.moves} tips={false} />
          </div>
        )}
      </div>
    </div>
  );
}

function DocPreview({ template, width, on }: { template: Template; width: number; on: boolean }) {
  const text = React.useRef<HTMLDivElement>(null);
  const html = React.useMemo(() => {
    const { markdown, charts } = templateDoc(template);
    return markdownWithCharts(markdown, charts);
  }, [template]);
  const grow = on && !!template.moves;
  React.useLayoutEffect(() => drawChartsIn(text.current!, grow), [html, grow]);
  // Pointed at, it moves on to its first chart when that stands below the part shown.
  const [down, setDown] = React.useState(0);
  React.useLayoutEffect(() => {
    const chart = grow ? text.current!.querySelector<HTMLElement>(".doc-chart") : null;
    setDown(chart ? Math.max(0, chart.offsetTop + chart.offsetHeight + 24 - 360) : 0);
  }, [html, grow]);
  return (
    <div style={{ width, height: (width * SLIDE_H) / SLIDE_W, overflow: "hidden" }}>
      {/* The text is one of ours, not something a person wrote. */}
      <div ref={text} className="docs-content relative bg-surface text-text transition-transform duration-500 motion-reduce:transition-none" style={{ width: 640, minHeight: 360, padding: "36px 56px", transform: `scale(${width / 640}) translateY(${-down}px)`, transformOrigin: "0 0" }} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function Card({ template, disabled, onPick }: { template: Template; disabled: boolean; onPick: () => void }) {
  const box = React.useRef<HTMLSpanElement>(null);
  const [width, setWidth] = React.useState(0);
  const [on, setOn] = React.useState(false);
  React.useLayoutEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const Preview = template.kind === "slides" ? DeckPreview : template.kind === "sheet" ? SheetPreview : DocPreview;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`${template.name}: ${template.description}`}
      className="group block w-full rounded-lg text-left outline-none disabled:opacity-60"
      onPointerEnter={(e) => e.pointerType === "mouse" && setOn(true)}
      onPointerLeave={() => setOn(false)}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && setOn(true)}
      onBlur={() => setOn(false)}
      onClick={onPick}
    >
      <span ref={box} aria-hidden inert className="block aspect-video overflow-hidden rounded-lg ring-1 ring-border transition-shadow group-hover:ring-2 group-hover:ring-accent group-focus-visible:ring-2 group-focus-visible:ring-accent">
        {width > 0 && <Preview template={template} width={width} on={on} />}
      </span>
      <span className="mt-2 block text-sm font-medium">{template.name}</span>
      <span className="block text-xs text-muted">{template.description}</span>
    </button>
  );
}

/** What a new file can start as. Those whose charts move show it when pointed at. */
export default function TemplateDialog({ onPick, onClose }: { onPick: (template: Template) => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open onClose={onClose} title="New from a template" width="max-w-4xl">
      <div className="space-y-6">
        {(["slides", "sheet", "doc"] as const).map((kind) => (
          <section key={kind}>
            <h3 className="mb-2 text-sm font-medium text-muted">{KIND_LABEL[kind]}s</h3>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-3">
              {TEMPLATES.filter((t) => t.kind === kind).map((t) => (
                <li key={t.id}>
                  <Card
                    template={t}
                    disabled={busy}
                    onPick={() => {
                      setBusy(true);
                      void onPick(t).finally(() => setBusy(false));
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
