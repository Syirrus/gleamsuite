"use client";
import * as React from "react";
import { Ellipsis, Maximize2, Undo2, Users } from "lucide-react";
import type * as Y from "yjs";
import type { FilePlace } from "@gleamsuite/core/agent";
import { useToast } from "@gleamsuite/ui";
import { FileGhost } from "@/components/editor/FileCover";
import { LostEditsDialog } from "@/components/editor/UnsentEdits";
import { useCollab, usePeers, useSaveStatus, type Collab } from "@/lib/collab";
import { still } from "@/lib/motion";
import { AskAbout, AskFile } from "./AskFile";
import { useApp } from "./context";
import { useLiveUndo } from "./liveUndo";
import { Failed, ScreenBar } from "./parts";
import { Sheet } from "./Sheet";
import "./files.css";

/*
 * A document, a spreadsheet or a presentation on the phone: easy to read, with small changes by hand and everything
 * else through the box below. It is the live file, so what is changed shows for everyone at once, and the other way
 * round. "Open full editor" leads to the web version, with all its tools.
 */

export type LiveKind = "doc" | "sheet" | "slides";

export interface FileViewProps {
  collab: Collab;
  /** While something is edited by hand, the box to ask in makes room. */
  onEditing: (on: boolean) => void;
  /** What can be taken back here. */
  onUndo: (manager: Y.UndoManager | null) => void;
  /** Says where the person is in the file, for a request that means "this". */
  place: React.RefObject<(() => FilePlace) | null>;
}
type View = React.ComponentType<FileViewProps>;

const VIEWS: Record<LiveKind, () => Promise<{ default: View }>> = {
  doc: () => import("./DocFile"),
  sheet: () => import("./SheetFile"),
  slides: () => import("./SlidesFile"),
};
const GHOSTS: Record<LiveKind, string> = { doc: "docs", sheet: "sheets", slides: "slides" };
const views: Partial<Record<LiveKind, View>> = {};

/** How far a file was scrolled when it was left, for as long as the app is open. */
export const scrolled = new Map<string, number>();

/** The program for this kind of file. It is read in once the screen is on its way, and shown when that is at rest. */
function useView(kind: LiveKind, turn: number) {
  const [now, set] = React.useState<{ view: View | null; failed: boolean }>({ view: null, failed: false });
  React.useEffect(() => {
    let here = true;
    const show = (view: View | null) => void still().then(() => here && set({ view, failed: !view }));
    const known = views[kind];
    if (known) {
      show(known);
      return () => void (here = false);
    }
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        VIEWS[kind]().then(
          (m) => show((views[kind] = m.default)),
          () => show(null),
        );
      });
    });
    return () => {
      here = false;
      cancelAnimationFrame(raf);
    };
  }, [kind, turn]);
  return now;
}

