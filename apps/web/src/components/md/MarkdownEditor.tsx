"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Download, FileText, Save } from "lucide-react";
import { fileHref, type FileMeta } from "@gleamsuite/core";
import { Button, Spinner, useToast } from "@gleamsuite/ui";
import { api, downloadBlob, errorMessage } from "@/lib/api";
import { markdownToHtml } from "@gleamsuite/core";
import { linkTo, useFileThere, useHome } from "@/lib/inApp";
import { uploadFile } from "@/components/drive/upload";
import "@/components/docs/docs.css";

const MAX_BYTES = 2 * 1024 * 1024;

/** Plain-text editor for a Markdown file in Drive, with the formatted result beside it. Saving adds a version to the file. */
export default function MarkdownEditor({ id }: { id: string }) {
  const toast = useToast();
  const router = useRouter();
  const home = useHome();
  const [file, setFile] = React.useState<FileMeta | null>(null);
  const [text, setText] = React.useState("");
  const [saved, setSaved] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [view, setView] = React.useState<"both" | "write" | "read">("both");

  React.useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { file: meta } = await api<{ file: FileMeta }>(`/files/${id}`);
        if (meta.kind !== "blob") throw new Error("This is not a Markdown file");
        if (meta.size > MAX_BYTES) throw new Error("This file is too large to edit here. Download it instead.");
        const res = await fetch(`/api/files/${id}/download`, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`The file could not be read (${res.status})`);
        const body = await res.text();
        if (!live) return;
        setFile(meta);
        setText(body);
        setSaved(body);
      } catch (err) {
        if (live) setError(errorMessage(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);

  // Only the owner can save: a save is stored as a new version of the owner's file.
  const canSave = file?.role === "owner";
  const dirty = text !== saved;
  const html = React.useMemo(() => markdownToHtml(text), [text]);

  const save = React.useCallback(async () => {
    if (!file || !canSave || saving || text === saved) return;
    setSaving(true);
    try {
      await uploadFile(new File([text], file.name, { type: "text/markdown" }), file.parentId, () => {}, new AbortController().signal);
      setSaved(text);
      toast("Saved. Earlier versions are in the file's version history.");
    } catch (err) {
      toast(`Could not save: ${errorMessage(err)}`, "error");
    } finally {
      setSaving(false);
    }
  }, [file, canSave, saving, text, saved, toast]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const toDoc = async () => {
    if (!file) return;
    if (dirty) return toast("Save your changes first", "error");
    try {
      const { file: doc } = await api<{ file: FileMeta }>("/files", {
        body: { name: file.name.replace(/\.(md|markdown)$/i, "") || "Untitled document", kind: "doc", parentId: canSave ? file.parentId : null },
      });
      router.push(`${fileHref(doc)}?import=${file.id}`);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  useFileThere(!!file || !!error);

  if (error) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 text-sm">
        <p>{error}</p>
        <Link {...linkTo(home)} className="font-medium text-accent hover:underline">
          {home.label}
        </Link>
      </div>
    );
  }
  if (!file) {
    return (
      <div className="flex h-dvh items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div data-file-page className="flex h-dvh flex-col bg-bg text-text">
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2">
        <Link {...linkTo(home)} href={!home.app && file.parentId && canSave ? `/drive/folders/${file.parentId}` : home.href} aria-label={home.label} className="rounded p-1.5 hover:bg-surface-2">
          <ArrowLeft size={16} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
          {file.name}
          <span className="ml-2 font-normal text-muted">{!canSave ? "Read only" : dirty ? "Unsaved changes" : "Saved"}</span>
        </h1>
        <div className="flex rounded-md border border-border text-xs" role="group" aria-label="View">
          {(["write", "both", "read"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`px-2.5 py-1.5 ${view === v ? "bg-surface-2 font-medium" : "text-muted hover:text-text"}`}
            >
              {v === "write" ? "Write" : v === "both" ? "Side by side" : "Preview"}
            </button>
          ))}
        </div>
        <Button onClick={toDoc} title="Makes a Document from this file. The Markdown file stays as it is.">
          <FileText size={14} /> Open as document
        </Button>
        <Button onClick={() => downloadBlob(new Blob([text], { type: "text/markdown" }), file.name)}>
          <Download size={14} /> Download
        </Button>
        {canSave && (
          <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>
            <Save size={14} /> {saving ? "Saving" : "Save"}
          </Button>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        {view !== "read" && (
          <textarea
            aria-label="Markdown text"
            className="min-w-0 flex-1 resize-none bg-surface p-5 font-mono text-sm leading-6 outline-none"
            value={text}
            readOnly={!canSave}
            spellCheck
            onChange={(e) => setText(e.target.value)}
          />
        )}
        {view !== "write" && (
          <div className={`min-w-0 flex-1 overflow-y-auto p-5 ${view === "both" ? "border-l border-border" : ""}`} aria-label="Preview">
            <div className="docs-content mx-auto max-w-3xl" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        )}
      </div>
    </div>
  );
}
