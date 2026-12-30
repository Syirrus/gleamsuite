"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { CHART_KINDS, CHART_NAMES, TITLE_PLACES, lookFor, type ChartData, type ChartKind, type ChartLook, type LookPatch } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";

/* What a chart looks like, chosen by hand: the same panel in Sheets and Slides. */

const ICONS: Record<ChartKind, React.ReactNode> = {
  bar: <path d="M3 17V9h4v8zM8.5 17V4h4v13zM14 17v-6h4v6z" />,
  stacked: <><path d="M4 17v-5h5v5zM12 17v-7h5v7z" /><path opacity=".5" d="M4 11V7h5v4zM12 9V3h5v6z" /></>,
  sideways: <path d="M3 3h14v4H3zM3 8.5h9v4H3zM3 14h6v4H3z" />,
  line: <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" d="M3 14l4-5 4 3 6-8" />,
  area: <><path opacity=".4" d="M3 14l4-5 4 3 6-8v13H3z" /><path fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" d="M3 14l4-5 4 3 6-8" /></>,
  combo: <><path opacity=".5" d="M3 17v-6h4v6zM8.5 17V9h4v8zM14 17v-4h4v4z" /><path fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" d="M4 7l6-3 6 4" /></>,
  scatter: <><circle cx="5" cy="14" r="1.8" /><circle cx="8" cy="8" r="1.8" /><circle cx="12" cy="11" r="1.8" /><circle cx="16" cy="4.5" r="1.8" /></>,
  pie: <><path opacity=".5" d="M9 4a7 7 0 1 0 7 7H9z" /><path d="M11 2v7h7a7 7 0 0 0-7-7z" /></>,
  ring: <><circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" strokeWidth="3.5" opacity=".45" /><path d="M10 4a6 6 0 0 1 5.2 9" fill="none" stroke="currentColor" strokeWidth="3.5" /></>,
  number: <text x="10" y="15" textAnchor="middle" fontSize="13" fontWeight="700">42</text>,
};

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-8 cursor-pointer items-center justify-between gap-3 text-sm">
      {label}
      <input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
    </label>
  );
}
const field = "h-7 min-w-0 rounded border border-border bg-surface px-1.5 text-xs focus:border-accent focus:outline-none";

/** A goal is typed and only then used, so that "12" on the way to "1200" moves nothing. */
function Goal({ value, onChange }: { value?: number; onChange: (value: number | null) => void }) {
  const [text, setText] = React.useState(value === undefined ? "" : String(value));
  React.useEffect(() => setText(value === undefined ? "" : String(value)), [value]);
  const done = () => {
    const n = text.trim() ? Number(text.replace(",", ".")) : null;
    if (n !== null && !Number.isFinite(n)) setText(value === undefined ? "" : String(value));
    else if (n !== (value ?? null)) onChange(n);
  };
  return (
    <label className="flex h-8 items-center justify-between gap-3 text-sm">
      Line at a goal
      <input inputMode="decimal" value={text} placeholder="None" onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === "Enter" && done()} className={cn(field, "w-24 text-right")} />
    </label>
  );
}

export interface ChartOptionsProps {
  anchor: HTMLElement | null;
  /** The chart: the panel stands next to it where there is room, so that what changes can be seen. */
  beside?: Element | null;
  type: ChartKind;
  look: ChartLook;
  data: ChartData;
  onChange: (patch: { type?: ChartKind } & LookPatch) => void;
  onClose: () => void;
  /** Settings of the place the chart is in, below those of the chart. */
  children?: React.ReactNode;
}

