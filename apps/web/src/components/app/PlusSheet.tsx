"use client";
import * as React from "react";
import { BookOpen, Camera, Check, Folder, Globe, Image as ImageIcon, Paperclip, Search } from "lucide-react";
import type { FileMeta } from "@gleamsuite/core";
import { KIND_LABEL, KindIcon } from "@/components/drive/KindIcon";
import { api } from "@/lib/api";
import { PHONE_FOLDER, type Attach } from "./attach";
import { Sheet } from "./Sheet";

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

/** A file in Drive to go along with the message. */
function FromDrive({ attach, close }: { attach: Attach; close: () => void }) {
  const [q, setQ] = React.useState("");
  const [files, setFiles] = React.useState<FileMeta[] | null>(null);
  React.useEffect(() => {
    let live = true;
    const t = setTimeout(
      () =>
        api<{ files: FileMeta[] }>(q.trim() ? `/files?q=${encodeURIComponent(q.trim())}` : "/files?view=recent").then(
          (r) => live && setFiles(r.files.filter((f) => f.kind !== "folder").slice(0, 40)),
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
      <label className="app-find" style={{ margin: "0 0 8px" }}>
        <Search size={20} strokeWidth={1.75} className="shrink-0" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your files" aria-label="Search your files" enterKeyHint="search" />
      </label>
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
        {files?.length === 0 && <p className="app-hint px-2 py-6 text-center">{q ? "No file has that in its name or text." : "There are no files yet."}</p>}
      </div>
      <button type="button" className="app-btn mt-3" data-go data-wide onClick={close}>
        Done
      </button>
    </>
  );
}

export function PlusSheet({ attach, files, web, research, onClose }: {
  attach: Attach;
  /** Whether files may go along here at all. */
  files: boolean;
  web: { on: boolean; set: (on: boolean) => void } | null;
  research: { on: boolean; set: (on: boolean) => void } | null;
  onClose: () => void;
}) {
  const [drive, setDrive] = React.useState(false);
  return (
    <Sheet label="Add to your message" onClose={onClose}>
      {(close) => {
        if (drive) return <FromDrive attach={attach} close={close} />;
        const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
          const list = [...(e.target.files ?? [])];
          e.target.value = "";
          if (!list.length) return;
          void attach.add(list);
          close();
        };
        return (
          <>
            {files && (
              <>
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
                  <button type="button" onClick={() => setDrive(true)}>
                    <Folder size={24} strokeWidth={1.75} /> Drive
                  </button>
                </div>
                <p className="app-hint px-2 pb-3">Photos and files from this phone go into “{PHONE_FOLDER}” in your Drive.</p>
              </>
            )}
            {web && <Switch on={web.on} onChange={web.set} icon={<Globe size={23} strokeWidth={1.75} className="shrink-0" />} label="Search the web" about="Looks things up and shows its sources" />}
            {research && <Switch on={research.on} onChange={research.set} icon={<BookOpen size={23} strokeWidth={1.75} className="shrink-0" />} label="Research" about="Reads more pages, takes longer, and keeps the chat as a topic" />}
            {!files && !web && !research && <p className="app-hint px-2 pb-6">There is nothing to add here: files as reference and web search are switched off in this workspace.</p>}
          </>
        );
      }}
    </Sheet>
  );
}
