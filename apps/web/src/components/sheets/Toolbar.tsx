"use client";
import * as React from "react";
import {
  Baseline, Bold, Italic, PaintBucket, Redo2, RemoveFormatting, TextAlignCenter, TextAlignEnd, TextAlignStart,
  Underline, Undo2,
} from "lucide-react";
import type { CellStyle } from "@gleamsuite/core";
import { IconButton, Select, useToast } from "@gleamsuite/ui";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import { useTopic, type SheetStore } from "./store";

const keepFocus = (e: React.MouseEvent) => e.preventDefault();

function ColorButton({
  label, value, fallback, onPick, children,
}: { label: string; value: string | undefined; fallback: string; onPick: (color: string) => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const pick = React.useRef(onPick);
  pick.current = onPick;
  // React's onChange fires on every drag inside the picker; the native event fires once when a color is chosen.
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onChange = () => pick.current(el.value);
    el.addEventListener("change", onChange);
    return () => el.removeEventListener("change", onChange);
  }, []);
  return (
    <label title={label} className="relative inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-surface-2">
      {children}
      <span aria-hidden className="absolute bottom-1 h-[3px] w-4 rounded-full" style={{ background: value ?? "transparent" }} />
      <input
        key={value ?? "none"}
        ref={ref}
        type="color"
        aria-label={label}
        defaultValue={value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
  );
}

export function SheetsToolbar({ store }: { store: SheetStore }) {
  useTopic(store, "sel");
  useTopic(store, "data");
  const toast = useToast();
  const style = store.activeStyle;

  const apply = (patch: Partial<CellStyle> | null) => {
    if (!store.applyStyle(patch)) toast("The selection is very large, so only cells with content were formatted");
    store.focusGrid();
  };
  const toggle = (key: "bold" | "italic" | "underline") => apply({ [key]: !style[key] });
  const align = (value: NonNullable<CellStyle["align"]>) => apply({ align: style.align === value ? undefined : value });

  return (
    <>
      <IconButton label="Undo" onMouseDown={keepFocus} onClick={() => store.undo()}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo" onMouseDown={keepFocus} onClick={() => store.redo()}>
        <Redo2 size={16} />
      </IconButton>
      <ToolbarDivider />
      <Select
        aria-label="Number format"
        className="h-8 text-xs"
        value={style.format ?? "auto"}
        onChange={(e) => apply({ format: e.target.value as CellStyle["format"] })}
      >
        <option value="auto">Automatic</option>
        <option value="number">Number (1,234.50)</option>
        <option value="percent">Percent (12.5%)</option>
        <option value="currency">Currency ($1,234.50)</option>
        <option value="text">Plain text</option>
      </Select>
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
      <ColorButton label="Text color" value={style.color} fallback="#b3261e" onPick={(color) => apply({ color })}>
        <Baseline size={16} />
      </ColorButton>
      <ColorButton label="Fill color" value={style.bg} fallback="#ffe08a" onPick={(bg) => apply({ bg })}>
        <PaintBucket size={16} />
      </ColorButton>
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
      <ToolbarDivider />
      <IconButton label="Clear formatting" onMouseDown={keepFocus} onClick={() => apply(null)}>
        <RemoveFormatting size={16} />
      </IconButton>
    </>
  );
}
