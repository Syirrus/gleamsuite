"use client";
import * as React from "react";
import { spellLabel, useSpellcheck } from "@/lib/spellcheck";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TextAlign } from "@tiptap/extension-text-align";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Highlight } from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Youtube } from "@tiptap/extension-youtube";

const VIDEO_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"]);
const isVideoHost = (src: unknown): boolean => {
  try {
    const url = new URL(String(src));
    return url.protocol === "https:" && VIDEO_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
};
/** Table cells that keep a background colour. */
const ColoredCell = TableCell.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });
const ColoredHeader = TableHeader.extend({ addAttributes() { return { ...this.parent?.(), ...cellColorAttribute }; } });

/** The video embed, for YouTube's own hosts only. The stock check lets look-alike hosts through, and a document can arrive from anyone. */
const SafeYoutube = Youtube.extend({
  renderHTML(props) {
    if (!isVideoHost(props.node.attrs.src)) return ["div", { "data-blocked-embed": "" }, "This embed was removed because it does not come from YouTube."];
    return this.parent!(props);
  },
});
import { Placeholder, Selection } from "@tiptap/extensions";
import {
  Check, ChevronDown, Download, FileText, FileUp, Hash, ImagePlus, Link2, Minus, Pencil, PencilLine, Plus, Printer, Table,
  Video,
  Languages, ListTree, PanelTop, Search, Omega, CalendarDays,
} from "lucide-react";
import { DOC_FRAGMENT, DOC_PAGE, newId } from "@gleamsuite/core";
import { Button, Menu, useToast, type MenuItem } from "@gleamsuite/ui";
import { EditorChrome, type AIConfig, type CommentsConfig } from "@/components/editor/EditorChrome";
import { useCollab, type Collab } from "@/lib/collab";
import { useImportOnOpen } from "@/lib/importOnOpen";
import { usePdfDownload } from "@/lib/pdf";
import { useTemplateOnOpen } from "@/lib/templates";
import {
  CommentMark, addCommentMark, commentRange, createSuggestions, hasSuggestions, removeCommentMark, resolveSuggestions,
  suggestionAt, type SuggestionMode, DocImage, LineSpacing, PageBreak, TableOfContents, Indent, cellColorAttribute } from "./extensions";
import { Find } from "./find";
import { FindBar } from "./FindBar";
import { PAGE_ORIGIN, PageGuides, PageSetupDialog, PageStrips, paperVars, readPageSetup, usePageSetup, writePageSetup, type PageLayout } from "./pageSetup";
import { PageGaps } from "./pageGaps";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { imageFiles, insertImageFiles } from "./images";
import { markdownToHtml, unwrapSingleParagraph } from "./markdown";
import { DocsToolbar } from "./DocsToolbar";
import { useDocCommands, type DocCommands } from "./useDocCommands";
import { createDocAgent, insertMatching } from "./agent";
import { useTranslation, type TranslationUI } from "./Translation";
import { useFileActions } from "@/components/editor/fileActions";
import { useDocZoom } from "./zoom";
import { DocOutline } from "./DocOutline";
import { SpecialCharactersDialog, todayText } from "./SpecialCharacters";
import { alt, mod, useShortcuts, type ShortcutRows } from "@/components/editor/Shortcuts";
import "./docs.css";

const AI_CONTEXT_LIMIT = 12_000;

type Panel = "find" | "page" | null;

