"use client";
import * as React from "react";
import { ChevronRight, ShieldCheck, ShieldOff, X } from "lucide-react";
import { shortWhen, type FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { KIND_LABEL, KindIcon } from "@/components/drive/KindIcon";
import { listingPath, type Listing } from "@/components/drive/query";
import { ApiError, api, errorMessage } from "@/lib/api";
import { useAttach } from "./attach";
import type { Chat } from "./chat";
import { Composer } from "./Composer";
import { useApp } from "./context";
import { letGo, names, useKept, warm } from "./kept";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { DriveSheet } from "./PlusSheet";
import { Sheet } from "./Sheet";
import { FileShield } from "@/components/editor/Shielded";
import { TakeOff, useHiddenIn } from "@/components/editor/TakeOff";
import { lookThrough, staysHere, useLooked } from "@/lib/review";
import { dropUpload, useUploads } from "./uploads";

const VIEWS = [
  { id: "mine", label: "My files" },
  { id: "recent", label: "Recent" },
  { id: "shared", label: "Shared" },
] as const;

const sorted = (files: FileMeta[]) => [...files].sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || (a.kind === "folder" ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)));
const drafts = new Map<string | null, string>();
/** What is to go along with a question, by the folder it is asked in. */
const along = new Map<string | null, Pick<Chat, "attached">>();
const alongWith = (folder: string | null) => along.get(folder) ?? along.set(folder, { attached: [] }).get(folder)!;

const listing = (folder: string | null, view: (typeof VIEWS)[number]["id"]) => api<Listing>(listingPath(folder ? { folderId: folder } : view === "mine" ? { folderId: "root" } : { view }), { prompt: true });
/** With the menu open, the next tap may well be Drive. */
export const warmDrive = () => warm("drive:mine", () => listing(null, "mine"));

/** The anonymizer of one file: what of it is hidden, and the way to take it off again. */
function ShieldSheet({ file, changed, onClose }: { file: FileMeta; changed: boolean; onClose: () => void }) {
  const [off, setOff] = React.useState(false);
  const { all } = useHiddenIn(file.id);
  return (
    <Sheet label={off ? "Remove the anonymizer" : "Anonymizer"} onClose={onClose}>
      {(close) =>
        off ? (
          <>
            <h2>Remove the anonymizer</h2>
            <TakeOff file={file} onClose={close}>
              {(go, busy) => (
                <>
                  <button type="button" className="app-btn" onClick={close}>
                    Cancel
                  </button>
                  <button type="button" className="app-btn" data-go disabled={busy} onClick={go}>
                    Remove
                  </button>
                </>
              )}
            </TakeOff>
          </>
        ) : (
          <>
            <h2 className="truncate">{file.name}</h2>
            <p className="app-hint px-2 pb-2">{changed ? "It was changed since you looked through it, so the AI cannot read it until you look at what is new." : `The AI can read it when you add it to a chat. ${all.length ? `${all.length} ${all.length === 1 ? "word in it stays" : "words in it stay"} here.` : "Nothing in it is hidden."}`}</p>
            <button type="button" className="app-row" onClick={() => (close(), void lookThrough([file]))}>
              <ShieldCheck size={22} strokeWidth={1.75} />
              <span>{changed ? "Look at what is new" : "Change what is hidden"}</span>
              <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
            </button>
            <button type="button" className="app-row" onClick={() => setOff(true)}>
              <ShieldOff size={22} strokeWidth={1.75} />
              <span>Remove the anonymizer</span>
              <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
            </button>
          </>
        )
      }
    </Sheet>
  );
}

