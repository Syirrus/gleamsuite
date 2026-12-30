"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { Check, Plus, RotateCcw } from "lucide-react";
import { cn } from "./cn";

/* ------------------------------ Palette ------------------------------ */

export interface Swatch {
  name: string;
  hex: string;
}

function hslHex(h: number, s: number, l: number): string {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const part = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
}

const HUES: [string, number][] = [
  ["red", 0], ["orange", 26], ["amber", 42], ["yellow", 54], ["green", 128],
  ["teal", 170], ["cyan", 192], ["blue", 216], ["purple", 270], ["pink", 322],
];
const GRAYS = ["#000000", "#262626", "#474747", "#6b6b6b", "#8f8f8f", "#b3b3b3", "#cfcfcf", "#e3e3e3", "#f2f2f2", "#ffffff"];
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** Ten columns: a row of grays, a row of strong colors, three lighter rows and two darker ones. */
export const COLOR_PALETTE: Swatch[][] = [
  GRAYS.map((hex, i) => ({ hex, name: i === 0 ? "Black" : i === GRAYS.length - 1 ? "White" : `Gray ${i}` })),
  HUES.map(([name, h]) => ({ name: cap(name), hex: hslHex(h, 82, 50) })),
  ...[90, 80, 68].map((l, row) => HUES.map(([name, h]) => ({ name: `Light ${name} ${3 - row}`, hex: hslHex(h, 75, l) }))),
  ...[36, 24].map((l, row) => HUES.map(([name, h]) => ({ name: `Dark ${name} ${row + 1}`, hex: hslHex(h, 70, l) }))),
];
const COLUMNS = 10;

/** Whether dark marks read better than white ones on this color. */
function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 160;
}

/* --------------------------- Saved custom colors --------------------------- */

const STORE_KEY = "gleamsuite:custom-colors";
const STORE_EVENT = "gleamsuite:custom-colors";
const MAX_CUSTOM = COLUMNS;
const NONE: string[] = [];
const isHex = (v: unknown): v is string => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
let cachedRaw: string | null = null;
let cachedList: string[] = NONE;

function readCustom(): string[] {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORE_KEY);
  } catch {
    return NONE;
  }
  if (raw === cachedRaw) return cachedList;
  cachedRaw = raw;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    cachedList = Array.isArray(parsed) ? parsed.filter(isHex).slice(0, MAX_CUSTOM) : NONE;
  } catch {
    cachedList = NONE;
  }
  return cachedList;
}

/** Puts a color first in this browser's saved custom colors, shared by every color picker. */
export function saveCustomColor(color: string): void {
  if (!isHex(color)) return;
  const hex = color.toLowerCase();
  const next = [hex, ...readCustom().filter((c) => c !== hex)].slice(0, MAX_CUSTOM);
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(STORE_EVENT));
}