function DocSurface({
  collab, mode, onEditor, panel, onPanel,
}: {
  collab: Collab;
  mode: React.RefObject<SuggestionMode>;
  onEditor: (editor: Editor | null) => void;
  panel: Panel;
  onPanel: (panel: Panel) => void;
}) {
  const toast = useToast();
  const setup = usePageSetup(collab.doc);
  const zoom = useDocZoom();
  const [layout, setLayout] = React.useState<PageLayout>({ paged: false, fill: 0, pages: 1 });

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          // History comes from the shared Yjs document so undo only reverts the user's own changes.
          undoRedo: false,
          link: { openOnClick: collab.readOnly, autolink: true, defaultProtocol: "https" },
        }),
        TextStyle,
        Color,
        FontFamily,
        FontSize,
        Highlight.configure({ multicolor: true }),
        TextAlign.configure({ types: ["heading", "paragraph"] }),
        LineSpacing,
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
        ColoredCell,
        ColoredHeader,
        Superscript,
        Subscript,
        Indent,
        DocImage.configure({ allowBase64: false }),
        PageBreak,
        PageGaps,
        TableOfContents,
        Find,
        SafeYoutube.configure({ nocookie: true, width: 640, height: 360 }),
        Placeholder.configure({ placeholder: collab.readOnly ? "" : "Start typing" }),
        Selection,
        CommentMark,
        createSuggestions(mode),
        Collaboration.configure({ document: collab.doc, field: DOC_FRAGMENT }),
        // The whole user object is published: the header's presence list relies on its id.
        CollaborationCaret.configure({ provider: collab.provider, user: collab.user }),
      ],
      editable: !collab.readOnly,
      editorProps: {
        attributes: { class: "docs-content", "aria-label": "Document content", spellcheck: "true" },
        handlePaste: (view, event) => {
          if (!view.editable) return false;
          const files = imageFiles(event.clipboardData?.files);
          if (!files.length || event.clipboardData?.getData("text/html")) return false;
          event.preventDefault();
          void insertImageFiles(view, collab.fileId, files, (m) => toast(m, "error"));
          return true;
        },
        handleDrop: (view, event, _slice, moved) => {
          if (moved || !view.editable) return false;
          const files = imageFiles(event.dataTransfer?.files);
          if (!files.length) return false;
          event.preventDefault();
          const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
          void insertImageFiles(view, collab.fileId, files, (m) => toast(m, "error"), pos);
          return true;
        },
      },
    },
    [collab],
  );

  React.useEffect(() => {
    onEditor(editor);
    return () => onEditor(null);
  }, [editor, onEditor]);

  // Undo covers the header, footer and page numbers too.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const undo = (yUndoPluginKey.getState(editor.state) as { undoManager?: Y.UndoManager } | undefined)?.undoManager;
    if (!undo) return;
    undo.addToScope(collab.doc.getMap(DOC_PAGE));
    undo.addTrackedOrigin(PAGE_ORIGIN);
  }, [editor, collab]);

  // Find opens with the usual shortcut in place of the browser's own search, which cannot replace.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        // An open dialog keeps what was typed into it.
        if (panel === "page") return;
        onPanel("find");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onPanel, panel]);

  return (
    <div className="relative flex h-full">
    {panel === "find" && editor && <FindBar editor={editor} onClose={() => onPanel(null)} />}
    {panel === "page" && <PageSetupDialog doc={collab.doc} onClose={() => onPanel(null)} />}
    <DocOutline editor={editor} />
    <div className="docs-scroll min-w-0 flex-1">
      <div
        className={layout.paged ? "docs-paper docs-paged" : "docs-paper"}
        style={{ ...paperVars(setup.paper), ...(zoom !== 100 ? { zoom: zoom / 100 } : {}) }}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && editor?.isEditable) {
            e.preventDefault();
            editor.commands.focus("end");
          }
        }}
      >
        <PageStrips setup={setup} fill={layout.fill} pages={layout.pages} onEdit={collab.readOnly ? undefined : () => onPanel("page")}>
          <EditorContent editor={editor} />
        </PageStrips>
        <PageGuides setup={setup} editor={editor} onLayout={setLayout} />
      </div>
    </div>
    </div>
  );
}