export function ChartOptions({ anchor, beside, type, look, data, onChange, onClose, children }: ChartOptionsProps) {
  const panel = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<React.CSSProperties>({ visibility: "hidden" });
  const close = React.useRef(onClose);
  close.current = onClose;
  React.useLayoutEffect(() => {
    const put = () => {
      const el = panel.current;
      if (!el || !anchor) return;
      const from = anchor.getBoundingClientRect();
      const { width, height } = el.getBoundingClientRect();
      const chart = beside?.getBoundingClientRect();
      const left = !chart ? null : chart.right + 8 + width <= window.innerWidth - 8 ? chart.right + 8 : chart.left - 8 - width >= 8 ? chart.left - 8 - width : null;
      setPlace({
        left: left ?? Math.max(8, Math.min(from.right - width, window.innerWidth - width - 8)),
        top: Math.max(8, Math.min(left === null ? from.bottom + 6 : chart!.top, window.innerHeight - height - 8)),
      });
    };
    put();
    window.addEventListener("resize", put);
    return () => window.removeEventListener("resize", put);
  }, [anchor, beside, type]);
  React.useEffect(() => {
    const down = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!panel.current?.contains(at) && !anchor?.contains(at) && !at.closest("[data-palette]")) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close.current();
      anchor?.focus();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [anchor]);

  const can = new Set(lookFor(type));
  const own = look.highlight && !["max", "min", "last"].includes(look.highlight) ? look.highlight : null;
  const names = [...new Set([...(own ? [own] : []), ...data.categories.slice(0, 100)])].filter((n) => !["max", "min", "last"].includes(n));
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label="Chart options"
      data-nogrid
      className="fixed z-50 max-h-[calc(100dvh-16px)] w-72 overflow-y-auto rounded-xl border border-border bg-surface p-3 text-text shadow-xl"
      style={place}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div role="radiogroup" aria-label="Kind of chart" className="mb-2 grid grid-cols-5 gap-1">
        {CHART_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={k === type}
            aria-label={CHART_NAMES[k]}
            title={CHART_NAMES[k]}
            onClick={() => k !== type && onChange({ type: k })}
            className={cn("flex h-11 items-center justify-center rounded-lg border", k === type ? "border-accent bg-accent/10 text-accent" : "border-transparent text-muted hover:bg-surface-2 hover:text-text")}
          >
            <svg width="22" height="22" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
              {ICONS[k]}
            </svg>
          </button>
        ))}
      </div>
      {can.has("highlight") && (
        <label className="flex h-8 items-center justify-between gap-3 text-sm">
          Stands out
          <select value={look.highlight ?? ""} onChange={(e) => onChange({ highlight: e.target.value || null })} className={cn(field, "w-36")}>
            <option value="">Nothing</option>
            <option value="max">The highest</option>
            <option value="min">The lowest</option>
            <option value="last">The latest</option>
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {can.has("labels") && (
        <label className="flex h-8 items-center justify-between gap-3 text-sm">
          Values
          <select value={look.labels ?? ""} onChange={(e) => onChange({ labels: (e.target.value || null) as ChartLook["labels"] | null })} className={cn(field, "w-36")}>
            <option value="">Where they help</option>
            <option value="all">All</option>
            <option value="none">None</option>
          </select>
        </label>
      )}
      {can.has("show") && (
        <label className="flex h-8 items-center justify-between gap-3 text-sm">
          Shows
          <select value={look.show ?? ""} onChange={(e) => onChange({ show: (e.target.value || null) as ChartLook["show"] | null })} className={cn(field, "w-36")}>
            <option value="">The latest</option>
            <option value="total">The total</option>
            <option value="average">The average</option>
          </select>
        </label>
      )}
      {can.has("average") && <Switch label="Line at the average" on={!!look.average} onChange={(on) => onChange({ average: on || null })} />}
      {can.has("target") && <Goal value={look.target} onChange={(target) => onChange({ target })} />}
      {can.has("sorted") && <Switch label="Largest first" on={!!look.sorted} onChange={(on) => onChange({ sorted: on || null })} />}
      {children}
      <details className="mt-2 border-t border-border pt-2 text-xs text-muted">
        <summary className="cursor-pointer select-none">Numbers in the title that count themselves</summary>
        <p className="mt-1.5 leading-5">
          Type a place such as <code>{"{top}"}</code> in the title, and it always shows what the numbers say: {TITLE_PLACES.map((p) => `{${p}}`).join(" ")}
        </p>
      </details>
    </div>,
    document.body,
  );
}
