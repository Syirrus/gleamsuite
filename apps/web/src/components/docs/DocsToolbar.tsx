"use client";
import * as React from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Bold, ChevronDown, Code, Highlighter, ImagePlus, Italic, Link2, List,
  ListChecks, ListOrdered, Minus, PaintRoller, Plus, Printer, UnfoldVertical, Redo2, RemoveFormatting, SquareCode, Strikethrough, Table, TextQuote, Underline,
  Undo2, Video,
  Superscript as SuperscriptIcon, Subscript as SubscriptIcon, ListIndentIncrease, ListIndentDecrease, PaintBucket,
} from "lucide-react";
import { ColorPicker, IconButton, Menu, Select } from "@gleamsuite/ui";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import type { Mark as PMMark } from "@tiptap/pm/model";
import { DocChartTools, InsertDocChart, selectedChart, setChart } from "./chartNode";
import type { DocCommands } from "./useDocCommands";
import { DEFAULT_FONT_PT, DOC_FONTS, fontName, fontPt } from "./fonts";
import { LINE_SPACINGS, lineSpacingId } from "@gleamsuite/core/docs";
import { DOC_ZOOMS, setDocZoom, useDocZoom } from "./zoom";
import { CellSelection } from "@tiptap/pm/tables";

// Character formatting that paint format copies; comments, suggestions and links stay put.
const PAINT_MARKS = ["bold", "italic", "underline", "strike", "code", "textStyle", "highlight"];

/** Formatting at the cursor, or of the first text in the selection. */
function captureFormat(editor: Editor): PMMark[] {
  const { state } = editor;
  const { from, to, empty, $from } = state.selection;
  let marks: readonly PMMark[] | null = null;
  if (empty) marks = state.storedMarks ?? $from.marks();
  else {
    state.doc.nodesBetween(from, to, (node) => {
      if (marks) return false;
      if (node.isText) marks = node.marks;
      return true;
    });
  }
  return (marks ?? []).filter((m) => PAINT_MARKS.includes(m.type.name));
}

function applyFormat(editor: Editor, marks: PMMark[]): void {
  const { state, view } = editor;
  const { from, to } = state.selection;
  const tr = state.tr;
  for (const name of PAINT_MARKS) {
    const type = state.schema.marks[name];
    if (type) tr.removeMark(from, to, type);
  }
  for (const mark of marks) tr.addMark(from, to, mark);
  view.dispatch(tr);
}

/**
 * Paint format: click to copy the formatting at the selection, then select
 * other text to apply it. Escape or a second click cancels.
 */
function usePaintFormat(editor: Editor) {
  const [copied, setCopied] = React.useState<PMMark[] | null>(null);

  React.useEffect(() => {
    if (!copied) return;
    const dom = editor.view.dom as HTMLElement;
    dom.classList.add("doc-painting");
    const onUp = () =>
      // Let the editor settle the selection made by this mouse gesture first.
      setTimeout(() => {
        if (editor.isDestroyed || editor.state.selection.empty) return;
        applyFormat(editor, copied);
        setCopied(null);
      }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCopied(null);
    };
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keydown", onKey);
    return () => {
      dom.classList.remove("doc-painting");
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keydown", onKey);
    };
  }, [editor, copied]);

  return { active: !!copied, toggle: () => setCopied(copied ? null : captureFormat(editor)) };
}

function FontSizeTool({ value, onChange }: { value: number; onChange: (pt: number) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const clamp = (n: number) => Math.min(400, Math.max(1, Math.round(n * 10) / 10));
  const commit = () => {
    const n = Number(draft);
    if (draft !== null && Number.isFinite(n) && n > 0) onChange(clamp(n));
    setDraft(null);
  };
  return (
    <span className="inline-flex shrink-0 items-center">
      <IconButton label="Decrease font size" onMouseDown={keepSelection} onClick={() => onChange(clamp(value - 1))}>
        <Minus size={14} />
      </IconButton>
      <input
        aria-label="Font size"
        inputMode="decimal"
        className="h-7 w-10 rounded-md border border-border bg-surface text-center text-sm text-text focus:outline-2 focus:outline-accent"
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
      <IconButton label="Increase font size" onMouseDown={keepSelection} onClick={() => onChange(clamp(value + 1))}>
        <Plus size={14} />
      </IconButton>
    </span>
  );
}

// Keeps the editor selection when a toolbar control is pressed.
const keepSelection = (e: React.MouseEvent) => e.preventDefault();

/** Whether the table's first row is a header row. */
function isHeaderRow(e: Editor): boolean {
  const { $from } = e.state.selection;
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name === "table") return node.firstChild?.firstChild?.type.name === "tableHeader";
  }
  return false;
}

