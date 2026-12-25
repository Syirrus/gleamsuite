"use client";
import * as React from "react";
import {
  AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Baseline, Bold, ChevronDown, DollarSign, Italic, Minus, PaintBucket, PaintRoller, Percent, Plus, Printer, Redo2,
  RemoveFormatting, Search, Strikethrough, TableCellsMerge, TextAlignCenter, TextAlignEnd, TextAlignStart, TextWrap, Underline, Undo2,
} from "lucide-react";
import type { CellStyle, MergeWay } from "@gleamsuite/core";
import { ColorPicker, IconButton, Menu, Select, useToast } from "@gleamsuite/ui";
import { DOC_FONTS, fontName } from "@/components/docs/fonts";
import { printSheet } from "./print";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import { CURRENCIES, DATE_FORMATS } from "@gleamsuite/core/formula";
import { money, type SheetStore } from "@gleamsuite/core/sheets";
import { useTopic } from "./store";
import { BordersTool } from "./BordersTool";

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

const DEFAULT_SIZE_PT = 10;
const ZOOMS = [50, 75, 90, 100, 125, 150, 200];
export const VALIGNS = [
  { id: "top", label: "Align to top" },
  { id: "middle", label: "Align to middle" },
  { id: "bottom", label: "Align to bottom" },
] as const;

/** Merges the selected cells, and says so when values had to go: only one fits in a merged cell. */
export function mergeSelection(store: SheetStore, how: MergeWay, toast: ReturnType<typeof useToast>) {
  const why = store.cannotMerge(store.range, how);
  if (why) return toast(why);
  const dropped = store.mergeCells(store.range, how);
  if (dropped) toast(`A merged cell keeps one value: ${dropped} other${dropped === 1 ? " was" : "s were"} removed. Undo brings ${dropped === 1 ? "it" : "them"} back.`);
}

function TextTool({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onMouseDown={keepFocus}
      onClick={onClick}
      className="inline-flex h-8 shrink-0 items-center justify-center rounded-md px-1.5 text-xs font-medium tabular-nums text-text hover:bg-surface-2"
    >
      {children}
    </button>
  );
}

function SizeTool({ value, onChange }: { value: number; onChange: (pt: number) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const clamp = (n: number) => Math.min(72, Math.max(6, Math.round(n)));
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && Number.isFinite(n) && n > 0) onChange(clamp(n));
    setDraft(null);
  };
  return (
    <span className="inline-flex shrink-0 items-center">
      <IconButton label="Decrease font size" onMouseDown={keepFocus} onClick={() => onChange(clamp(value - 1))}>
        <Minus size={14} />
      </IconButton>
      <input
        aria-label="Font size"
        inputMode="numeric"
        className="h-7 w-9 rounded-md border border-border bg-surface text-center text-sm text-text focus:outline-2 focus:outline-accent"
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") setDraft(null);
        }}
      />
      <IconButton label="Increase font size" onMouseDown={keepFocus} onClick={() => onChange(clamp(value + 1))}>
        <Plus size={14} />
      </IconButton>
    </span>
  );
}

function FindTool({ store }: { store: SheetStore }) {
  useTopic(store, "layout");
  const open = store.findOpen;
  const setOpen = (value: boolean) => store.setFindOpen(value);
  const toast = useToast();
  if (!open) {
    return (
      <IconButton label="Find" onClick={() => setOpen(true)}>
        <Search size={16} />
      </IconButton>
    );
  }
  return (
    <input
      autoFocus
      aria-label="Find in sheet"
      placeholder="Find, then Enter"
      className="h-7 w-36 shrink-0 rounded-md border border-border bg-surface px-2 text-sm text-text focus:outline-2 focus:outline-accent"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!store.find(e.currentTarget.value)) toast("No matching cells");
        } else if (e.key === "Escape") {
          setOpen(false);
          store.focusGrid();
        }
      }}
      onBlur={() => setOpen(false)}
    />
  );
}