/** One folder of Drive. What is asked here starts a chat that knows which folder it was. */
export function DriveScreen({ folder }: { folder: string | null }) {
  const app = useApp();
  const toast = useToast();
  const [adding, setAdding] = React.useState(false);
  const [shielded, setShielded] = React.useState<FileMeta | null>(null);
  const attach = useAttach(alongWith(folder), (text) => toast(text, "error"));
  /** An AI service that sees nothing of Drive but what is added to the question. */
  const outside = !!app.status?.configured && !app.status.local;
  const coming = useUploads(folder);
  const [view, setView] = React.useState<(typeof VIEWS)[number]["id"]>("mine");
  const key = `drive:${folder ?? view}`;
  const { data: list, error, reload: load } = useKept(key, () => listing(folder, view));
  const failed = !error ? null : error instanceof ApiError && (error.status === 404 || error.status === 403) ? "gone" : "away";
  if (failed === "gone") letGo(key);
  React.useEffect(() => {
    const again = () => void (document.hidden || load());
    window.addEventListener("gs:drive-changed", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("gs:drive-changed", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);
  const files = list && (view === "recent" && !folder ? list.files : sorted(list.files));
  const title = folder ? (list?.folder?.name ?? names.get(folder) ?? "\u00a0") : "Drive";
  const looked = useLooked(React.useMemo(() => (files ?? []).filter((f) => f.kind !== "folder").map((f) => f.id), [files]));
  // Into a folder that somebody shared to look at only, nothing can be put.
  const mayAdd = !failed && (!folder || (!!list && list.folder?.role !== "viewer" && list.folder?.role !== "commenter"));
  return (
    <>
      <ScreenBar big={title} />
      <div className="app-scroll">
        <h1 className="app-big break-words">{title}</h1>
        {!folder && (
          <div className="app-seg app-column mb-3" style={{ width: "auto" }} role="radiogroup" aria-label="Which files">
            {VIEWS.map((v) => (
              <button key={v.id} type="button" role="radio" aria-checked={view === v.id} onClick={() => setView(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
        )}
        {coming.length > 0 && (folder || view !== "shared") && (
          <ul className="app-list app-column" aria-label="On their way into this folder">
            {coming.map((u) => (
              <li key={u.id} className="app-row app-coming">
                <i className="app-kind">
                  <KindIcon file={{ kind: "blob", mime: u.mime }} size={21} />
                </i>
                <span>
                  <b>{u.name}</b>
                  <small role="status" className={u.problem ? "text-danger" : undefined} style={{ whiteSpace: "normal" }}>
                    {u.problem ?? (u.progress < 1 ? `${Math.round(u.progress * 100)}%` : "Almost there")}
                  </small>
                </span>
                <button type="button" className="app-ic" aria-label={u.problem ? `Clear ${u.name}` : `Stop adding ${u.name}`} onClick={() => dropUpload(u.id)}>
                  <X size={20} strokeWidth={1.75} />
                </button>
                {!u.problem && <i className="app-coming-bar" style={{ transform: `scaleX(${u.progress})` }} />}
              </li>
            ))}
          </ul>
        )}
        {failed === "gone" ? (
          <p className="app-hint px-[22px]">This folder is gone, or no longer shared with you.</p>
        ) : failed && !list ? (
          <Failed what="Your files" again={load} />
        ) : !files ? (
          <ListGhost />
        ) : files.length || coming.length ? (
          <ul className="app-list app-column">
            {files.map((f) => (
              <li key={f.id} className="app-pair">
                <button type="button" className="app-row" onClick={() => app.openFile(f)}>
                  <i className="app-kind">
                    <KindIcon file={f} size={21} />
                  </i>
                  <span>
                    <b>{f.name}</b>
                    <small>
                      {KIND_LABEL[f.kind]} · {shortWhen(f.updatedAt)}
                      {view === "shared" && !folder && f.ownerName ? ` · ${f.ownerName}` : ""}
                    </small>
                  </span>
                  {(!looked || f.kind === "folder") && <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />}
                </button>
                {looked && f.kind !== "folder" && (
                  <button type="button" className="app-ic" aria-label={`Anonymizer of ${f.name}`} disabled={staysHere(f)} onClick={() => (looked[f.id] ? setShielded(f) : void lookThrough([f]))}>
                    <FileShield id={f.id} looked={looked} picture={staysHere(f)} size={20} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="app-hint px-[22px]">{folder ? "This folder is empty." : view === "shared" ? "Nothing is shared with you yet." : "There are no files yet. Ask for one, and it will be here."}</p>
        )}
      </div>
      <footer className="app-dock">
        <Composer
          placeholder={outside ? "Ask, @ adds a file" : folder ? "Ask about this folder" : "Ask about your files"}
          draft={{ get: () => drafts.get(folder) ?? "", set: (t) => void drafts.set(folder, t) }}
          disabled={!app.status?.configured || failed === "gone"}
          attach={attach}
          onSend={(text) => {
            app.begin(text, { folderId: folder, refs: attach.list });
            attach.clear();
          }}
          onPlus={mayAdd ? () => setAdding(true) : undefined}
        />
      </footer>
      {shielded && looked && <ShieldSheet file={shielded} changed={looked[shielded.id] === "changed"} onClose={() => setShielded(null)} />}
      {adding && <DriveSheet folder={folder} name={title} onProblem={(err) => toast(errorMessage(err), "error")} onClose={() => (setAdding(false), !folder && view === "shared" && setView("mine"))} />}
    </>
  );
}