const DOCS_SHORTCUTS: ShortcutRows = [
  ["Bold / italic / underline", `${mod("B")} / ${mod("I")} / ${mod("U")}`],
  ["Strikethrough", mod("Shift + S")],
  ["Superscript / subscript", `${mod(".")} / ${mod(",")}`],
  ["Inline code", mod("E")],
  ["Highlight", mod("Shift + H")],
  ["Normal text", mod(`${alt} + 0`)],
  ["Heading 1 to 4", mod(`${alt} + 1 … 4`)],
  ["Bulleted / numbered list", `${mod("Shift + 8")} / ${mod("Shift + 7")}`],
  ["Checklist", mod("Shift + 9")],
  ["Indent / outdent", `${mod("]")} / ${mod("[")}, or Tab / Shift + Tab in a list`],
  ["Quote / code block", `${mod("Shift + B")} / ${mod(`${alt} + C`)}`],
  ["Align left / center / right / justify", mod("Shift + L / E / R / J")],
  ["Line break without a new paragraph", "Shift + Enter"],
  ["Undo / redo", `${mod("Z")} / ${mod("Y")}`],
  ["Find and replace", mod("F")],
  ["Lists and headings as you type", "Type -, 1., # or > and a space"],
  ["This list", mod("/")],
];

function DocsActions({
  editor, collab, commands, suggesting, onSuggesting, translation, onPanel,
}: {
  onPanel: (panel: Panel) => void;
  translation: TranslationUI;
  editor: Editor | null;
  collab: Collab;
  commands: DocCommands;
  suggesting: boolean;
  onSuggesting: (on: boolean) => void;
}) {
  const toast = useToast();
  const suggestions = useEditorState({
    editor,
    selector: ({ editor: e }) => (e ? { at: suggestionAt(e.state), any: hasSuggestions(e.state.doc) } : { at: null, any: false }),
  }) ?? { at: null, any: false };

  const canEdit = !collab.readOnly;
  const ready = !!editor;
  const fileActions = useFileActions(collab);
  const shortcuts = useShortcuts(DOCS_SHORTCUTS);
  const [chars, setChars] = React.useState(false);
  const [spell, toggleSpell] = useSpellcheck();
  const pdf = usePdfDownload();
  React.useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dom.spellcheck = spell;
  }, [editor, spell]);
  const icon = 14;

  const fileItems: MenuItem[] = [
    ...(canEdit
      ? [
          { label: "Import Word document (.docx)", icon: <FileUp size={icon} />, onSelect: commands.importDocx, disabled: !ready },
          { label: "Import PDF (text only)", icon: <FileUp size={icon} />, onSelect: commands.importPdf, disabled: !ready },
          { label: "Import Markdown or text (.md, .txt)", icon: <FileUp size={icon} />, onSelect: commands.importMarkdown, disabled: !ready },
        ]
      : []),
    { label: translation.startLabel, icon: <Languages size={icon} />, onSelect: translation.start, disabled: !ready, separator: true },
    { label: "Download as Word (.docx)", icon: <Download size={icon} />, onSelect: commands.exportDocx, disabled: !ready, separator: true },
    { label: "Download as Markdown (.md)", icon: <Download size={icon} />, onSelect: commands.exportMarkdown, disabled: !ready },
    ...(pdf ? [{ label: "Download as PDF", icon: <Download size={icon} />, onSelect: commands.exportPdf, disabled: !ready }] : []),
    { label: "Print or save as PDF", icon: <Printer size={icon} />, onSelect: commands.print, disabled: !ready },
    {
      label: canEdit ? "Find and replace" : "Find",
      icon: <Search size={icon} />,
      onSelect: () => onPanel("find"),
      disabled: !ready,
      separator: true,
    },
    { label: "Word count", icon: <Hash size={icon} />, onSelect: commands.wordCount, disabled: !ready },
    { label: spellLabel(spell), onSelect: toggleSpell },
    ...fileActions.items,
    shortcuts.item,
  ];

  const insertItems: MenuItem[] = [
    { label: "Table", icon: <Table size={icon} />, onSelect: commands.insertTable },
    { label: "Image", icon: <ImagePlus size={icon} />, onSelect: commands.pickImage },
    { label: "Video embed", icon: <Video size={icon} />, onSelect: commands.openEmbed },
    { label: "Link", icon: <Link2 size={icon} />, onSelect: commands.openLink },
    { label: "Horizontal line", icon: <Minus size={icon} />, onSelect: () => editor?.chain().focus().setHorizontalRule().run() },
    { label: "Special characters", icon: <Omega size={icon} />, onSelect: () => setChars(true) },
    { label: "Date", icon: <CalendarDays size={icon} />, onSelect: () => editor?.chain().focus().insertContent(todayText()).run() },
    {
      label: "Table of contents",
      icon: <ListTree size={icon} />,
      onSelect: () => editor?.chain().focus().insertContent([{ type: "toc" }, { type: "paragraph" }]).run(),
    },
    { label: "Page setup", icon: <PanelTop size={icon} />, onSelect: () => onPanel("page") },
    {
      label: "Page break",
      icon: <FileText size={icon} />,
      onSelect: () => editor?.chain().focus().insertContent([{ type: "pageBreak" }, { type: "paragraph" }]).run(),
    },
  ];

  const resolve = (accept: boolean, id?: string) => {
    if (editor && !resolveSuggestions(editor, accept, id)) toast("There is no suggestion here");
  };
  const tick = (on: boolean) => (on ? <Check size={icon} /> : <span />);
  const modeItems: MenuItem[] = [
    { label: "Editing", icon: tick(!suggesting), onSelect: () => onSuggesting(false) },
    { label: "Suggesting", icon: tick(suggesting), onSelect: () => onSuggesting(true) },
    { label: "Accept suggestion", icon: <span />, separator: true, disabled: !suggestions.at, onSelect: () => resolve(true, suggestions.at ?? undefined) },
    { label: "Reject suggestion", icon: <span />, disabled: !suggestions.at, onSelect: () => resolve(false, suggestions.at ?? undefined) },
    { label: "Accept all", icon: <span />, separator: true, disabled: !suggestions.any, onSelect: () => resolve(true) },
    { label: "Reject all", icon: <span />, disabled: !suggestions.any, onSelect: () => resolve(false) },
  ];

  return (
    <>
      <Menu
        trigger={
          <Button variant="ghost" size="sm">
            <FileText size={icon} /> File
          </Button>
        }
        items={fileItems}
      />
      {canEdit && (
        <Menu
          trigger={
            <Button variant="ghost" size="sm" disabled={!ready}>
              <Plus size={icon} /> Insert
            </Button>
          }
          items={insertItems}
        />
      )}
      {canEdit && (
        <Menu
          trigger={
            <Button variant="ghost" size="sm" disabled={!ready} className={suggesting ? "text-accent" : undefined}>
              {suggesting ? <PencilLine size={icon} /> : <Pencil size={icon} />}
              {suggesting ? "Suggesting" : "Editing"}
              <ChevronDown size={12} />
            </Button>
          }
          items={modeItems}
        />
      )}
      {translation.chip}
      {translation.dialog}
      {commands.dialogs}
      {fileActions.dialogs}
      {shortcuts.dialog}
      <SpecialCharactersDialog open={chars} onClose={() => setChars(false)} onInsert={(c) => editor?.chain().focus().insertContent(c).run()} />
    </>
  );
}

