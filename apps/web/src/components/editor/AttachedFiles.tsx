"use client";
import * as React from "react";
import { Folder, Paperclip, X } from "lucide-react";
import { fileHref, type AIReferenceFolder, type AIReferenceInfo, type AIReferences, type FileMeta } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function amount(f: AIReferenceInfo): string {
  if (!f.readable) return "not readable";
  return f.words === 0 ? "empty" : `${f.words.toLocaleString()} words${f.truncated ? ", first part" : ""}`;
}

function filesIn(f: AIReferenceFolder): string {
  if (!f.total) return "no files in it";
  return f.used < f.total ? `${f.used} of ${plural(f.total, "file")}` : plural(f.total, "file");
}

function Chip({ icon, name, href, note, label, title, onRemove }: { icon: React.ReactNode; name: string; href: string; note: string; label: string; title: string; onRemove: () => void }) {
  return (
    <span className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-surface py-0.5 pl-2 pr-1">
      {icon}
      <a href={href} target="_blank" rel="noreferrer" className="truncate text-text underline-offset-2 hover:underline">
        {name}
      </a>
      <span className="shrink-0">{note}</span>
      <button type="button" aria-label={label} title={title} onClick={onRemove} className="flex size-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-surface-2 hover:text-text">
        <X size={11} />
      </button>
    </span>
  );
}

/**
 * What is attached to the next requests, under the box they are typed in. A folder is shown with its files under it:
 * its own ✕ takes off all of them, a file's ✕ only that file.
 */
export function AttachedFiles({
  refs, goesTo, onRemoveFile, onRemoveFolder, onClear,
}: {
  refs: AIReferences;
  /** The model their text is sent to. */
  goesTo: string;
  onRemoveFile: (id: string) => void;
  onRemoveFolder: (id: string) => void;
  onClear: () => void;
}) {
  if (!refs.files.length && !refs.folders.length) return null;
  const chips = (files: AIReferenceInfo[], inside?: boolean) =>
    files.length > 0 && (
      <ul className={cn("flex min-w-0 flex-wrap gap-1.5", inside && "ml-3 mt-1.5 border-l border-border pl-3")}>
        {files.map((f) => (
          <li key={f.id} className="flex min-w-0 max-w-full">
            <Chip
              icon={<Paperclip size={11} className="shrink-0" />}
              name={f.name}
              href={f.kind === "blob" ? `/api/files/${f.id}/download?inline=1` : fileHref({ id: f.id, kind: f.kind } as FileMeta)}
              note={amount(f)}
              label={`Remove ${f.name}`}
              title="Do not send this file"
              onRemove={() => onRemoveFile(f.id)}
            />
          </li>
        ))}
      </ul>
    );
  return (
    <div className="mt-2 space-y-1.5 px-2 text-xs text-muted">
      {refs.folders.map((folder) => (
        <div key={folder.id}>
          <div className="flex">
            <Chip
              icon={<Folder size={11} className="shrink-0" />}
              name={folder.name}
              href={fileHref({ id: folder.id, kind: "folder" } as FileMeta)}
              note={filesIn(folder)}
              label={`Remove the folder ${folder.name}`}
              title={folder.total ? "Do not send this folder's files" : "Take this folder off"}
              onRemove={() => onRemoveFolder(folder.id)}
            />
          </div>
          {chips(refs.files.filter((f) => f.folderId === folder.id), true)}
        </div>
      ))}
      {chips(refs.files.filter((f) => !refs.folders.some((folder) => folder.id === f.folderId)))}
      <p>
        {refs.files.length > 0 && `Their text goes to ${goesTo} with each request. `}
        {refs.files.length + refs.folders.length > 1 && (
          <button type="button" onClick={onClear} className="text-text underline underline-offset-2 hover:text-accent">
            Remove all
          </button>
        )}
      </p>
    </div>
  );
}
