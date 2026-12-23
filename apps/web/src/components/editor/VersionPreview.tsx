"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import * as Y from "yjs";
import { ArrowDown, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import type { FileKind, FileVersion } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Spinner } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { frozenCollab, type Collab } from "@/lib/collab";

export interface VersionChanges {
  /** How many places differ from the file as it is now. */
  count: number;
  /** Differences that cannot be marked in place, in words. */
  notes: string[];
  /** Goes to the next marked place, round and round. */
  next?: () => void;
}

export interface VersionViewProps {
  /** The earlier version, as a document nobody can change. */
  collab: Collab;
  /** The file as it is now. */
  now: Y.Doc;
  /** Whether to show what differs. */
  marks: boolean;
  onChanges: (changes: VersionChanges) => void;
}

const loading = () => (
  <div className="flex h-full items-center justify-center">
    <Spinner />
  </div>
);
const VIEWS: Partial<Record<FileKind, React.ComponentType<VersionViewProps>>> = {
  doc: dynamic(() => import("@/components/docs/VersionView"), { ssr: false, loading }),
  sheet: dynamic(() => import("@/components/sheets/VersionView"), { ssr: false, loading }),
  slides: dynamic(() => import("@/components/slides/VersionView"), { ssr: false, loading }),
};

/** Whether versions of this kind of file can be looked at here. */
export const canPreview = (kind: FileKind) => kind in VIEWS;

async function fetchDoc(path: string): Promise<Y.Doc> {
  const res = await fetch(`/api${path}`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "This version could not be read");
  const doc = new Y.Doc();
  const state = new Uint8Array(await res.arrayBuffer());
  if (state.length) Y.applyUpdate(doc, state);
  return doc;
}

export const versionName = (v: FileVersion) => v.label || "Auto-saved";

/** Shows an earlier version of a file before it is restored, with what differs from the file now. */
export function VersionPreview({
  fileId, kind, versions, index, busy, onIndex, onRestore, onClose,
}: {
  fileId: string;
  kind: FileKind;
  /** Newest first. */
  versions: FileVersion[];
  index: number;
  busy: boolean;
  onIndex: (index: number) => void;
  onRestore: (version: FileVersion) => void;
  onClose: () => void;
}) {
  const version = versions[index]!;
  const [marks, setMarks] = React.useState(true);
  const [now, setNow] = React.useState<Y.Doc | null>(null);
  const [then, setThen] = React.useState<{ id: string; collab: Collab } | null>(null);
  const [changes, setChanges] = React.useState<VersionChanges | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const View = VIEWS[kind]!;

  React.useEffect(() => {
    let live = true;
    let doc: Y.Doc | null = null;
    fetchDoc(`/files/${fileId}/state`).then(
      (d) => {
        doc = d;
        if (live) setNow(d);
        else d.destroy();
      },
      (err) => live && setError(errorMessage(err)),
    );
    return () => {
      live = false;
      doc?.destroy();
    };
  }, [fileId]);

  React.useEffect(() => {
    let live = true;
    let collab: Collab | null = null;
    setChanges(null);
    setError(null);
    fetchDoc(`/files/${fileId}/versions/${version.id}/state`).then(
      (doc) => {
        if (!live) return doc.destroy();
        collab = frozenCollab(fileId, kind, doc);
        setThen({ id: version.id, collab });
      },
      (err) => live && setError(errorMessage(err)),
    );
    return () => {
      live = false;
      setThen(null);
      collab?.awareness.destroy();
      collab?.doc.destroy();
    };
  }, [fileId, kind, version.id]);

  const ready = now && then?.id === version.id;
  return (
    <Dialog
      open
      onClose={onClose}
      width="max-w-6xl"
      title={`${versionName(version)}, ${new Date(version.createdAt).toLocaleString()}`}
      footer={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button variant="primary" disabled={busy || !ready} onClick={() => onRestore(version)}>
            <RotateCcw size={14} /> Restore this version
          </Button>
        </>
      }
    >
      <div className="-mx-5 -my-4 flex h-[calc(85vh-7.5rem)] flex-col">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-5 py-2 text-sm">
          <span className="flex items-center">
            <IconButton label="Older version" disabled={index >= versions.length - 1} onClick={() => onIndex(index + 1)}>
              <ChevronLeft size={16} />
            </IconButton>
            <IconButton label="Newer version" disabled={index === 0} onClick={() => onIndex(index - 1)}>
              <ChevronRight size={16} />
            </IconButton>
          </span>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} />
            Mark what differs from now
          </label>
          {changes && (
            <span role="status" className="text-muted">
              {changes.count === 0 ? "The same as the file is now" : `${changes.count} ${changes.count === 1 ? "difference" : "differences"}`}
            </span>
          )}
          {marks && changes?.next && (
            <Button size="sm" onClick={changes.next}>
              <ArrowDown size={13} /> Next difference
            </Button>
          )}
          {marks && !!changes?.count && kind === "doc" && (
            <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
              <span>
                <span className="doc-ver-old">Green</span> is only in this version
              </span>
              <span>
                <span className="doc-ver-now">Red</span> was added since
              </span>
            </span>
          )}
        </div>
        {marks && !!changes?.notes.length && (
          <ul className="space-y-0.5 border-b border-border px-5 py-2 text-xs text-muted">
            {changes.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        <div className="min-h-0 flex-1">
          {error ? <p className="p-6 text-sm text-danger">{error}</p> : ready ? <View key={version.id} collab={then.collab} now={now} marks={marks} onChanges={setChanges} /> : loading()}
        </div>
      </div>
    </Dialog>
  );
}