/** True once `on` has been so for a while. */
function useLasting(on: boolean, ms: number): boolean {
  const [late, setLate] = React.useState(false);
  React.useEffect(() => {
    if (!on) return setLate(false);
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return late;
}

function Offline({ collab, connected }: { collab: Collab; connected: boolean }) {
  const { save, kept } = useSaveStatus(collab);
  const away = useLasting(!connected, 1_500);
  if (!away) return null;
  return (
    <p className="app-offline" role="status">
      {collab.readOnly || save === "saved" ? "No connection. This file catches up later." : kept ? "No connection. Your changes are kept here and sent when it is back." : "No connection. Keep the app open, so that your changes can be sent."}
    </p>
  );
}

function MoreSheet({ collab, kind, onClose }: { collab: Collab; kind: LiveKind; onClose: () => void }) {
  const app = useApp();
  const { save } = useSaveStatus(collab);
  const peers = usePeers(collab.awareness);
  const names = [...new Set(peers.filter((p) => p.id !== collab.user.id).map((p) => p.name))];
  return (
    <Sheet label={collab.file.name} onClose={onClose}>
      {(close) => (
        <>
          <h2>{collab.file.name}</h2>
          <p className="px-1.5 pb-3 app-hint">{collab.readOnly ? "You can look at this file, but not change it." : save === "saved" ? "All changes are saved." : "Your last changes are being saved."}</p>
          {names.length > 0 && (
            <p className="app-row">
              <Users size={22} strokeWidth={1.75} className="shrink-0" />
              <span>
                {names.length === 1 ? names[0] : `${names.length} people`} {names.length === 1 ? "is" : "are"} here too
                {names.length > 1 && <small>{names.join(", ")}</small>}
              </span>
            </p>
          )}
          <button
            type="button"
            className="app-row"
            onClick={() => {
              close();
              app.openFull({ id: collab.fileId, name: collab.file.name, kind });
            }}
          >
            <Maximize2 size={22} strokeWidth={1.75} className="shrink-0" />
            <span>
              Open full editor
              <small>All tools, comments and versions, as on a computer</small>
            </span>
          </button>
        </>
      )}
    </Sheet>
  );
}

export function LiveFile({ id, kind, name }: { id: string; kind: LiveKind; name: string }) {
  const [turn, again] = React.useReducer((n: number) => n + 1, 0);
  return <Opened key={turn} id={id} kind={kind} name={name} turn={turn} again={again} />;
}

function Opened({ id, kind, name, turn, again }: { id: string; kind: LiveKind; name: string; turn: number; again: () => void }) {
  const app = useApp();
  const toast = useToast();
  const { collab, synced, connected, error, recovered, lost } = useCollab(id);
  const { view: View, failed } = useView(kind, turn);
  const [editing, setEditing] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const [manager, setManager] = React.useState<Y.UndoManager | null>(null);
  const undo = useLiveUndo(manager);
  const place = React.useRef<(() => FilePlace) | null>(null);
  // What arrives while the screen still slides waits until it is there.
  const [there, setThere] = React.useState(false);
  React.useEffect(() => {
    let here = true;
    if (synced) void still().then(() => here && setThere(true));
    return () => {
      here = false;
    };
  }, [synced]);
  const slow = useLasting(!synced && !error, 8_000);

  React.useEffect(() => {
    if (recovered) toast("Changes from your last visit that had not been sent were added");
  }, [recovered, toast]);

  const denied = error?.status === 403 || error?.status === 404;
  const ready = collab && there && View;
  return (
    <>
      <ScreenBar title={collab?.file.name ?? name}>
        {!collab?.readOnly && (
          <button type="button" className="app-ic" aria-label="Undo" disabled={!undo.can} onPointerDown={(e) => e.preventDefault()} onClick={undo.undo}>
            <Undo2 size={22} strokeWidth={1.75} />
          </button>
        )}
        <button type="button" className="app-ic" aria-label="More" disabled={!collab} onClick={() => setMore(true)}>
          <Ellipsis size={24} strokeWidth={1.75} />
        </button>
      </ScreenBar>
      {denied ? (
        <div className="app-scroll">
          <div className="app-empty">
            <h2>You do not have access to this file</h2>
            <p>It may have been deleted, or its owner no longer shares it with you.</p>
          </div>
        </div>
      ) : (error && !collab) || failed ? (
        <div className="app-scroll">
          <Failed what="The file" again={again} />
        </div>
      ) : ready ? (
        <div className="app-file-view">
          <View collab={collab} onEditing={setEditing} onUndo={setManager} place={place} />
        </div>
      ) : (
        <div className="app-file-wait" role="status" aria-label={`Opening ${name}`}>
          <FileGhost kind={GHOSTS[kind]} />
        </div>
      )}
      {collab && there && <Offline collab={collab} connected={connected && app.online} />}
      {slow && (
        <p className="app-offline" role="status">
          {collab && app.online ? `The live connection to ${collab.live.place} does not get through.` : "This takes longer than usual. Check the connection."}
        </p>
      )}
      {ready && !collab.readOnly && app.status?.configured && (
        <div className="contents" data-aside={editing || undefined}>
          <AskFile collab={collab} place={place} undo={undo} />
        </div>
      )}
      {ready && collab.readOnly && <AskAbout file={collab.file} />}
      {more && collab && <MoreSheet collab={collab} kind={kind} onClose={() => setMore(false)} />}
      <LostEditsDialog lost={lost} denied={!!denied || !!collab?.readOnly} />
    </>
  );
}
