"use client";
import * as React from "react";
import type { Editor } from "@tiptap/react";
import { Button, Dialog, Field, Input, useToast } from "@gleamsuite/ui";
import { downloadBlob, errorMessage, uploadMedia } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { imageFiles, insertImageFiles } from "./images";

export interface DocCommands {
  openLink: () => void;
  openEmbed: () => void;
  pickImage: () => void;
  insertTable: () => void;
  importDocx: () => void;
  importPdf: () => void;
  importMarkdown: () => void;
  /** Loads a .docx, .pdf, .md or .txt file into the document. */
  importFile: (file: File) => Promise<void>;
  exportDocx: () => void;
  exportPdf: () => void;
  exportMarkdown: () => void;
  /** The document as a Word file, for attaching to an email. */
  buildDocx: () => Promise<{ blob: Blob; filename: string } | null>;
  print: () => void;
  wordCount: () => void;
  /** Dialogs and hidden file inputs backing the commands; render once. */
  dialogs: React.ReactNode;
}

const ALLOWED_LINK = /^(https?:\/\/|mailto:|tel:)/i;

/** Commands shared by the toolbar and the header menus, with the dialogs they open. */
export function useDocCommands(editor: Editor | null, collab: Collab | null): DocCommands {
  const toast = useToast();
  const imageInput = React.useRef<HTMLInputElement>(null);
  const docxInput = React.useRef<HTMLInputElement>(null);
  const pdfInput = React.useRef<HTMLInputElement>(null);
  const mdInput = React.useRef<HTMLInputElement>(null);
  const [link, setLink] = React.useState<string | null>(null);
  const [embed, setEmbed] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<{ html: string; name: string } | null>(null);

  const applyLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || link === null) return;
    let href = link.trim();
    if (!href) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLink(null);
      return;
    }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(href)) href = `https://${href}`;
    if (!ALLOWED_LINK.test(href)) {
      toast("Enter a web, email or phone link", "error");
      return;
    }
    if (editor.state.selection.empty && !editor.isActive("link")) {
      editor.chain().focus().insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
    setLink(null);
  };

  const applyEmbed = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || embed === null) return;
    if (!editor.chain().focus().setYoutubeVideo({ src: embed.trim() }).run()) {
      toast("Enter a valid YouTube link", "error");
      return;
    }
    setEmbed(null);
  };

  const onImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = imageFiles(e.target.files);
    e.target.value = "";
    if (!editor || !collab || !files.length) return;
    editor.commands.focus();
    void insertImageFiles(editor.view, collab.fileId, files, (m) => toast(m, "error"));
  };

  const importFile = async (file: File) => {
    if (!editor || !collab) return;
    const ext = (file.name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
    const kind = ext === "pdf" ? "pdf" : ext === "docx" ? "docx" : ext === "md" || ext === "markdown" ? "md" : ext === "txt" ? "txt" : null;
    if (!kind) return toast("This kind of file cannot be imported into a document", "error");
    toast(kind === "pdf" ? "Importing text from the PDF" : "Importing the document");
    try {
      let html: string;
      if (kind === "md") {
        const { markdownToHtml } = await import("@gleamsuite/core");
        html = markdownToHtml(await file.text());
      } else if (kind === "txt") {
        const { escapeHtml } = await import("@gleamsuite/core");
        html = (await file.text())
          .replace(/\r\n?/g, "\n")
          .split(/\n{2,}/)
          .filter((p) => p.trim())
          .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
          .join("");
      } else {
        const { docxToHtml, pdfToHtml } = await import("./importFiles");
        html = kind === "docx" ? await docxToHtml(file, (image) => uploadMedia(collab.fileId, image)) : await pdfToHtml(file);
      }
      if (!html.trim()) {
        toast(kind === "pdf" ? "This PDF is a scan, so it has no text to import. Attach it to the assistant and ask it to write the text into this document." : "This file has no content to import.", "error");
        return;
      }
      if (editor.isEmpty) editor.commands.setContent(html);
      else setPending({ html, name: file.name });
    } catch (err) {
      toast(`Could not import this file: ${errorMessage(err)}`, "error");
    }
  };

  const onImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void importFile(file);
  };

  const exportMarkdown = async () => {
    if (!editor || !collab) return;
    try {
      const { docToMarkdown } = await import("./exportMarkdown");
      const base = collab.file.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Document";
      downloadBlob(new Blob([docToMarkdown(editor.getJSON())], { type: "text/markdown" }), `${base}.md`);
    } catch (err) {
      toast(`Could not export this document: ${errorMessage(err)}`, "error");
    }
  };

  const finishImport = (replace: boolean) => {
    if (!editor || !pending) return;
    if (replace) editor.chain().focus().setContent(pending.html).run();
    else editor.chain().focus().insertContent(pending.html).run();
    setPending(null);
  };

  const buildDocx = async () => {
    if (!editor || !collab) return null;
    const { exportDocx: run } = await import("./exportDocx");
    const { readPageSetup } = await import("@gleamsuite/core/docs");
    const blob = await run(editor.getJSON(), collab.file.name, readPageSetup(collab.doc));
    const base = collab.file.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Document";
    return { blob, filename: `${base}.docx` };
  };

  const exportDocx = async () => {
    if (!editor || !collab) return;
    try {
      const made = await buildDocx();
      if (made) downloadBlob(made.blob, made.filename);
    } catch (err) {
      toast(`Could not export this document: ${errorMessage(err)}`, "error");
    }
  };

  const exportPdf = async () => {
    if (!editor || !collab) return;
    toast("Making the PDF");
    try {
      const made = await buildDocx();
      const { downloadAsPdf } = await import("@/lib/pdf");
      if (made) await downloadAsPdf(made.blob, "docx", collab.file.name);
    } catch (err) {
      toast(`Could not make the PDF: ${errorMessage(err)}`, "error");
    }
  };

  const wordCount = () => {
    if (!editor) return;
    const text = editor.getText({ blockSeparator: "\n" });
    const words = text.match(/\S+/g)?.length ?? 0;
    const chars = text.replace(/\n/g, "").length;
    toast(`${words.toLocaleString()} ${words === 1 ? "word" : "words"}, ${chars.toLocaleString()} ${chars === 1 ? "character" : "characters"}`);
  };

  const dialogs = (
    <>
      <input ref={imageInput} type="file" accept="image/*" multiple hidden onChange={onImages} />
      <input
        ref={docxInput}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        hidden
        onChange={onImport}
      />
      <input ref={pdfInput} type="file" accept=".pdf,application/pdf" hidden onChange={onImport} />
      <input ref={mdInput} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={onImport} />

      <Dialog
        open={link !== null}
        onClose={() => setLink(null)}
        title="Link"
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setLink(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="docs-link-form">
              Apply
            </Button>
          </>
        }
      >
        <form id="docs-link-form" onSubmit={applyLink}>
          <Field label="Address" hint="Leave empty to remove the link.">
            <Input autoFocus value={link ?? ""} onChange={(e) => setLink(e.target.value)} placeholder="https://example.com" />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={embed !== null}
        onClose={() => setEmbed(null)}
        title="Embed a video"
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setEmbed(null)}>Cancel</Button>
            <Button variant="primary" type="submit" form="docs-embed-form">
              Insert
            </Button>
          </>
        }
      >
        <form id="docs-embed-form" onSubmit={applyEmbed}>
          <Field label="YouTube link">
            <Input autoFocus value={embed ?? ""} onChange={(e) => setEmbed(e.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title="Import into this document"
        width="max-w-md"
        footer={
          <>
            <Button onClick={() => setPending(null)}>Cancel</Button>
            <Button onClick={() => finishImport(false)}>Insert at cursor</Button>
            <Button variant="danger" onClick={() => finishImport(true)}>
              Replace document
            </Button>
          </>
        }
      >
        <p className="text-sm">
          This document already has content. You can add <span className="font-medium">{pending?.name}</span> at the cursor, or
          replace everything with it. Replacing can be undone from version history.
        </p>
      </Dialog>
    </>
  );

  return {
    openLink: () => setLink(editor ? ((editor.getAttributes("link").href as string | undefined) ?? "") : ""),
    openEmbed: () => setEmbed(""),
    pickImage: () => imageInput.current?.click(),
    insertTable: () => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    importDocx: () => docxInput.current?.click(),
    importPdf: () => pdfInput.current?.click(),
    importMarkdown: () => mdInput.current?.click(),
    importFile,
    exportDocx: () => void exportDocx(),
    exportPdf: () => void exportPdf(),
    exportMarkdown: () => void exportMarkdown(),
    buildDocx,
    // After the menu that asked for it has closed, so it is not in the printout.
    print: () => void setTimeout(() => window.print(), 80),
    wordCount,
    dialogs,
  };
}
