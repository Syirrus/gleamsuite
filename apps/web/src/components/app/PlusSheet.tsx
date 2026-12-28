"use client";
import * as React from "react";
import { Camera, Check, ChevronRight, Folder, FolderPlus, Image as ImageIcon, Library, Paperclip } from "lucide-react";
import type { FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { KIND_LABEL, KindIcon } from "@/components/drive/KindIcon";
import { api } from "@/lib/api";
import { namedFirst, useTopics } from "@/lib/mention";
import { FindBox } from "./FindBox";
import { PHONE_FOLDER, useAttach, type Attach } from "./attach";
import type { Chat } from "./chat";
import { useApp } from "./context";
import { Sheet } from "./Sheet";
import { newFolder, uploadTo } from "./uploads";

/** Named one by one, an iPhone hands photos over in one of these and not in its own format. */
const PICTURES = "image/jpeg,image/png,image/webp,image/gif";

export function Switch({ on, onChange, icon, label, about, disabled }: { on: boolean; onChange: (on: boolean) => void; icon?: React.ReactNode; label: string; about?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} className="app-row" onClick={() => onChange(!on)}>
      {icon}
      <span>
        {label}
        {about && <small style={{ whiteSpace: "normal" }}>{about}</small>}
      </span>
      <i className="app-switch" />
    </button>
  );
}

const byName = (a: FileMeta, b: FileMeta) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** A file or folder in Drive to go along with the message. */
function FromDrive({ attach, close }: { attach: Attach; close: () => void }) {
  const [q, setQ] = React.useState("");
  const [files, setFiles] = React.useState<FileMeta[] | null>(null);
  React.useEffect(() => {
    let live = true;
    const get = (path: string) => api<{ files: FileMeta[] }>(path).then((r) => r.files);
    const typed = q.trim();
    const t = setTimeout(
      () =>
        (typed
          ? get(`/files?q=${encodeURIComponent(typed)}`).then((all) => namedFirst(all, typed).slice(0, 40))
          : Promise.all([get("/files?parent=root"), get("/files?view=recent")]).then(([top, recent]) => [...recent.slice(0, 12), ...top.filter((f) => f.kind === "folder").sort(byName)])
        ).then(
          (all) => live && setFiles(all),
          () => live && setFiles([]),
        ),
      q ? 220 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return (
    <>
      <h2>Add from Drive</h2>
      <FindBox value={q} onChange={setQ} placeholder="Search files and folders" label="Search files and folders" style={{ margin: "0 0 8px" }} />
      <div style={{ minHeight: "42dvh" }}>
        {files?.map((f) => {
          const on = attach.list.some((a) => a.id === f.id);
          return (
            <button key={f.id} type="button" className="app-row" aria-pressed={on} onClick={() => (on ? attach.remove(f.id) : attach.addDrive(f))}>
              <KindIcon file={f} size={22} />
              <span>
                <b>{f.name}</b>
                <small>{KIND_LABEL[f.kind]}</small>
              </span>
              {on && <Check size={20} className="shrink-0 text-accent" />}
            </button>
          );
        })}
        {files?.length === 0 && <p className="app-hint px-2 py-6 text-center">{q ? "No file or folder has that in its name or text." : "There are no files yet."}</p>}
      </div>
      <button type="button" className="app-btn mt-3" data-go data-wide onClick={close}>
        Done
      </button>
    </>
  );
}

/** Research to go along with the message. */
function FromResearch({ attach, close }: { attach: Attach; close: () => void }) {
  const [q, setQ] = React.useState("");
  const topics = useTopics(q.trim(), 60);
  return (
    <>
      <h2>Add research</h2>
      <FindBox value={q} onChange={setQ} placeholder="Search your topics" label="Search your topics" style={{ margin: "0 0 8px" }} />
      <div style={{ minHeight: "42dvh" }}>
        {topics?.map((t) => {
          const on = attach.list.some((a) => a.id === t.id);
          return (
            <button key={t.id} type="button" className="app-row" aria-pressed={on} onClick={() => (on ? attach.remove(t.id) : attach.addTopic(t))}>
              <Library size={21} strokeWidth={1.75} className="shrink-0" />
              <span>
                <b>{t.title}</b>
                {t.sources > 0 && <small>{t.sources === 1 ? "1 source" : `${t.sources} sources`}</small>}
              </span>
              {on && <Check size={20} className="shrink-0 text-accent" />}
            </button>
          );
        })}
        {topics?.length === 0 && <p className="app-hint px-2 py-6 text-center">{q ? "No topic has that in its name." : "There are no topics yet. Re:Search keeps what it read here."}</p>}
      </div>
      <button type="button" className="app-btn mt-3" data-go data-wide onClick={close}>
        Done
      </button>
    </>
  );
}

/** Takes a photo, or picks photos and files that are on this phone. */
function FromPhone({ onPick, children }: { onPick: (files: File[]) => void; children?: React.ReactNode }) {
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])];
    e.target.value = "";
    if (list.length) onPick(list);
  };
  return (
    <div className="app-tiles">
      <label>
        <Camera size={24} strokeWidth={1.75} /> Camera
        <input type="file" accept={PICTURES} capture="environment" className="sr-only" onChange={pick} />
      </label>
      <label>
        <ImageIcon size={24} strokeWidth={1.75} /> Photos
        <input type="file" accept={PICTURES} multiple className="sr-only" onChange={pick} />
      </label>
      <label>
        <Paperclip size={24} strokeWidth={1.75} /> Files
        <input type="file" multiple className="sr-only" onChange={pick} />
      </label>
      {children}
    </div>
  );
}

