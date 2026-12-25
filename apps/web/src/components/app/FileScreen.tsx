"use client";
import * as React from "react";
import { File as FileIcon, Share } from "lucide-react";
import { formatBytes, type FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { ApiError, api, errorMessage } from "@/lib/api";
import { FileGhost } from "@/components/editor/FileCover";
import { AskAbout } from "./AskFile";
import { tapped, useKept } from "./kept";
import { LiveFile, type LiveKind } from "./LiveFile";
import { Failed, ScreenBar } from "./parts";
import "./files.css";

const PICTURE = /^image\/(png|jpeg|gif|webp|avif)$/;
const PLAYED = /^(video|audio)\//;
/** Longer texts are for the phone's own programs. */
const TEXT_MOST = 400_000;
const PdfPages = React.lazy(() => import("./PdfPages"));

/** What is made in GleamSuite itself, and opens as the live file. */
export const isLive = (kind: string): kind is LiveKind => kind === "doc" || kind === "sheet" || kind === "slides";

/** Any file that is opened in the app. */
export function FileScreen({ id }: { id: string }) {
  const known = tapped.get(id);
  if (known && isLive(known.kind)) return <LiveFile id={id} kind={known.kind} name={known.name} />;
  return <Upload id={id} name={known?.name ?? ""} />;
}

/** The words of a plain text. */
function PlainText({ src, onFail }: { src: string; onFail: () => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const fail = React.useRef(onFail);
  React.useEffect(() => {
    fail.current = onFail;
  });
  React.useEffect(() => {
    const stop = new AbortController();
    fetch(src, { credentials: "same-origin", signal: stop.signal })
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error("The text could not be loaded"))))
      .then(setText)
      .catch(() => stop.signal.aborted || fail.current());
    return () => stop.abort();
  }, [src]);
  return text === null ? <FileGhost kind="docs" /> : <div className="app-plain">{text}</div>;
}

/**
 * A picture, a PDF or another upload. What the browser can show is shown here; everything can go to the phone's own
 * share sheet, from where it is opened in another app, saved or sent on.
 */
function Upload({ id, name }: { id: string; name: string }) {
  const toast = useToast();
  const { data, error: failed, reload: load } = useKept(`file:${id}`, () => api<{ file: FileMeta }>(`/files/${id}`, { prompt: true }));
  const file = data?.file ?? null;
  const [busy, setBusy] = React.useState(false);
  /** It is not what its name says, or damaged. */
  const [unseen, setUnseen] = React.useState(false);
  const noLook = React.useCallback(() => setUnseen(true), []);
  const got = React.useRef<File | null>(null);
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
  // It came by a link or a notification, and only now it is known what it is.
  if (file && isLive(file.kind)) return <LiveFile id={id} kind={file.kind} name={file.name} />;
  const denied = failed instanceof ApiError && (failed.status === 403 || failed.status === 404);
  const mime = file?.mime ?? "";
  const src = `/api/files/${id}/download?inline=1`;
  const look = !file || unseen ? null : PICTURE.test(mime) ? (
    <div className="grid min-h-full place-items-center p-4">
      <img src={src} alt={file.name} onError={noLook} className="max-h-full max-w-full rounded-2xl" />
    </div>
  ) : mime === "application/pdf" ? (
    <React.Suspense fallback={null}>
      <PdfPages src={src} onFail={noLook} />
    </React.Suspense>
  ) : PLAYED.test(mime) ? (
    <div className="grid min-h-full place-items-center p-4">
      {mime.startsWith("video/") ? <video src={src} controls playsInline preload="metadata" onError={noLook} className="max-h-full w-full rounded-2xl" /> : <audio src={src} controls preload="metadata" onError={noLook} className="w-full" />}
    </div>
  ) : mime === "text/plain" && file.size <= TEXT_MOST ? (
    <PlainText src={src} onFail={noLook} />
  ) : null;
  return (
    <>
      <ScreenBar title={file?.name ?? name}>
        <button type="button" className="app-ic" aria-label="Open or share" disabled={!file || busy} onClick={() => void share()}>
          <Share size={22} strokeWidth={1.75} />
        </button>
      </ScreenBar>
      <div className="app-scroll">
        {denied ? (
          <div className="app-empty">
            <h2>You do not have access to this file</h2>
            <p>It may have been deleted, or its owner no longer shares it with you.</p>
          </div>
        ) : failed && !file ? (
          <Failed what="The file" again={load} />
        ) : (
          look ??
          (file && (
            <div className="app-empty">
              <FileIcon size={54} strokeWidth={1.2} className="text-accent" />
              <h2 className="max-w-full break-words">{file.name}</h2>
              <p>{formatBytes(file.size)}</p>
              <button type="button" className="app-btn" data-go disabled={busy} onClick={() => void share()}>
                {busy ? "Fetching it" : "Open or share"}
              </button>
            </div>
          ))
        )}
      </div>
      {file && !denied && <AskAbout file={file} />}
    </>
  );
}
