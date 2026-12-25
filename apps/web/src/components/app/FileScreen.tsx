"use client";
import * as React from "react";
import { File as FileIcon, Share } from "lucide-react";
import { formatBytes, type FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { Composer } from "./Composer";
import { useApp } from "./context";
import { Failed, ScreenBar } from "./parts";

const SHOWN = /^image\/(png|jpeg|gif|webp|avif)$/;
const drafts = new Map<string, string>();

/**
 * A picture, a PDF or another upload. Pictures are shown; the rest goes to the phone's own share sheet, from where it
 * can be looked at, saved or sent on.
 */
export function FileScreen({ id }: { id: string }) {
  const app = useApp();
  const toast = useToast();
  const [file, setFile] = React.useState<FileMeta | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const got = React.useRef<File | null>(null);
  const load = React.useCallback(() => {
    api<{ file: FileMeta }>(`/files/${id}`).then((r) => (setFile(r.file), setFailed(false)), () => setFailed(true));
  }, [id]);
  React.useEffect(load, [load]);
  const picture = !!file?.mime && SHOWN.test(file.mime);
  const share = async () => {
    if (!file) return;
    setBusy(true);
    try {
      if (!got.current) {
        const res = await fetch(`/api/files/${id}/download`, { credentials: "same-origin" });
        if (!res.ok) throw new Error("The file could not be fetched");
        got.current = new File([await res.blob()], file.name, { type: file.mime ?? "application/octet-stream" });
      }
      const data = { files: [got.current] };
      if (navigator.canShare?.(data)) await navigator.share(data);
      else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(got.current);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      }
    } catch (err) {
      // Closed again by the person; or it took so long to fetch that the phone wants another tap.
      if (err instanceof DOMException && err.name === "NotAllowedError") toast("The file is here now. Tap once more.");
      else if (!(err instanceof DOMException && err.name === "AbortError")) toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ScreenBar title={file?.name}>
        <button type="button" className="app-ic" aria-label="Open or share" disabled={!file || busy} onClick={() => void share()}>
          <Share size={22} strokeWidth={1.75} />
        </button>
      </ScreenBar>
      <div className="app-scroll">
        {failed ? (
          <Failed what="The file" again={load} />
        ) : picture ? (
          <div className="grid min-h-full place-items-center p-4">
            <img src={`/api/files/${id}/download?inline=1`} alt={file!.name} className="max-h-full max-w-full rounded-2xl" />
          </div>
        ) : (
          file && (
            <div className="app-empty">
              <FileIcon size={54} strokeWidth={1.2} className="text-accent" />
              <h2 className="max-w-full break-words">{file.name}</h2>
              <p>{formatBytes(file.size)}</p>
              <button type="button" className="app-btn" data-go disabled={busy} onClick={() => void share()}>
                {busy ? "Fetching it" : "Open or share"}
              </button>
            </div>
          )
        )}
      </div>
      {file && app.status?.configured && app.status.refsAllowed && (
        <footer className="app-dock">
          <Composer placeholder="Ask about this file" draft={{ get: () => drafts.get(id) ?? "", set: (t) => void drafts.set(id, t) }} onSend={(text) => app.begin(text, { refs: [{ id, name: file.name, mime: file.mime, kind: file.kind }] })} />
        </footer>
      )}
    </>
  );
}
