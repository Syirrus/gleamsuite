"use client";
import * as React from "react";
import { BookOpenText, Folder, Paperclip, X } from "lucide-react";
import { fileHref, type AIReferenceFolder, type AIReferenceInfo, type AIReferences, type FileMeta, type PdfTrouble, type ScanProblem } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { lookThrough, useLooked } from "@/lib/review";
import { shortTime } from "@/lib/scans";
import { FileShield } from "./Shielded";

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const TROUBLE: Record<PdfTrouble, string> = {
  scan: "a scan, not readable",
  locked: "locked with a password",
  broken: "damaged, not readable",
  large: "too large to read",
  slow: "took too long to read",
};

const STOPPED: Record<ScanProblem, string> = {
  blind: "a scan; this model cannot see pictures",
  away: "a scan; the model did not answer",
  outside: "a scan; it may not leave this network",
  none: "a scan; no AI model is set up",
  covered: "a scan; no AI model on your network can read it",
  unopened: "could not be opened",
  unclear: "the model could not make it out",
};

/** What the label of a file says after its name. */
function amount(f: AIReferenceInfo, reading: boolean, blind: boolean): string {
  if (f.held && !f.picture) return f.held === "changed" ? "changed since you looked" : f.held === "new" ? "not looked through yet" : "held back";
  if (f.photo) return "photo, as text";
  if (f.picture) return blind ? "this model cannot see pictures" : "photo";
  if (f.scan && f.scan.state !== "done") {
    if (f.scan.problem && f.scan.whole) return STOPPED[f.scan.problem];
    if (reading && f.scan.state === "waiting" && !f.scan.done) return "a scan, waits its turn";
    // Short, so the file's name keeps its room in a narrow panel.
    if (reading) return `reading ${Math.min(f.scan.done + 1, f.scan.total)} of ${f.scan.total}${(f.scan.left ?? 0) >= 50 ? `, ${shortTime(f.scan.left!)}` : ""}`;
  }
  if (f.scan?.whole && f.scan.enough) return `${f.scan.done} of ${plural(f.scan.total, "page")} from a scan`;
  if (f.scan?.whole && f.scan.state === "done") return f.words ? `${plural(f.pages ?? f.scan.total, "page")} from a scan${f.truncated ? ", the parts that fit" : ""}` : "a scan without text";
  if (f.why) return TROUBLE[f.why];
  if (!f.readable) return "not readable";
  if (f.pages) return `${plural(f.pages, "page")}${f.truncated ? ", the parts that fit" : ""}`;
  return f.words === 0 ? "empty" : `${f.words.toLocaleString()} words${f.truncated ? ", first part" : ""}`;
}

function filesIn(f: AIReferenceFolder): string {
  if (!f.total) return "no files in it";
  return f.used < f.total ? `${f.used} of ${plural(f.total, "file")}` : plural(f.total, "file");
}

function Chip({ icon, name, href, note, more, shield, label, title, onRemove }: { more?: React.ReactNode; shield?: React.ReactNode; icon: React.ReactNode; name: string; href: string; note: string; label: string; title: string; onRemove: () => void }) {
  return (
    <span className="flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-surface py-0.5 pl-2 pr-1">
      {icon}
      <a href={href} target="_blank" rel="noreferrer" className="min-w-16 truncate text-text underline-offset-2 hover:underline">
        {name}
      </a>
      <span className="min-w-0 shrink-0 max-w-[70%] truncate" title={note}>{note}</span>
      {shield}
      {more}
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
  refs, blind, research, goesTo, covered, reading, onRead, onRemoveFile, onRemoveFolder, onRemoveResearch, onClear,
}: {
  /** Saved research that goes along. */
  research: { id: string; title: string; sources: number }[];
  onRemoveResearch: (id: string) => void;
  refs: AIReferences;
  /** The model cannot see pictures, so attached photos do not go along. */
  blind: boolean;
  /** The model their text is sent to. */
  goesTo: string;
  /** The anonymizer is on. */
  covered: boolean;
  /** The files whose scanned pages are being read now. */
  reading: string[];
  /** Reads the scanned pages of a file that is mostly text, or tries again. */
  onRead: (file: AIReferenceInfo) => void;
  onRemoveFile: (id: string) => void;
  onRemoveFolder: (id: string) => void;
  onClear: () => void;
}) {
  const looked = useLooked(refs.files.map((f) => f.id));
  if (!refs.files.length && !refs.folders.length && !research.length) return null;
  const chips = (files: AIReferenceInfo[], inside?: boolean) =>
    files.length > 0 && (
      <ul className={cn("flex min-w-0 flex-wrap gap-1.5", inside && "ml-3 mt-1.5 border-l border-border pl-3")}>
        {files.map((f) => (
          <li key={f.id} className="flex min-w-0 max-w-full">
            <Chip
              icon={<Paperclip size={11} className="shrink-0" />}
              name={f.name}
              href={f.kind === "blob" ? `/api/files/${f.id}/download?inline=1` : fileHref({ id: f.id, kind: f.kind } as FileMeta)}
              note={amount(f, reading.includes(f.id), blind)}
              shield={
                looked && (
                  <button type="button" disabled={!!f.picture} aria-label={`Look through ${f.name}`} onClick={() => void lookThrough([f])} className="shrink-0">
                    <FileShield id={f.id} looked={looked} picture={!!f.picture} size={13} />
                  </button>
                )
              }
              more={
                f.scan && !f.held && f.scan.state !== "done" && !reading.includes(f.id) && (!f.scan.whole || f.scan.problem || f.scan.enough) ? (
                  <button type="button" onClick={() => onRead(f)} title={f.scan.whole ? "Read the pages again" : "These pages are pictures or empty. The AI model can read what is on them."} className="shrink-0 rounded-full px-1.5 text-text underline underline-offset-2 hover:text-accent">
                    {f.scan.problem ? "Try again" : f.scan.whole ? "Read the rest" : `Read ${plural(f.scan.total - f.scan.done, "scanned page")}`}
                  </button>
                ) : null
              }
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
      {research.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {research.map((r) => (
            <li key={r.id} className="flex min-w-0 max-w-full">
              <Chip
                icon={<BookOpenText size={11} className="shrink-0 text-accent" />}
                name={r.title}
                href={`/research/${r.id}`}
                note={`research, ${plural(r.sources, "source")}`}
                label={`Remove the research ${r.title}`}
                title="Do not use this research here"
                onRemove={() => onRemoveResearch(r.id)}
              />
            </li>
          ))}
        </ul>
      )}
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
        {covered && refs.files.length > 0
          ? refs.files.every((f) => f.picture) ? "Pictures are held back by the anonymizer. " : `Their text goes to ${goesTo} with each request, with labels for what is hidden.${refs.files.some((f) => f.picture) ? " The pictures are held back." : ""} `
          : refs.files.length > 0 ? `${refs.files.some((f) => f.picture && !blind) ? (refs.files.length === 1 ? "The photo goes" : refs.files.every((f) => f.picture) ? "The photos go" : "Their text, and the photos, go") : "Their text goes"} to ${goesTo} with each request. ` : research.length > 0 && `The parts of it that fit a request go to ${goesTo}. `}
        {refs.files.some((f) => f.scan?.done && f.words > 0) && "Text from a scan can have a wrong letter or digit. "}
        {refs.files.length + refs.folders.length + research.length > 1 && (
          <button type="button" onClick={onClear} className="text-text underline underline-offset-2 hover:text-accent">
            Remove all
          </button>
        )}
      </p>
    </div>
  );
}
