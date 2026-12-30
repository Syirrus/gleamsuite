"use client";
import * as React from "react";
import {
  AlignCenter, AlignLeft, AlignRight, Ban, Baseline, Bold, BringToFront, Film, ImageIcon, Italic,
  LayoutTemplate, Music, PaintBucket, PenLine, Redo2, SendToBack, Trash2, Type, Undo2, Wallpaper, Sparkles,
  Underline, Strikethrough, List, ListOrdered, ListIndentDecrease, ListIndentIncrease, Link as LinkIcon, ChevronDown, AlignHorizontalDistributeCenter, AlignStartVertical, AlignCenterVertical, AlignEndVertical,
  AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, AlignVerticalSpaceAround, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd,
} from "lucide-react";
import type { MasterSlide, ShapeChoice, SlideElement, SlideLayout, SlideLine } from "@gleamsuite/core";
import { Button, ColorPicker, IconButton, Menu, Select } from "@gleamsuite/ui";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import { DOC_FONTS, fontName } from "@/components/docs/fonts";
import { ChangeShape, InsertLine, InsertShape, LineMenu, StrokeMenu } from "./shapeTools";
import { InsertChart } from "./chartTools";
import { InsertTable } from "./tableTools";
import type { TextTools } from "./textTools";
import { LAYOUTS, TRANSITIONS, hasText, isShape, resolveFill, resolveStroke, toHex6, type Arrange, type SlideData, type SlideTransition } from "@gleamsuite/core/slides";

export type MediaKind = "image" | "video" | "audio";

export interface SlidesToolbarProps {
  slide: SlideData | undefined;
  master: MasterSlide;
  selected: SlideElement[];
  /** Tools for the selected text; null when nothing with text is selected. */
  text: TextTools | null;
  onUndo: () => void;
  onRedo: () => void;
  onInsertText: () => void;
  onInsertShape: (choice: ShapeChoice) => void;
  /** Turns the selected shapes into another one. */
  onShape: (choice: ShapeChoice) => void;
  /** Draws a line next, or joins the two selected elements with it. */
  onInsertLine: (line: SlideLine) => void;
  /** Whether a line is about to be drawn. */
  drawing: boolean;
  /** Whether two elements are selected that a line can join. */
  joins: boolean;
  onLine: (patch: Partial<SlideLine>) => void;
  onInsertTable: (rows: number, cols: number) => void;
  /** The Table menu while a table is selected. */
  table: React.ReactNode;
  onInsertChart: (from: "sheet" | "rows" | "table") => void;
  /** The tools of a chart while one is selected. */
  chart: React.ReactNode;
  onFiles: (files: File[]) => void;
  onMediaUrl: (kind: MediaKind) => void;
  onPatch: (patch: Partial<SlideElement>) => void;
  onOrder: (dir: 1 | -1) => void;
  /** Lines the selected elements up, or spreads them evenly. */
  onArrange: (how: Arrange) => void;
  onDelete: () => void;
  onLayout: (layout: SlideLayout) => void;
  onBackground: (color: string) => void;
  /** Sets how slides come in when presenting; `all` applies it to every slide. */
  onTransition: (transition: SlideTransition | "", all: boolean) => void;
}

const FONT_SIZES = [10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 44, 54, 64, 80, 96];
const ACCEPT: Record<MediaKind, string> = { image: "image/*", video: "video/*", audio: "audio/*" };