/** What goes along with a message. */
export function PlusSheet({ attach, onClose }: { attach: Attach; onClose: () => void }) {
  const [from, setFrom] = React.useState<"drive" | "research" | null>(null);
  return (
    <Sheet label="Add to your message" onClose={onClose}>
      {(close) =>
        from === "drive" ? (
          <FromDrive attach={attach} close={close} />
        ) : from === "research" ? (
          <FromResearch attach={attach} close={close} />
        ) : (
          <>
            <FromPhone onPick={(list) => (void attach.add(list), close())}>
              <button type="button" onClick={() => setFrom("drive")}>
                <Folder size={24} strokeWidth={1.75} /> Drive
              </button>
            </FromPhone>
            <button type="button" className="app-row" onClick={() => setFrom("research")}>
              <Library size={21} strokeWidth={1.75} className="shrink-0" />
              <span>
                Research
                <small>A topic from Re:Search</small>
              </span>
              <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
            </button>
            <p className="app-hint px-2 pb-3 pt-2">Photos and files from this phone go into “{PHONE_FOLDER}” in your Drive.</p>
          </>
        )
      }
    </Sheet>
  );
}

/** For a box that begins a chat: what goes along with the first question. `kept` holds it while another screen is open. */
export function useAlong(kept: Pick<Chat, "attached">) {
  const app = useApp();
  const toast = useToast();
  const attach = useAttach(kept, (text) => toast(text, "error"));
  const [adding, setAdding] = React.useState(false);
  return {
    box: { attach, adding, onPlus: app.status?.refsAllowed === false ? undefined : () => setAdding(true) },
    take: () => {
      const refs = attach.list;
      attach.clear();
      return refs;
    },
    sheet: adding && <PlusSheet attach={attach} onClose={() => setAdding(false)} />,
  };
}

/** What goes into the folder of Drive that is open. */
export function DriveSheet({ folder, name, onProblem, onClose }: { folder: string | null; name: string; onProblem: (err: unknown) => void; onClose: () => void }) {
  const [naming, setNaming] = React.useState(false);
  const [called, setCalled] = React.useState("");
  return (
    <Sheet label={`Add to ${name}`} onClose={onClose}>
      {(close) =>
        naming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (called.trim()) newFolder(folder, called.trim()).then(close, onProblem);
            }}
          >
            <h2>New folder</h2>
            <input className="app-field" value={called} maxLength={255} aria-label="Name" placeholder="Name" autoFocus onChange={(e) => setCalled(e.target.value)} enterKeyHint="done" />
            <button type="submit" className="app-btn mt-4" data-go data-wide disabled={!called.trim()}>
              Create
            </button>
          </form>
        ) : (
          <>
            <FromPhone onPick={(list) => (void uploadTo(folder, list), close())}>
              <button type="button" onClick={() => setNaming(true)}>
                <FolderPlus size={24} strokeWidth={1.75} /> New folder
              </button>
            </FromPhone>
            <p className="app-hint px-2 pb-3">Goes into {folder ? `“${name}”` : "My files"}.</p>
          </>
        )
      }
    </Sheet>
  );
}
