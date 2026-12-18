"use client";
import * as React from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Baseline, Bold, Code, Highlighter, ImagePlus, Italic, Link2, List,
  ListChecks, ListOrdered, Minus, Redo2, RemoveFormatting, SquareCode, Strikethrough, Table, TextQuote, Underline,
  Undo2, Video,
} from "lucide-react";
import { IconButton, Menu, Select, cn } from "@gleamsuite/ui";
import { ToolbarDivider } from "@/components/editor/EditorChrome";
import type { DocCommands } from "./useDocCommands";

// Keeps the editor selection when a toolbar control is pressed.
const keepSelection = (e: React.MouseEvent) => e.preventDefault();

function Tool({
  label, active, onClick, children,
}: { label: string; active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <IconButton label={label} active={active} onMouseDown={keepSelection} onClick={onClick}>
      {children}
    </IconButton>
  );
}

function ColorTool({
  label, value, fallback, onPick, children,
}: { label: string; value: string | null; fallback: string; onPick: (color: string) => void; children: React.ReactNode }) {
  const hex = value && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return (
    <label
      title={label}
      className={cn(
        "relative inline-flex h-8 w-8 shrink-0 cursor-pointer flex-col items-center justify-center rounded-md text-text transition-colors",
        "hover:bg-surface-2 focus-within:outline-2 focus-within:outline-accent",
      )}
    >
      {children}
      <span aria-hidden className="mt-0.5 h-1 w-4 rounded-sm border border-border" style={{ background: value ?? "transparent" }} />
      <input
        type="color"
        aria-label={label}
        value={hex}
        onChange={(e) => onPick(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </label>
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
        highlight: e.isActive("highlight") ? ((e.getAttributes("highlight").color as string | undefined) ?? "#fff2a8") : null,
        align: (["center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left",
        bulletList: e.isActive("bulletList"),
        orderedList: e.isActive("orderedList"),
        taskList: e.isActive("taskList"),
        blockquote: e.isActive("blockquote"),
        codeBlock: e.isActive("codeBlock"),
        inTable: e.isActive("table"),
      };
    },
  });

  const chain = () => editor.chain().focus();
  const size = 16;

  return (
    <>
      <Tool label="Undo" onClick={() => chain().undo().run()}>
        <Undo2 size={size} />
      </Tool>
      <Tool label="Redo" onClick={() => chain().redo().run()}>
        <Redo2 size={size} />
      </Tool>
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
      <ColorTool label="Text color" value={s.color} fallback="#000000" onPick={(c) => editor.chain().setColor(c).run()}>
        <Baseline size={14} />
      </ColorTool>
      <ColorTool
        label="Highlight color"
        value={s.highlight}
        fallback="#fff2a8"
        onPick={(c) => editor.chain().setHighlight({ color: c }).run()}
      >
        <Highlighter size={14} />
      </ColorTool>
      <Tool
        label="Clear formatting"
        onClick={() =>
          chain()
            .unsetMark("bold").unsetMark("italic").unsetMark("underline").unsetMark("strike")
            .unsetMark("code").unsetMark("textStyle").unsetMark("highlight")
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
      <ToolbarDivider />

      <Tool label="Link" active={s.link} onClick={commands.openLink}>
        <Link2 size={size} />
      </Tool>
      <Tool label="Insert image" onClick={commands.pickImage}>
        <ImagePlus size={size} />
      </Tool>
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
          { label: "Delete table", danger: true, disabled: !s.inTable, onSelect: () => chain().deleteTable().run() },
        ]}
      />
    </>
  );
}
