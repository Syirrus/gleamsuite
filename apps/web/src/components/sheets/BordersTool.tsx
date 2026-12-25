"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Grid2x2, Pencil } from "lucide-react";
import { BORDER_PLACES, BORDER_WIDTH, type BorderLine, type BorderPlace } from "@gleamsuite/core";
import { ColorPicker, cn } from "@gleamsuite/ui";
import type { SheetStore } from "@gleamsuite/core/sheets";

/** For each choice, its name and the lines of its picture: t, r, b, l for the outside, h and v for the inside. */
const PLACES: Record<BorderPlace, [string, string]> = {
  all: ["All borders", "trblhv"],
  inner: ["Inner borders", "hv"],
  horizontal: ["Horizontal borders", "h"],
  vertical: ["Vertical borders", "v"],
  outer: ["Outer borders", "trbl"],
  left: ["Left border", "l"],
  top: ["Top border", "t"],
  right: ["Right border", "r"],
  bottom: ["Bottom border", "b"],
  none: ["No borders", ""],
};
const STYLES: [BorderLine["style"], string][] = [
  ["thin", "Thin line"], ["medium", "Medium line"], ["thick", "Thick line"], ["dashed", "Dashed line"], ["dotted", "Dotted line"], ["double", "Double line"],
];
const LINES: Record<string, string> = { t: "M2 2.5H14", b: "M2 13.5H14", l: "M2.5 2V14", r: "M13.5 2V14", h: "M2 8H14", v: "M8 2V14" };

function PlaceIcon({ lines }: { lines: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden>
      {Object.entries(LINES).map(([k, d]) => (
        <path key={k} d={d} strokeWidth={lines.includes(k) ? 1.6 : 1} strokeDasharray={lines.includes(k) ? undefined : "1 1.5"} opacity={lines.includes(k) ? 1 : 0.45} />
      ))}
    </svg>
  );
}

/** The Borders button of the toolbar: which sides get a line, and what the line looks like. */
export function BordersTool({ store, onPartial }: { store: SheetStore; onPartial: () => void }) {
  const [pos, setPos] = React.useState<{ x: number; y: number; keyboard: boolean } | null>(null);
  const [line, setLine] = React.useState<BorderLine>({ style: "thin" });
  const trigger = React.useRef<HTMLButtonElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<React.CSSProperties>({ visibility: "hidden" });

  React.useLayoutEffect(() => {
    const el = panel.current;
    if (!pos || !el) return;
    const { width, height } = el.getBoundingClientRect();
    setPlace({ left: Math.max(8, Math.min(pos.x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(pos.y, window.innerHeight - height - 8)) });
    if (pos.keyboard) el.querySelector("button")?.focus();
  }, [pos]);

  React.useEffect(() => {
    if (!pos) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // The colour palette opens outside this panel but belongs to it.
      if (panel.current?.contains(target) || trigger.current?.contains(target) || target.closest?.("[role=dialog]")) return;
      setPos(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector("[role=dialog][aria-label='Border color']")) return;
      e.preventDefault();
      e.stopPropagation();
      setPos(null);
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [pos]);

  // Another colour or kind of line counts for the borders drawn next, so one table can mix them.
  const draw = (where: BorderPlace) => {
    if (!store.applyBorders(where, where === "none" ? null : line)) onPartial();
  };
  const hold = (e: React.MouseEvent) => e.preventDefault();
  const button = "inline-flex h-8 w-9 items-center justify-center rounded-md text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent";

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label="Borders"
        title="Borders"
        aria-haspopup="dialog"
        aria-expanded={!!pos}
        onMouseDown={hold}
        onClick={(e) => {
          if (pos) return setPos(null);
          const box = trigger.current!.getBoundingClientRect();
          setPlace({ visibility: "hidden" });
          setPos({ x: box.left, y: box.bottom + 4, keyboard: e.detail === 0 });
        }}
        className={cn("inline-flex h-8 shrink-0 items-center justify-center gap-0.5 rounded-md px-1.5 text-text hover:bg-surface-2", pos && "bg-surface-2")}
      >
        <Grid2x2 size={16} />
        <ChevronDown size={12} className="text-muted" />
      </button>
      {pos &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label="Borders"
            style={place}
            onMouseDown={hold}
            className="no-print fixed z-[90] w-max rounded-lg border border-border bg-surface p-2 text-sm text-text shadow-xl"
          >
            <div className="mb-2 flex items-center gap-0.5 border-b border-border pb-2">
              <ColorPicker label="Border color" value={line.color} keepFocus onPick={(color) => setLine({ ...line, color: color.toLowerCase() === "#000000" ? undefined : color })} onReset={() => setLine({ style: line.style })}>
                <Pencil size={15} />
              </ColorPicker>
              <div role="radiogroup" aria-label="Kind of line" className="ml-1 grid grid-cols-3 gap-0.5">
                {STYLES.map(([style, name]) => (
                  <button
                    key={style}
                    type="button"
                    role="radio"
                    aria-checked={line.style === style}
                    aria-label={name}
                    title={name}
                    onClick={() => setLine({ ...line, style })}
                    className={cn("flex h-6 w-11 items-center justify-center rounded-md px-1.5 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent", line.style === style && "bg-surface-2 ring-1 ring-accent")}
                  >
                    <span className="block w-full" style={{ borderTop: `${BORDER_WIDTH[style]}px ${style === "medium" || style === "thick" || style === "thin" ? "solid" : style} ${line.color ?? "currentColor"}` }} />
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-5 gap-0.5">
              {BORDER_PLACES.map((id) => (
                <button
                  key={id}
                  type="button"
                  title={PLACES[id][0]}
                  aria-label={PLACES[id][0]}
                  onClick={() => draw(id)}
                  className={button}
                >
                  <PlaceIcon lines={PLACES[id][1]} />
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