function Tool({
  label, active, onClick, children,
}: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <IconButton label={label} active={active} onMouseDown={keepSelection} onClick={onClick}>
      {children}
    </IconButton>
  );
}

const BLOCKS = [
  { value: "p", label: "Normal text" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
  { value: "h4", label: "Heading 4" },
];

export function DocsToolbar({ editor, commands }: { editor: Editor; commands: DocCommands }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const level = [1, 2, 3, 4].find((l) => e.isActive("heading", { level: l }));
      return {
        block: level ? `h${level}` : "p",
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        code: e.isActive("code"),
        link: e.isActive("link"),
        color: (e.getAttributes("textStyle").color as string | undefined) ?? null,
        font: fontName(e.getAttributes("textStyle").fontFamily),
        size: fontPt(e.getAttributes("textStyle").fontSize) ?? DEFAULT_FONT_PT,
        highlight: e.isActive("highlight") ? ((e.getAttributes("highlight").color as string | undefined) ?? "#fff2a8") : null,
        align: (["center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
        spacing: lineSpacingId(e.getAttributes(level ? "heading" : "paragraph").lineHeight),
        bulletList: e.isActive("bulletList"),
        orderedList: e.isActive("orderedList"),
        taskList: e.isActive("taskList"),
        blockquote: e.isActive("blockquote"),
        codeBlock: e.isActive("codeBlock"),
        inTable: e.isActive("table"),
        superscript: e.isActive("superscript"),
        subscript: e.isActive("subscript"),
        canMerge: e.state.selection instanceof CellSelection,
        canSplit: e.can().splitCell(),
        headerRow: !!e.isActive("table") && isHeaderRow(e),
        cellColor: (e.getAttributes("tableCell").backgroundColor ?? e.getAttributes("tableHeader").backgroundColor ?? null) as string | null,
        chart: selectedChart(e)?.attrs ?? null,
        picture: e.isActive("image"),
        pictureWidth: (e.getAttributes("image").width as number | null | undefined) ?? null,
        pictureAlign: (e.getAttributes("image").align as string | null | undefined) ?? null,
      };
    },
  });

  const chain = () => editor.chain().focus();
  const { chart } = s;
  const placed = chart ? chart.align : s.pictureAlign;
  const size = 16;
  const paint = usePaintFormat(editor);
  const zoom = useDocZoom();

  return (
    <>
      <Tool label="Print or save as PDF" onClick={commands.print}>
        <Printer size={size} />
      </Tool>
      <Tool label="Undo" onClick={() => chain().undo().run()}>
        <Undo2 size={size} />
      </Tool>
      <Tool label="Redo" onClick={() => chain().redo().run()}>
        <Redo2 size={size} />
      </Tool>
      <Tool label={paint.active ? "Paint format: select text to apply (Esc cancels)" : "Paint format"} active={paint.active} onClick={paint.toggle}>
        <PaintRoller size={size} />
      </Tool>
      <Select aria-label="Zoom" title="Zoom" className="h-8 w-24" value={String(zoom)} onChange={(e) => setDocZoom(Number(e.target.value))}>
        {DOC_ZOOMS.map((z) => (
          <option key={z} value={z}>
            {z}%
          </option>
        ))}
      </Select>
      <ToolbarDivider />

      <Select
        aria-label="Text style"
        className="h-8 w-32"
        value={s.block}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "p") chain().setParagraph().run();
          else chain().setHeading({ level: Number(v.slice(1)) as 1 | 2 | 3 | 4 }).run();
        }}
      >
        {BLOCKS.map((b) => (
          <option key={b.value} value={b.value}>
            {b.label}
          </option>
        ))}
      </Select>
      <ToolbarDivider />

      <Menu
        trigger={
          <button
            type="button"
            aria-label="Font"
            title="Font"
            onMouseDown={keepSelection}
            className="inline-flex h-8 w-36 shrink-0 items-center justify-between gap-1 rounded-md border border-border bg-surface px-2 text-sm text-text hover:bg-surface-2"
          >
            <span className="truncate">{s.font ?? "Default"}</span>
            <ChevronDown size={14} className="shrink-0 text-muted" />
          </button>
        }
        items={[
          { label: "Default", checked: !s.font, onSelect: () => chain().unsetFontFamily().run() },
          ...DOC_FONTS.map((f, i) => ({
            label: f.name,
            checked: s.font === f.name,
            separator: i === 0,
            labelStyle: { fontFamily: f.family, fontSize: 15 },
            onSelect: () => chain().setFontFamily(f.family).run(),
          })),
        ]}
      />
      <FontSizeTool value={s.size} onChange={(pt) => chain().setFontSize(`${pt}pt`).run()} />
      <ToolbarDivider />

      <Tool label="Bold" active={s.bold} onClick={() => chain().toggleBold().run()}>
        <Bold size={size} />
      </Tool>
      <Tool label="Italic" active={s.italic} onClick={() => chain().toggleItalic().run()}>
        <Italic size={size} />
      </Tool>
      <Tool label="Underline" active={s.underline} onClick={() => chain().toggleUnderline().run()}>
        <Underline size={size} />
      </Tool>
      <Tool label="Strikethrough" active={s.strike} onClick={() => chain().toggleStrike().run()}>
        <Strikethrough size={size} />
      </Tool>
      <Tool label="Inline code" active={s.code} onClick={() => chain().toggleCode().run()}>
        <Code size={size} />
      </Tool>
      <Tool label="Superscript" active={s.superscript} onClick={() => chain().unsetSubscript().toggleSuperscript().run()}>
        <SuperscriptIcon size={size} />
      </Tool>
      <Tool label="Subscript" active={s.subscript} onClick={() => chain().unsetSuperscript().toggleSubscript().run()}>
        <SubscriptIcon size={size} />
      </Tool>
      <ColorPicker
        label="Text color"
        value={s.color}
        keepFocus
        onPick={(c) => editor.chain().focus().setColor(c).run()}
        onReset={() => editor.chain().focus().unsetColor().run()}
      >
        <Baseline size={14} />
      </ColorPicker>
      <ColorPicker
        label="Highlight color"
        value={s.highlight}
        keepFocus
        onPick={(c) => editor.chain().focus().setHighlight({ color: c }).run()}
        onReset={() => editor.chain().focus().unsetHighlight().run()}
        resetLabel="None"
      >
        <Highlighter size={14} />
      </ColorPicker>
      <Tool
        label="Clear formatting"
        onClick={() =>
          chain()
            .unsetMark("bold").unsetMark("italic").unsetMark("underline").unsetMark("strike")
            .unsetMark("code").unsetMark("textStyle").unsetMark("highlight").unsetMark("superscript").unsetMark("subscript")
            .run()
        }
      >
        <RemoveFormatting size={size} />
      </Tool>
      <ToolbarDivider />

      <Tool label="Align left" active={s.align === "left"} onClick={() => chain().setTextAlign("left").run()}>
        <AlignLeft size={size} />
      </Tool>
      <Tool label="Align center" active={s.align === "center"} onClick={() => chain().setTextAlign("center").run()}>
        <AlignCenter size={size} />
      </Tool>
      <Tool label="Align right" active={s.align === "right"} onClick={() => chain().setTextAlign("right").run()}>
        <AlignRight size={size} />
      </Tool>
      <Tool label="Justify" active={s.align === "justify"} onClick={() => chain().setTextAlign("justify").run()}>
        <AlignJustify size={size} />
      </Tool>
      <Menu
        trigger={
          <IconButton label="Line spacing" active={s.spacing !== "default"} onMouseDown={keepSelection}>
            <UnfoldVertical size={size} />
          </IconButton>
        }
        items={LINE_SPACINGS.map((l) => ({ label: l.name, checked: s.spacing === l.id, onSelect: () => chain().setLineSpacing(l.value).run() }))}
      />
      <ToolbarDivider />

      <Tool label="Bulleted list" active={s.bulletList} onClick={() => chain().toggleBulletList().run()}>
        <List size={size} />
      </Tool>
      <Tool label="Numbered list" active={s.orderedList} onClick={() => chain().toggleOrderedList().run()}>
        <ListOrdered size={size} />
      </Tool>
      <Tool label="Checklist" active={s.taskList} onClick={() => chain().toggleTaskList().run()}>
        <ListChecks size={size} />
      </Tool>
      <Tool label="Quote" active={s.blockquote} onClick={() => chain().toggleBlockquote().run()}>
        <TextQuote size={size} />
      </Tool>
      <Tool label="Code block" active={s.codeBlock} onClick={() => chain().toggleCodeBlock().run()}>
        <SquareCode size={size} />
      </Tool>
      <Tool label="Decrease indent" onClick={() => chain().outdent().run()}>
        <ListIndentDecrease size={size} />
      </Tool>
      <Tool label="Increase indent" onClick={() => chain().indent().run()}>
        <ListIndentIncrease size={size} />
      </Tool>
      <ToolbarDivider />

      <Tool label="Link" active={s.link} onClick={commands.openLink}>
        <Link2 size={size} />
      </Tool>
      <Tool label="Insert image" onClick={commands.pickImage}>
        <ImagePlus size={size} />
      </Tool>
      <InsertDocChart onSheet={commands.chartFromSheet} onType={commands.chartFromNumbers} onTable={s.inTable ? commands.chartFromTable : undefined} />
      {chart && <DocChartTools editor={editor} attrs={chart} onNumbers={commands.chartNumbers} />}
      {(s.picture || chart) && (
        <>
          {s.picture && <Select
            aria-label="Picture size"
            className="h-8 w-28"
            value={s.pictureWidth ? String(s.pictureWidth) : ""}
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => editor.chain().updateAttributes("image", { width: e.target.value ? Number(e.target.value) : null }).run()}
          >
            <option value="">Full size</option>
            {[...new Set([15, 20, 25, 33, 50, 66, 75, 100, ...(s.pictureWidth ? [s.pictureWidth] : [])])]
              .sort((a, b) => a - b)
              .map((w) => (
                <option key={w} value={w}>
                  {w}% wide
                </option>
              ))}
          </Select>}
          {(
            [
              ["left", "On the left, text beside it", <AlignLeft key="l" size={size} />],
              ["center", "In the middle", <AlignCenter key="c" size={size} />],
              ["right", "On the right, text beside it", <AlignRight key="r" size={size} />],
            ] as const
          ).map(([align, label, icon]) => (
            <Tool
              key={align}
              label={label}
              active={placed === align}
              onClick={() => (chart ? setChart(editor, { align: placed === align ? null : align }) : editor.chain().updateAttributes("image", { align: placed === align ? null : align }).run())}
            >
              {icon}
            </Tool>
          ))}
        </>
      )}
      <Tool label="Embed video" onClick={commands.openEmbed}>
        <Video size={size} />
      </Tool>
      <Tool label="Horizontal line" onClick={() => chain().setHorizontalRule().run()}>
        <Minus size={size} />
      </Tool>
      <Menu
        trigger={
          <IconButton label="Table" active={s.inTable} onMouseDown={keepSelection}>
            <Table size={size} />
          </IconButton>
        }
        items={[
          { label: "Insert table", onSelect: commands.insertTable },
          { label: "Add row above", separator: true, disabled: !s.inTable, onSelect: () => chain().addRowBefore().run() },
          { label: "Add row below", disabled: !s.inTable, onSelect: () => chain().addRowAfter().run() },
          { label: "Add column left", disabled: !s.inTable, onSelect: () => chain().addColumnBefore().run() },
          { label: "Add column right", disabled: !s.inTable, onSelect: () => chain().addColumnAfter().run() },
          { label: "Delete row", separator: true, disabled: !s.inTable, onSelect: () => chain().deleteRow().run() },
          { label: "Delete column", disabled: !s.inTable, onSelect: () => chain().deleteColumn().run() },
          { label: "Merge cells", separator: true, disabled: !s.canMerge, onSelect: () => chain().mergeCells().run() },
          { label: "Unmerge cells", disabled: !s.canSplit, onSelect: () => chain().splitCell().run() },
          { label: "Header row", checked: s.headerRow, disabled: !s.inTable, onSelect: () => chain().toggleHeaderRow().run() },
          { label: "Delete table", danger: true, separator: true, disabled: !s.inTable, onSelect: () => chain().deleteTable().run() },
        ]}
      />
      {s.inTable && (
        <ColorPicker
          label="Cell color"
          value={s.cellColor}
          keepFocus
          onPick={(c) => editor.chain().focus().setCellAttribute("backgroundColor", c).run()}
          onReset={() => editor.chain().focus().setCellAttribute("backgroundColor", null).run()}
          resetLabel="No color"
        >
          <PaintBucket size={14} />
        </ColorPicker>
      )}
    </>
  );
}
