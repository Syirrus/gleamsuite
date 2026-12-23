"use client";
import * as React from "react";
import { Download, Eye, RotateCcw } from "lucide-react";
import type { FileKind, FileVersion } from "@gleamsuite/core";
import { formatBytes } from "@gleamsuite/core";
import { Button, Dialog, Input, Spinner, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { VersionPreview, canPreview, versionName } from "./VersionPreview";

/** Lists saved versions of a file; lets editors name a version, look at an older one and restore it. */
export function VersionHistory({
  fileId, kind, canEdit, onClose, onRestored,
}: { fileId: string; kind: FileKind; canEdit: boolean; onClose: () => void; onRestored?: () => void }) {
  const toast = useToast();
  const [versions, setVersions] = React.useState<FileVersion[] | null>(null);
  const [label, setLabel] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  /** Which version is being looked at, as a place in the list. */
  const [looking, setLooking] = React.useState<number | null>(null);
  const isBlob = kind === "blob";

  const load = React.useCallback(async () => {
    try {
      setVersions((await api<{ versions: FileVersion[] }>(`/files/${fileId}/versions`)).versions);
    } catch (err) {
      toast(errorMessage(err), "error");
      setVersions([]);
    }
  }, [fileId, toast]);

  React.useEffect(() => {
    load();
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/files/${fileId}/versions`, { body: { label: label.trim() || undefined } });
      setLabel("");
      await load();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const restore = async (v: FileVersion) => {
    if (!window.confirm("Restore this version? The current state is saved as a version first, so you can undo this.")) return;
    setBusy(true);
    try {
      await api(`/files/${fileId}/versions/${v.id}/restore`, { method: "POST" });
      toast("Version restored");
      onRestored?.();
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} title="Version history">
      {canEdit && !isBlob && (
        <form onSubmit={save} className="mb-4 flex gap-2">
          <Input placeholder="Name this version (optional)" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button type="submit" variant="primary" disabled={busy}>
            Save version
          </Button>
        </form>
      )}
      {!versions ? (
        <div className="flex justify-center py-6">
          <Spinner />
        </div>
      ) : versions.length === 0 ? (
        <p className="py-4 text-sm text-muted">
          {isBlob ? "No earlier versions. Upload a file with the same name to this folder to add one." : "No versions yet. Versions are saved automatically while you edit."}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {versions.map((v, i) => (
            <li key={v.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="break-words text-sm font-medium">{versionName(v)}</div>
                <div className="text-xs text-muted">
                  {new Date(v.createdAt).toLocaleString()}
                  {v.createdByName && ` · ${v.createdByName}`} · {formatBytes(v.size)}
                </div>
              </div>
              {isBlob && (
                <a href={`/api/files/${fileId}/versions/${v.id}/download`} className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs font-medium hover:bg-surface-2">
                  <Download size={13} /> Download
                </a>
              )}
              {canEdit && canPreview(kind) && (
                <Button size="sm" onClick={() => setLooking(i)} disabled={busy}>
                  <Eye size={13} /> Look
                </Button>
              )}
              {canEdit && (
                <Button size="sm" onClick={() => restore(v)} disabled={busy}>
                  <RotateCcw size={13} /> Restore
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {looking !== null && versions?.[looking] && (
        <VersionPreview
          fileId={fileId}
          kind={kind}
          versions={versions}
          index={looking}
          busy={busy}
          onIndex={setLooking}
          onRestore={restore}
          onClose={() => setLooking(null)}
        />
      )}
    </Dialog>
  );
}
