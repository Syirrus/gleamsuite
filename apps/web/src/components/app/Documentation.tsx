"use client";
import * as React from "react";
import { ChevronRight, Folder, FolderOpen, Globe, Library } from "lucide-react";
import type { DocsChoice, FileMeta } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { docsNow, setDocs } from "@/lib/addons";
import { api, errorMessage } from "@/lib/api";
import { FindBox } from "./FindBox";
import { useApp } from "./context";
import { useKept } from "./kept";
import { OptionSwitch } from "@/components/editor/Options";
import { Switch } from "./PlusSheet";
import { Sheet } from "./Sheet";

const byName = (a: FileMeta, b: FileMeta) => a.name.localeCompare(b.name, undefined, { numeric: true });
const files = (n: number, more?: boolean) => (n ? `${n}${more ? " newest" : ""} ${n === 1 ? "file" : "files"} it can read` : "Nothing in it that can be read yet");

/** Picks a folder of Drive: one is opened with a tap, and the one that is open is what gets chosen. */
function PickFolder({ onPick, busy }: { onPick: (id: string) => void; busy: boolean }) {
  const [path, setPath] = React.useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = React.useState("");
  const [list, setList] = React.useState<{ of: string; files: FileMeta[] } | null>(null);
  const here = path.at(-1);
  const typed = q.trim();
  const at = typed ? `?q=${encodeURIComponent(typed)}&kind=folder` : `?parent=${here?.id ?? "root"}`;
  React.useEffect(() => {
    let live = true;
    const t = setTimeout(
      () =>
        api<{ files: FileMeta[] }>(`/files${at}`).then(
          (r) => live && setList({ of: at, files: r.files }),
          () => live && setList({ of: at, files: [] }),
        ),
      typed ? 220 : 0,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [at, typed]);
  const folders = list?.files.filter((f) => f.kind === "folder").sort(byName) ?? [];
  const now = list?.of === at;
  const inside = now ? list!.files.length - folders.length : 0;
  return (
    <>
      <h2>{here && !typed ? here.name : "A folder in Drive"}</h2>
      <FindBox value={q} onChange={setQ} placeholder="Search folders" label="Search folders" style={{ margin: "0 0 8px" }} />
      <div style={{ minHeight: "38dvh" }}>
        {here && !typed && (
          <button type="button" className="app-row text-accent" style={{ minHeight: 52 }} onClick={() => setPath(path.slice(0, -1))}>
            <ChevronRight size={19} strokeWidth={1.9} className="shrink-0 rotate-180" />
            <span>{path.at(-2)?.name ?? "My files"}</span>
          </button>
        )}
        {folders.map((f) => (
          <button
            key={f.id} type="button" className="app-row" style={{ minHeight: 56 }}
            onClick={() => {
              setPath([...(typed ? [] : path), { id: f.id, name: f.name }]);
              setQ("");
            }}
          >
            <Folder size={21} strokeWidth={1.75} className="shrink-0 text-accent" />
            <span>
              <b>{f.name}</b>
            </span>
            <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
          </button>
        ))}
        {now && !folders.length && (!here || typed) && <p className="app-hint px-2 py-6 text-center">{typed ? "No folder has that in its name." : "There are no folders yet. Make one in Drive and put your notes in it."}</p>}
        {now && here && !typed && <p className="app-hint px-2 py-4">{inside ? `${inside} ${inside === 1 ? "file" : "files"} directly in this folder. Folders inside it count too.` : folders.length ? "Folders inside it count too." : "This folder is empty."}</p>}
      </div>
      <button type="button" className="app-btn mt-3" data-go data-wide disabled={!here || !!typed || busy} onClick={() => onPick(here!.id)}>
        <span className="min-w-0 truncate">{here && !typed ? `Use “${here.name}”` : "Open a folder to use it"}</span>
      </button>
    </>
  );
}

function FolderSheet({ docs, onSet, onClose }: { docs: DocsChoice; onSet: (o: { folder: string | null }) => Promise<boolean>; onClose: () => void }) {
  const app = useApp();
  const [picking, setPicking] = React.useState(!docs.folder);
  const [busy, setBusy] = React.useState(false);
  const { folder } = docs;
  const set = async (id: string | null, close: () => void) => {
    setBusy(true);
    if (await onSet({ folder: id })) close();
    setBusy(false);
  };
  return (
    <Sheet label="Documentation" onClose={onClose}>
      {(close) =>
        picking || !folder ? (
          <>
            <PickFolder busy={busy} onPick={(id) => void set(id, close)} />
            {docs.outside && <p className="app-hint px-2 pt-3">Passages that fit your question go to your AI service, which is outside your network.</p>}
          </>
        ) : (
          <>
            <h2 className="break-words">{folder.name}</h2>
            <p className="app-hint px-2 pb-3">
              {folder.paused
                ? "You chose this folder for an AI on your own network. The one in use now is outside it, so nothing in here is read until you allow that."
                : `${files(folder.files, folder.more)}. For each question the parts that fit go to the AI${docs.outside ? ", which is outside your network" : ""}. Passwords and keys in them are taken out, as far as they can be told apart.`}
            </p>
            {folder.paused && (
              <button type="button" className="app-btn mb-2.5" data-go data-wide disabled={busy} onClick={() => void set(folder.id, close)}>
                Let this AI read it too
              </button>
            )}
            <button type="button" className="app-row" onClick={() => app.openFull({ id: folder.id, name: folder.name, kind: "folder" })}>
              <FolderOpen size={21} strokeWidth={1.75} className="shrink-0" />
              <span>Open in Drive</span>
            </button>
            <button type="button" className="app-row" onClick={() => setPicking(true)}>
              <Folder size={21} strokeWidth={1.75} className="shrink-0" />
              <span>Choose another folder</span>
            </button>
            <button type="button" className="app-btn mt-3" data-bad data-wide disabled={busy} onClick={() => void set(null, close)}>
              Stop using it
            </button>
          </>
        )
      }
    </Sheet>
  );
}

/** Says what was chosen to every place that shows it: a chat can be open over the start page. */
const DOCS_CHOSEN = "gs:docs-chosen";
const tell = (docs: DocsChoice) => window.dispatchEvent(new CustomEvent(DOCS_CHOSEN, { detail: docs }));

/** What was chosen, and a way to change it that shows at once. */
function useDocs() {
  const toast = useToast();
  const { data, reload } = useKept("servers:docs", docsNow);
  const [chosen, setChosen] = React.useState<DocsChoice | null>(null);
  React.useEffect(() => {
    const hear = (e: Event) => setChosen((e as CustomEvent<DocsChoice>).detail);
    window.addEventListener(DOCS_CHOSEN, hear);
    return () => window.removeEventListener(DOCS_CHOSEN, hear);
  }, []);
  const docs = chosen ?? data;
  const set = async (o: { folder?: string | null; topics?: boolean }) => {
    const before = docs;
    if (docs && o.topics !== undefined) setChosen({ ...docs, topics: o.topics });
    try {
      tell(await setDocs(o));
      reload();
      return true;
    } catch (err) {
      setChosen(before);
      toast(errorMessage(err), "error");
      return false;
    }
  };
  return { docs, set };
}

/** Among the options of a chat about servers: whether pages kept in Re:Search count. */
export function SavedResearch() {
  const { docs, set } = useDocs();
  return docs && docs.kept > 0 ? <OptionSwitch on={docs.topics} set={(topics) => void set({ topics })} icon={<Library size={22} strokeWidth={1.75} />} label="Saved research" about={docs.topics ? "Looks for fitting pages in your topics" : "Only topics you attach"} /> : null;
}

/** What Sys:Admin goes by, in the order in which it counts. */
export function Documentation({ web }: { web: { on: boolean; set: (on: boolean) => void } | null }) {
  const { docs, set } = useDocs();
  const [open, setOpen] = React.useState(false);
  if (!docs) return null;
  const { folder } = docs;
  return (
    <>
      <h2 className="app-sec" id="goes-by">
        What it goes by
      </h2>
      <div className="app-group" role="group" aria-labelledby="goes-by">
        <button type="button" className="app-row" onClick={() => setOpen(true)}>
          <i className="app-kind">
            <Folder size={21} strokeWidth={1.75} />
          </i>
          <span>
            <b>{folder ? folder.name : "Your documentation"}</b>
            <small style={{ whiteSpace: "normal" }}>
              {folder ? (folder.paused ? "Paused: your AI is outside your network now" : files(folder.files, folder.more)) : docs.gone ? "The folder is gone. Choose another." : "Choose a folder in Drive with your notes and manuals"}
            </small>
          </span>
          <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
        </button>
        {docs.kept > 0 && (
          <Switch
            on={docs.topics} onChange={(topics) => void set({ topics })} label="Saved research" about={docs.topics ? `Looks for fitting pages in your topics (${docs.kept})` : "Only topics you attach to a question"}
            icon={
              <i className="app-kind">
                <Library size={21} strokeWidth={1.75} />
              </i>
            }
          />
        )}
        {web && (
          <Switch
            on={web.on} onChange={web.set} label="The web" about="Official documentation first. Forums only as a hint."
            icon={
              <i className="app-kind">
                <Globe size={21} strokeWidth={1.75} />
              </i>
            }
          />
        )}
      </div>
      {docs.outside && ((folder && !folder.paused) || (docs.kept > 0 && docs.topics)) && <p className="app-hint -mt-1 px-[22px] pb-3">Passages that fit your question go to your AI service, which is outside your network.</p>}
      {open && <FolderSheet docs={docs} onSet={set} onClose={() => setOpen(false)} />}
    </>
  );
}