export default function DocsEditor({ fileId }: { fileId: string }) {
  const state = useCollab(fileId);
  const { collab } = state;
  const [editor, setEditor] = React.useState<Editor | null>(null);
  const translation = useTranslation(state.collab ?? null, editor);
  const [suggesting, setSuggesting] = React.useState(false);
  const mode = React.useRef<SuggestionMode>({ enabled: false, author: "" });
  const commands = useDocCommands(editor, collab);
  const toast = useToast();
  const [panel, setPanel] = React.useState<Panel>(null);
  useImportOnOpen(!!editor && !!collab && state.synced && !collab.readOnly, commands.importFile, (m) => toast(m, "error"));

  // A file made from a template is filled once, and only while it is still empty.
  useTemplateOnOpen(!!editor && !!collab && state.synced && !collab.readOnly, "doc", (template) => {
    if (editor?.isEmpty && template.doc) editor.commands.setContent(markdownToHtml(template.doc), { emitUpdate: true });
  });

  React.useEffect(() => {
    mode.current = { enabled: suggesting && !!collab && !collab.readOnly, author: collab?.user.name ?? "" };
  }, [suggesting, collab]);

  const comments = React.useMemo<CommentsConfig>(
    () => ({
      getAnchor: () => {
        if (!editor || !collab) return { anchor: null, quote: null };
        const { from, to } = editor.state.selection;
        const quote = editor.state.doc.textBetween(from, to, " ").trim().slice(0, 500);
        if (!quote || collab.readOnly) return { anchor: null, quote: quote || null };
        const anchor = newId();
        return addCommentMark(editor, anchor) ? { anchor, quote } : { anchor: null, quote };
      },
      onSelect: (comment) => {
        if (!editor || !comment.anchor) return;
        const range = commentRange(editor, comment.anchor);
        if (!range) return;
        if (editor.isEditable) editor.commands.setTextSelection(range);
        const at = editor.view.domAtPos(range.from + 1).node;
        const el = at instanceof HTMLElement ? at : at.parentElement;
        el?.scrollIntoView({ block: "center", behavior: "smooth" });
      },
      onClosed: (comment) => {
        // Viewers and commenters cannot change the document; the server would discard the edit.
        if (editor && collab && !collab.readOnly && comment.anchor) removeCommentMark(editor, comment.anchor);
      },
    }),
    [editor, collab],
  );

  const ai = React.useMemo<AIConfig>(
    () => ({
      module: "docs",
      agent: editor && collab && !collab.readOnly ? createDocAgent(editor, () => collab.file.name, { get: () => readPageSetup(collab.doc), set: (patch) => writePageSetup(collab.doc, patch) }) : undefined,
      getInput: (task) => {
        const meta = { title: collab?.file.name ?? "" };
        if (!editor) return { context: "", meta };
        if (task.id === "docs.rewrite") {
          const { from, to } = editor.state.selection;
          return { context: editor.state.doc.textBetween(from, to, "\n"), meta };
        }
        return { context: editor.getText({ blockSeparator: "\n" }).slice(0, AI_CONTEXT_LIMIT), meta };
      },
      onApply:
        editor && collab && !collab.readOnly
          ? (task, text) => {
              const html = unwrapSingleParagraph(markdownToHtml(text));
              if (!html) return;
              // The answer takes the font, size and colour of the text it lands in.
              const { from, to } = editor.state.selection;
              const start = task.id === "docs.rewrite" ? from : to;
              editor
                .chain()
                .focus()
                .command(({ tr }) => {
                  insertMatching(editor, tr, start, to, html);
                  return true;
                })
                .run();
            }
          : undefined,
      applyLabel: (task) => (task.id === "docs.rewrite" ? "Replace selection" : "Insert"),
    }),
    [editor, collab],
  );

  return (
    <EditorChrome
      state={state}
      email={{ attachment: commands.buildDocx, label: "Word file" }}
      actions={
        collab ? (
          <DocsActions editor={editor} collab={collab} commands={commands} suggesting={suggesting} onSuggesting={setSuggesting} translation={translation} onPanel={setPanel} />
        ) : undefined
      }
      besideAssistant={editor ? translation.button : undefined}
      toolbar={editor && collab && !collab.readOnly ? <DocsToolbar editor={editor} commands={commands} /> : undefined}
      comments={comments}
      ai={ai}
    >
      {(c) => (
        <div className="flex h-full flex-col">
          {translation.banner}
          <div className="min-h-0 flex-1">
            <DocSurface collab={c} mode={mode} onEditor={setEditor} panel={panel} onPanel={setPanel} />
          </div>
        </div>
      )}
    </EditorChrome>
  );
}