function subscribeCustom(onChange: () => void): () => void {
  window.addEventListener(STORE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(STORE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useCustomColors(): string[] {
  return React.useSyncExternalStore(subscribeCustom, readCustom, () => NONE);
}

/* ------------------------------ The picker ------------------------------ */

export interface ColorPickerProps {
  label: string;
  /** The color in use now, shown under the icon and checked in the palette. */
  value: string | null | undefined;
  onPick: (color: string) => void;
  /** Adds a first row that clears the color, for example "Reset" or "No fill". */
  onReset?: () => void;
  resetLabel?: string;
  disabled?: boolean;
  /** Keeps focus (and the text selection) in the editor while the toolbar is used. */
  keepFocus?: boolean;
  /** The icon. */
  children: React.ReactNode;
  className?: string;
}

/** A toolbar button that opens a palette of colors, a reset, and saved custom colors. */
export function ColorPicker({ label, value, onPick, onReset, resetLabel = "Reset", disabled, keepFocus, children, className }: ColorPickerProps) {
  const [pos, setPos] = React.useState<{ x: number; y: number; keyboard: boolean } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const native = React.useRef<HTMLInputElement>(null);
  const pick = React.useRef(onPick);
  pick.current = onPick;
  const current = isHex(value) ? value.toLowerCase() : null;

  // The browser's own picker reports once, when it closes. Its input lives outside the palette,
  // so it keeps listening after the palette has closed.
  React.useEffect(() => {
    const el = native.current;
    if (!el) return;
    const onChange = () => {
      saveCustomColor(el.value);
      pick.current(el.value);
    };
    el.addEventListener("change", onChange);
    return () => el.removeEventListener("change", onChange);
  }, []);

  const close = React.useCallback((refocus = false) => {
    setPos(null);
    if (refocus) trigger.current?.focus();
  }, []);

  const open = (keyboard: boolean) => {
    const rect = trigger.current!.getBoundingClientRect();
    setPos({ x: rect.left, y: rect.bottom + 4, keyboard });
  };

  const openCustom = () => {
    const el = native.current;
    close();
    if (!el) return;
    el.value = current ?? "#000000";
    try {
      el.showPicker();
    } catch {
      el.click();
    }
  };

  const hold = keepFocus ? (e: React.MouseEvent) => e.preventDefault() : undefined;

  return (
    <span className="relative inline-flex">
      <button
        ref={trigger}
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!pos}
        disabled={disabled}
        onMouseDown={hold}
        onClick={(e) => (pos ? close() : open(e.detail === 0))}
        className={cn(
          "relative inline-flex h-8 w-8 shrink-0 flex-col items-center justify-center gap-0.5 rounded-md text-text transition-colors",
          "hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40",
          pos && "bg-surface-2",
          className,
        )}
      >
        {children}
        <span aria-hidden className="h-[3px] w-4 rounded-full ring-1 ring-border" style={{ background: value ?? "transparent" }} />
      </button>
      <input
        ref={native}
        type="color"
        tabIndex={-1}
        aria-hidden
        defaultValue={current ?? "#000000"}
        className="pointer-events-none absolute bottom-0 left-0 h-px w-px opacity-0"
      />
      {pos && (
        <Palette
          x={pos.x}
          y={pos.y}
          focusFirst={pos.keyboard}
          label={label}
          current={current}
          onPick={(hex) => {
            close();
            pick.current(hex);
          }}
          onReset={onReset && (() => { close(); onReset(); })}
          resetLabel={resetLabel}
          onCustom={openCustom}
          onClose={close}
          hold={hold}
          anchor={trigger}
        />
      )}
    </span>
  );
}

function Palette({
  x, y, focusFirst, label, current, onPick, onReset, resetLabel, onCustom, onClose, hold, anchor,
}: {
  x: number;
  y: number;
  focusFirst: boolean;
  label: string;
  current: string | null;
  onPick: (hex: string) => void;
  onReset?: () => void;
  resetLabel: string;
  onCustom: () => void;
  onClose: (refocus?: boolean) => void;
  hold?: (e: React.MouseEvent) => void;
  anchor: React.RefObject<HTMLButtonElement | null>;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const custom = useCustomColors();
  const [style, setStyle] = React.useState<React.CSSProperties>({ left: x, top: y, visibility: "hidden" });

  React.useLayoutEffect(() => {
    const el = ref.current!;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    const top = y + height > window.innerHeight - 8 ? Math.max(8, window.innerHeight - height - 8) : y;
    setStyle({ left, top });
    if (focusFirst) (el.querySelector<HTMLButtonElement>("[aria-checked=true]") ?? el.querySelector("button"))?.focus();
  }, [x, y, focusFirst]);

  React.useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose(true);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose, anchor]);

  // Arrow keys move through the swatches row by row; Tab moves between the parts.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[e.key];
    if (!step) return;
    const swatches = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>("[data-swatch]") ?? []);
    const i = swatches.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    swatches[Math.max(0, Math.min(swatches.length - 1, i + step))]?.focus();
  };

  const swatch = (s: Swatch, key: string) => {
    const chosen = current === s.hex.toLowerCase();
    const light = isLight(s.hex);
    return (
      <button
        key={key}
        type="button"
        data-swatch
        role="radio"
        aria-checked={chosen}
        aria-label={s.name}
        title={s.name}
        onClick={() => onPick(s.hex)}
        className={cn(
          "relative h-5 w-5 rounded-full ring-1 ring-black/10 transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent dark:ring-white/15",
          chosen && "ring-2 ring-accent",
        )}
        style={{ background: s.hex }}
      >
        {chosen && <Check size={12} strokeWidth={3} className={cn("absolute inset-0 m-auto", light ? "text-black" : "text-white")} />}
      </button>
    );
  };

  return createPortal(
    <div
      ref={ref}
      data-palette
      role="dialog"
      aria-label={label}
      style={style}
      onMouseDown={hold}
      onKeyDown={onKeyDown}
      className="no-print fixed z-[100] w-max rounded-lg border border-border bg-surface p-3 text-sm text-text shadow-xl"
    >
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="mb-2 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <RotateCcw size={14} className="text-muted" /> {resetLabel}
        </button>
      )}
      <div role="radiogroup" aria-label="Colors" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${COLUMNS}, 1.25rem)` }}>
        {COLOR_PALETTE.map((row, r) => (
          <React.Fragment key={r}>{row.map((s, c) => swatch(s, `${r}-${c}`))}</React.Fragment>
        ))}
      </div>
      <div className="mt-3 border-t border-border pt-2">
        <div className="mb-1.5 text-xs font-medium text-muted">Custom</div>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${COLUMNS}, 1.25rem)` }}>
          {custom.map((hex) => swatch({ hex, name: `Custom ${hex}` }, hex))}
          <button
            type="button"
            aria-label="Add a custom color"
            title="Add a custom color"
            onClick={onCustom}
            className="flex h-5 w-5 items-center justify-center rounded-full border border-dashed border-muted text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
          >
            <Plus size={12} />
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
