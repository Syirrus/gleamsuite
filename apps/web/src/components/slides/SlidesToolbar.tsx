"use client";
import * as React from "react";
import {
  AlignCenter, AlignLeft, AlignRight, Ban, Baseline, Bold, BringToFront, Circle, Film, ImageIcon, Italic,
  LayoutTemplate, Music, PaintBucket, PenLine, Redo2, SendToBack, Square, Trash2, Type, Undo2, Wallpaper, Sparkles,
  Underline, Strikethrough, AlignHorizontalDistributeCenter, AlignStartVertical, AlignCenterVertical, AlignEndVertical,
  AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal,
} from "lucide-react";
import type { MasterSlide, SlideElement, SlideLayout } from "@gleamsuite/core";
import { Button, ColorPicker, IconButton, Menu, Select } from "@gleamsuite/ui";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import { LAYOUTS, TRANSITIONS, hasText, resolveFill, resolveText, toHex6, type Arrange, type SlideData, type SlideTransition } from "./model";

export type MediaKind = "image" | "video" | "audio";

export interface SlidesToolbarProps {
  slide: SlideData | undefined;
  master: MasterSlide;
  selected: SlideElement[];
  onUndo: () => void;
  onRedo: () => void;
  onInsert: (type: "text" | "rect" | "ellipse") => void;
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
  slide, master, selected, onUndo, onRedo, onInsert, onFiles, onMediaUrl, onPatch, onOrder, onArrange, onDelete, onLayout, onBackground, onTransition,
}: SlidesToolbarProps) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [accept, setAccept] = React.useState(ACCEPT.image);

  const pick = (kind: MediaKind) => {
    setAccept(ACCEPT[kind]);
    // Wait for the accept attribute to update before opening the picker.
    setTimeout(() => fileRef.current?.click(), 0);
  };

  const first = selected[0];
  const textual = selected.filter(hasText);
  const firstText = textual[0];
  const text = firstText ? resolveText(firstText, master) : null;
  const fillable = textual;
  const noSlide = !slide;
  const sizes = text && !FONT_SIZES.includes(text.fontSize) ? [...FONT_SIZES, text.fontSize].sort((a, b) => a - b) : FONT_SIZES;

  return (
    <>
      <IconButton label="Undo" onClick={onUndo}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo" onClick={onRedo}>
        <Redo2 size={16} />
      </IconButton>
      <ToolbarDivider />

      <IconButton label="Insert text box" disabled={noSlide} onClick={() => onInsert("text")}>
        <Type size={16} />
      </IconButton>
      <IconButton label="Insert rectangle" disabled={noSlide} onClick={() => onInsert("rect")}>
        <Square size={16} />
      </IconButton>
      <IconButton label="Insert ellipse" disabled={noSlide} onClick={() => onInsert("ellipse")}>
        <Circle size={16} />
      </IconButton>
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

      <Select
        aria-label="Font size"
        className="h-8 w-[4.5rem]"
        disabled={!text}
        value={text ? String(text.fontSize) : ""}
        onChange={(e) => onPatch({ fontSize: Number(e.target.value) })}
      >
        {!text && <option value="">Size</option>}
        {sizes.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </Select>
      <IconButton label="Bold" disabled={!text} active={!!text?.bold} onClick={() => onPatch({ bold: !text?.bold })}>
        <Bold size={16} />
      </IconButton>
      <IconButton label="Italic" disabled={!text} active={!!text?.italic} onClick={() => onPatch({ italic: !text?.italic })}>
        <Italic size={16} />
      </IconButton>
      <IconButton label="Underline" disabled={!text} active={!!text?.underline} onClick={() => onPatch({ underline: !text?.underline || undefined })}>
        <Underline size={16} />
      </IconButton>
      <IconButton label="Strikethrough" disabled={!text} active={!!text?.strike} onClick={() => onPatch({ strike: !text?.strike || undefined })}>
        <Strikethrough size={16} />
      </IconButton>
      <IconButton label="Align left" disabled={!text} active={text?.align === "left"} onClick={() => onPatch({ align: "left" })}>
        <AlignLeft size={16} />
      </IconButton>
      <IconButton label="Align center" disabled={!text} active={text?.align === "center"} onClick={() => onPatch({ align: "center" })}>
        <AlignCenter size={16} />
      </IconButton>
      <IconButton label="Align right" disabled={!text} active={text?.align === "right"} onClick={() => onPatch({ align: "right" })}>
        <AlignRight size={16} />
      </IconButton>
      <ColorPicker
        label="Text color"
        disabled={!text}
        value={toHex6(text?.color, "#000000")}
        onPick={(color) => onPatch({ color })}
        onReset={() => onPatch({ color: undefined })}
        resetLabel="Theme color"
      >
        <Baseline size={15} />
      </ColorPicker>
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
        label="Border color"
        disabled={fillable.length === 0}
        value={toHex6(firstText?.stroke, "#000000")}
        onPick={(stroke) => onPatch({ stroke })}
        onReset={() => onPatch({ stroke: undefined })}
        resetLabel="No border"
      >
        <PenLine size={15} />
      </ColorPicker>
      <Menu
        trigger={
          <IconButton label="Remove fill or border" disabled={fillable.length === 0}>
            <Ban size={15} />
          </IconButton>
        }
        items={[
          { label: "No fill", onSelect: () => onPatch({ fill: "none" }) },
          { label: "No border", onSelect: () => onPatch({ stroke: undefined }) },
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
    </>
  );
}