export function SlidesToolbar({
  slide, master, selected, text, onUndo, onRedo, onInsertText, onInsertShape, onShape, onInsertLine, drawing, joins, onLine, onInsertTable, table, onInsertChart, chart, onFiles, onMediaUrl, onPatch, onOrder, onArrange, onDelete, onLayout, onBackground, onTransition,
}: SlidesToolbarProps) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [accept, setAccept] = React.useState(ACCEPT.image);

  const pick = (kind: MediaKind) => {
    setAccept(ACCEPT[kind]);
    // Wait for the accept attribute to update before opening the picker.
    setTimeout(() => fileRef.current?.click(), 0);
  };

  const first = selected[0];
  const fillable = selected.filter((e) => hasText(e) || e.table || e.chart);
  const firstText = fillable[0];
  const shapes = selected.filter(isShape);
  const lines = selected.filter((e) => e.type === "line");
  const edged = selected.filter((e) => hasText(e) || e.table || e.type === "line");
  const noSlide = !slide;
  const sizes = text?.size && !FONT_SIZES.includes(text.size) ? [...FONT_SIZES, text.size].sort((a, b) => a - b) : FONT_SIZES;
  const face = text?.font ? fontName(text.font) : null;
  /** A tool for the selected text. It leaves the cursor in the text being edited. */
  const tool = (label: string, icon: React.ReactNode, onClick: () => void, active?: boolean, disabled = !text) => (
    <IconButton label={label} disabled={disabled} active={active} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      {icon}
    </IconButton>
  );

  return (
    <div data-text-tools className="contents">
      <IconButton label="Undo" onClick={onUndo}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo" onClick={onRedo}>
        <Redo2 size={16} />
      </IconButton>
      <ToolbarDivider />

      <IconButton label="Insert text box" disabled={noSlide} onClick={onInsertText}>
        <Type size={16} />
      </IconButton>
      <InsertShape disabled={noSlide} onPick={onInsertShape} />
      <InsertLine disabled={noSlide} active={drawing} joins={joins} onPick={onInsertLine} />
      <InsertTable disabled={noSlide} onInsert={onInsertTable} />
      <InsertChart disabled={noSlide} onSheet={() => onInsertChart("sheet")} onType={() => onInsertChart("rows")} onTable={table ? () => onInsertChart("table") : undefined} />
      <Menu
        trigger={
          <IconButton label="Insert image" disabled={noSlide}>
            <ImageIcon size={16} />
          </IconButton>
        }
        items={[
          { label: "Upload image", onSelect: () => pick("image") },
          { label: "Image from URL", onSelect: () => onMediaUrl("image") },
        ]}
      />
      <Menu
        trigger={
          <IconButton label="Insert video" disabled={noSlide}>
            <Film size={16} />
          </IconButton>
        }
        items={[
          { label: "Upload video", onSelect: () => pick("video") },
          { label: "Video from URL", onSelect: () => onMediaUrl("video") },
        ]}
      />
      <Menu
        trigger={
          <IconButton label="Insert audio" disabled={noSlide}>
            <Music size={16} />
          </IconButton>
        }
        items={[
          { label: "Upload audio", onSelect: () => pick("audio") },
          { label: "Audio from URL", onSelect: () => onMediaUrl("audio") },
        ]}
      />
      <input
        ref={fileRef}
        type="file"
        accept={accept}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      <ToolbarDivider />

      <Menu
        trigger={
          <button
            type="button"
            aria-label="Font"
            title="Font"
            disabled={!text}
            onMouseDown={(e) => e.preventDefault()}
            className="inline-flex h-8 w-32 shrink-0 items-center justify-between gap-1 rounded-md border border-border bg-surface px-2 text-sm text-text hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-40"
          >
            <span className="truncate">{!text ? "Font" : text.font === undefined ? "Several" : (face ?? "Theme font")}</span>
            <ChevronDown size={14} className="shrink-0 text-muted" />
          </button>
        }
        items={[
          { label: "Theme font", checked: text?.font === null, onSelect: () => text?.set({ font: undefined }) },
          ...DOC_FONTS.map((f, i) => ({
            label: f.name,
            checked: face === f.name,
            separator: i === 0,
            labelStyle: { fontFamily: f.family, fontSize: 15 },
            onSelect: () => text?.set({ font: f.family }),
          })),
        ]}
      />
      <Select
        aria-label="Font size"
        title="Font size"
        className="h-8 w-20 disabled:opacity-40"
        disabled={!text}
        value={text?.size ? String(text.size) : ""}
        onChange={(e) => text?.set({ fontSize: Number(e.target.value) })}
      >
        {!text?.size && <option value="">{text ? "–" : "Size"}</option>}
        {sizes.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </Select>
      {tool("Bold", <Bold size={16} />, () => text?.set({ bold: !text.bold }), text?.bold)}
      {tool("Italic", <Italic size={16} />, () => text?.set({ italic: !text.italic }), text?.italic)}
      {tool("Underline", <Underline size={16} />, () => text?.set({ underline: !text.underline }), text?.underline)}
      {tool("Strikethrough", <Strikethrough size={16} />, () => text?.set({ strike: !text.strike }), text?.strike)}
      <ColorPicker
        label="Text color"
        keepFocus
        disabled={!text}
        value={toHex6(text?.color ?? undefined, "#000000")}
        onPick={(color) => text?.set({ color })}
        onReset={() => text?.set({ color: undefined })}
        resetLabel="Theme color"
      >
        <Baseline size={15} />
      </ColorPicker>
      {tool("Link", <LinkIcon size={16} />, () => text?.openLink(), !!text?.link)}
      {tool("Align left", <AlignLeft size={16} />, () => text?.set({ align: "left" }), text?.align === "left")}
      {tool("Align center", <AlignCenter size={16} />, () => text?.set({ align: "center" }), text?.align === "center")}
      {tool("Align right", <AlignRight size={16} />, () => text?.set({ align: "right" }), text?.align === "right")}
      {tool("Bulleted list", <List size={16} />, () => text?.toggleList("bullet"), text?.list === "bullet")}
      {tool("Numbered list", <ListOrdered size={16} />, () => text?.toggleList("number"), text?.list === "number")}
      {tool("Decrease list level", <ListIndentDecrease size={16} />, () => text?.indent(-1), undefined, !text?.list)}
      {tool("Increase list level", <ListIndentIncrease size={16} />, () => text?.indent(1), undefined, !text?.list)}
      <Menu
        trigger={
          <IconButton label="Vertical position of the text" disabled={!text} onMouseDown={(e) => e.preventDefault()}>
            <AlignVerticalSpaceAround size={16} />
          </IconButton>
        }
        items={([["top", "Top", AlignVerticalJustifyStart], ["middle", "Middle", AlignVerticalJustifyCenter], ["bottom", "Bottom", AlignVerticalJustifyEnd]] as const).map(([valign, label, Icon]) => ({
          label, icon: <Icon size={14} />, checked: text?.valign === valign, onSelect: () => onPatch({ valign }),
        }))}
      />
      {table && (
        <>
          <ToolbarDivider />
          {table}
        </>
      )}
      {chart && (
        <>
          <ToolbarDivider />
          {chart}
        </>
      )}
      {lines.length > 0 && lines.length === selected.length && (
        <>
          <ToolbarDivider />
          <LineMenu selected={lines} onLine={onLine} />
        </>
      )}
      <ToolbarDivider />

      <ColorPicker
        label="Fill color"
        disabled={fillable.length === 0}
        value={toHex6((firstText && resolveFill(firstText, master)) ?? undefined, "#ffffff")}
        onPick={(fill) => onPatch({ fill })}
        onReset={() => onPatch({ fill: "none" })}
        resetLabel="No fill"
      >
        <PaintBucket size={15} />
      </ColorPicker>
      <ColorPicker
        label={lines.length && lines.length === edged.length ? "Line color" : "Border color"}
        disabled={edged.length === 0}
        value={toHex6((edged[0] && resolveStroke(edged[0], master)) ?? undefined, "#000000")}
        onPick={(stroke) => onPatch({ stroke })}
        onReset={() => onPatch({ stroke: "none" })}
        resetLabel={lines.length && lines.length === edged.length ? "Theme color" : "No border"}
      >
        <PenLine size={15} />
      </ColorPicker>
      <StrokeMenu selected={edged.filter((e) => !e.table)} onPatch={onPatch} />
      {shapes.length > 0 && shapes.length === selected.length && <ChangeShape selected={shapes} onPick={onShape} />}
      <Menu
        trigger={
          <IconButton label="Remove fill or border" disabled={fillable.length === 0}>
            <Ban size={15} />
          </IconButton>
        }
        items={[
          { label: "No fill", onSelect: () => onPatch({ fill: "none" }) },
          { label: "No border", onSelect: () => onPatch({ stroke: "none" }) },
          {
            label: "Use theme colors",
            separator: true,
            onSelect: () => onPatch({ fill: undefined, stroke: undefined, color: undefined }),
          },
        ]}
      />
      <ToolbarDivider />

      <IconButton label="Bring forward" disabled={!first} onClick={() => onOrder(1)}>
        <BringToFront size={16} />
      </IconButton>
      <IconButton label="Send backward" disabled={!first} onClick={() => onOrder(-1)}>
        <SendToBack size={16} />
      </IconButton>
      <Menu
        trigger={
          <IconButton label={selected.length > 1 ? "Line up and distribute" : "Line up on the slide"} disabled={!first}>
            <AlignHorizontalDistributeCenter size={16} />
          </IconButton>
        }
        items={[
          { label: "Line up left edges", icon: <AlignStartVertical size={14} />, onSelect: () => onArrange("left") },
          { label: "Line up centers", icon: <AlignCenterVertical size={14} />, onSelect: () => onArrange("center") },
          { label: "Line up right edges", icon: <AlignEndVertical size={14} />, onSelect: () => onArrange("right") },
          { label: "Line up top edges", icon: <AlignStartHorizontal size={14} />, separator: true, onSelect: () => onArrange("top") },
          { label: "Line up middles", icon: <AlignCenterHorizontal size={14} />, onSelect: () => onArrange("middle") },
          { label: "Line up bottom edges", icon: <AlignEndHorizontal size={14} />, onSelect: () => onArrange("bottom") },
          { label: "Distribute horizontally", separator: true, disabled: selected.length < 3, onSelect: () => onArrange("spread-h") },
          { label: "Distribute vertically", disabled: selected.length < 3, onSelect: () => onArrange("spread-v") },
        ]}
      />
      <IconButton label="Delete element" disabled={!first} onClick={onDelete}>
        <Trash2 size={16} />
      </IconButton>
      <ToolbarDivider />

      <Menu
        trigger={
          <Button variant="ghost" size="sm" disabled={noSlide} className="h-8">
            <LayoutTemplate size={15} /> Layout
          </Button>
        }
        items={LAYOUTS.map((l) => ({
          label: slide?.layout === l.id ? `${l.label} (current)` : l.label,
          onSelect: () => onLayout(l.id),
        }))}
      />
      <ColorPicker
        label="Slide background"
        disabled={noSlide}
        value={toHex6(slide?.background || master.background, "#ffffff")}
        onPick={onBackground}
        onReset={() => onBackground("")}
        resetLabel="Theme background"
      >
        <Wallpaper size={15} />
      </ColorPicker>
      {slide?.background && (
        <Button variant="ghost" size="sm" className="h-8" onClick={() => onBackground("")}>
          Use theme background
        </Button>
      )}
      <Menu
        trigger={
          <Button variant="ghost" size="sm" className="h-8" disabled={noSlide} title="How this slide comes in when presenting">
            <Sparkles size={15} /> {TRANSITIONS.find((t) => t.id === (slide?.transition ?? ""))?.label ?? "Transition"}
          </Button>
        }
        items={[
          ...TRANSITIONS.map((t) => ({
            label: (slide?.transition ?? "") === t.id ? `${t.label} (current)` : t.label,
            onSelect: () => onTransition(t.id, false),
          })),
          { label: "Use this on every slide", separator: true, onSelect: () => onTransition(slide?.transition ?? "", true) },
        ]}
      />
    </div>
  );
}