export function SheetsToolbar({ store }: { store: SheetStore }) {
  useTopic(store, "sel");
  useTopic(store, "data");
  useTopic(store, "layout");
  const toast = useToast();
  const style = store.activeStyle;
  const currencyNow = style.currency ?? store.defaults.currency ?? "USD";
  const dateNow = style.dateFormat ?? store.defaults.dateFormat ?? "iso";
  // The menu's value names the currency or date format too, so the right entry shows as chosen.
  const formatValue =
    style.format === "currency" ? `currency:${currencyNow}` : style.format === "date" ? `date:${dateNow}` : style.format ?? "auto";
  const pickFormat = (value: string) => {
    const [format, detail] = value.split(":") as [NonNullable<CellStyle["format"]>, string | undefined];
    if (format === "currency") apply({ format, currency: detail, decimals: undefined });
    else if (format === "date") apply({ format, dateFormat: detail, decimals: undefined });
    else apply({ format, decimals: undefined });
  };

  const partly = () => toast("The selection is very large, so only cells with content were formatted");
  const apply = (patch: Partial<CellStyle> | null) => {
    if (!store.applyStyle(patch)) partly();
    store.focusGrid();
  };
  const toggle = (key: "bold" | "italic" | "underline" | "strike") => apply({ [key]: !style[key] });
  const align = (value: NonNullable<CellStyle["align"]>) => apply({ align: style.align === value ? undefined : value });

  // Decimal places currently shown in the active cell, so the +/- buttons step from what is visible.
  const shownDecimals = () => {
    if (style.decimals !== undefined) return style.decimals;
    const { row, col } = store.cell;
    const m = store.display(row, col).text.match(/[.,](\d+)\D*$/);
    // Three digits after the last mark of a whole number are a thousands group ("¥1,234"), not decimals.
    const value = store.getValue(row, col);
    if (m && m[1]!.length === 3 && typeof value === "number" && Number.isInteger(value)) return 0;
    return m ? m[1]!.length : 0;
  };
  const stepDecimals = (by: number) => apply({ decimals: Math.min(10, Math.max(0, shownDecimals() + by)) });
  const merged = store.mergesOf().touching(store.range).length > 0;
  const font = fontName(style.font);
  const zoom = Math.round(store.zoom * 100);

  return (
    <>
      <FindTool store={store} />
      <IconButton label="Undo" onMouseDown={keepFocus} onClick={() => store.undo()}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo" onMouseDown={keepFocus} onClick={() => store.redo()}>
        <Redo2 size={16} />
      </IconButton>
      <IconButton
        label="Print"
        onMouseDown={keepFocus}
        onClick={() => {
          if (!printSheet(store)) toast("This sheet is empty");
        }}
      >
        <Printer size={16} />
      </IconButton>
      <IconButton
        label={store.paint ? "Paint format: select cells to apply (click again to cancel)" : "Paint format"}
        active={!!store.paint}
        onMouseDown={keepFocus}
        onClick={() => {
          store.setPaint(store.paint ? null : { ...style });
          store.focusGrid();
        }}
      >
        <PaintRoller size={16} />
      </IconButton>
      <Select
        aria-label="Zoom"
        className="h-8 text-xs"
        value={String(zoom)}
        onChange={(e) => {
          store.setZoom(Number(e.target.value) / 100);
          store.focusGrid();
        }}
      >
        {ZOOMS.map((z) => (
          <option key={z} value={z}>
            {z}%
          </option>
        ))}
      </Select>
      <ToolbarDivider />
      <IconButton
        label="Format as currency"
        active={style.format === "currency"}
        onMouseDown={keepFocus}
        onClick={() => apply({ format: style.format === "currency" ? "auto" : "currency", currency: undefined, decimals: undefined })}
      >
        <DollarSign size={16} />
      </IconButton>
      <IconButton
        label="Format as percent"
        active={style.format === "percent"}
        onMouseDown={keepFocus}
        onClick={() => apply({ format: style.format === "percent" ? "auto" : "percent", decimals: undefined })}
      >
        <Percent size={16} />
      </IconButton>
      <TextTool label="Decrease decimal places" onClick={() => stepDecimals(-1)}>
        .0←
      </TextTool>
      <TextTool label="Increase decimal places" onClick={() => stepDecimals(1)}>
        .00→
      </TextTool>
      <Select
        aria-label="Number format"
        title="More formats"
        className="h-8 text-xs"
        value={formatValue}
        onChange={(e) => pickFormat(e.target.value)}
      >
        <option value="auto">Automatic</option>
        <option value="number">Number (1,234.50)</option>
        <option value="percent">Percent (12.5%)</option>
        <option value="text">Plain text</option>
        <optgroup label="Currency">
          {CURRENCIES.map((x) => (
            <option key={x.code} value={`currency:${x.code}`}>
              {x.name} ({money(x.code, undefined, store.defaults.numbers).format(1234.5)})
            </option>
          ))}
        </optgroup>
        <optgroup label="Date">
          {DATE_FORMATS.map((f) => (
            <option key={f.id} value={`date:${f.id}`}>
              {f.label}
            </option>
          ))}
          <option value="datetime">Date and time</option>
        </optgroup>
      </Select>
      <ToolbarDivider />
      <Menu
        trigger={
          <button
            type="button"
            aria-label="Font"
            title="Font"
            onMouseDown={keepFocus}
            className="inline-flex h-8 w-32 shrink-0 items-center justify-between gap-1 rounded-md border border-border bg-surface px-2 text-sm text-text hover:bg-surface-2"
          >
            <span className="truncate">{font ?? "Default"}</span>
            <ChevronDown size={14} className="shrink-0 text-muted" />
          </button>
        }
        items={[
          { label: "Default", checked: !font, onSelect: () => apply({ font: undefined }) },
          ...DOC_FONTS.map((f, i) => ({
            label: f.name,
            checked: font === f.name,
            separator: i === 0,
            labelStyle: { fontFamily: f.family, fontSize: 15 },
            onSelect: () => apply({ font: f.family }),
          })),
        ]}
      />
      <SizeTool value={style.size ?? DEFAULT_SIZE_PT} onChange={(pt) => apply({ size: pt === DEFAULT_SIZE_PT ? undefined : pt })} />
      <ToolbarDivider />
      <IconButton label="Bold" active={!!style.bold} onMouseDown={keepFocus} onClick={() => toggle("bold")}>
        <Bold size={16} />
      </IconButton>
      <IconButton label="Italic" active={!!style.italic} onMouseDown={keepFocus} onClick={() => toggle("italic")}>
        <Italic size={16} />
      </IconButton>
      <IconButton label="Underline" active={!!style.underline} onMouseDown={keepFocus} onClick={() => toggle("underline")}>
        <Underline size={16} />
      </IconButton>
      <IconButton label="Strikethrough" active={!!style.strike} onMouseDown={keepFocus} onClick={() => toggle("strike")}>
        <Strikethrough size={16} />
      </IconButton>
      <ColorPicker label="Text color" value={style.color} keepFocus onPick={(color) => apply({ color })} onReset={() => apply({ color: undefined })}>
        <Baseline size={16} />
      </ColorPicker>
      <ColorPicker label="Fill color" value={style.bg} keepFocus onPick={(bg) => apply({ bg })} onReset={() => apply({ bg: undefined })} resetLabel="No fill">
        <PaintBucket size={16} />
      </ColorPicker>
      <BordersTool store={store} onPartial={partly} />
      <ToolbarDivider />
      <IconButton label="Align left" active={style.align === "left"} onMouseDown={keepFocus} onClick={() => align("left")}>
        <TextAlignStart size={16} />
      </IconButton>
      <IconButton label="Align center" active={style.align === "center"} onMouseDown={keepFocus} onClick={() => align("center")}>
        <TextAlignCenter size={16} />
      </IconButton>
      <IconButton label="Align right" active={style.align === "right"} onMouseDown={keepFocus} onClick={() => align("right")}>
        <TextAlignEnd size={16} />
      </IconButton>
      <Menu
        trigger={
          <button
            type="button"
            aria-label="Vertical alignment"
            title="Vertical alignment"
            onMouseDown={keepFocus}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-0.5 rounded-md px-1.5 text-text hover:bg-surface-2"
          >
            {style.valign === "top" ? <AlignVerticalJustifyStart size={16} /> : style.valign === "middle" ? <AlignVerticalJustifyCenter size={16} /> : <AlignVerticalJustifyEnd size={16} />}
            <ChevronDown size={12} className="text-muted" />
          </button>
        }
        items={VALIGNS.map((v) => ({ label: v.label, checked: (style.valign ?? "bottom") === v.id, onSelect: () => apply({ valign: v.id === "bottom" ? undefined : v.id }) }))}
      />
      <IconButton label="Wrap text" active={!!style.wrap} onMouseDown={keepFocus} onClick={() => apply({ wrap: !style.wrap })}>
        <TextWrap size={16} />
      </IconButton>
      <IconButton
        label={merged ? "Unmerge cells" : "Merge cells"}
        active={merged}
        onMouseDown={keepFocus}
        onClick={() => {
          if (merged) store.unmerge();
          else mergeSelection(store, "all", toast);
          store.focusGrid();
        }}
      >
        <TableCellsMerge size={16} />
      </IconButton>
      <ToolbarDivider />
      <IconButton label="Clear formatting" onMouseDown={keepFocus} onClick={() => apply(null)}>
        <RemoveFormatting size={16} />
      </IconButton>
    </>
  );
}
