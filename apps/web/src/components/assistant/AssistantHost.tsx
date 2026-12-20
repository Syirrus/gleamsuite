"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Sparkles, Square, X } from "lucide-react";
import { fileHref, type FileKind } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { usePanelPresence } from "@/components/editor/usePanelPresence";
import { AIPanel, type PanelStatus } from "@/components/editor/AIPanel";
import { createDriveAgent, runDriveOps, type DriveOp, type TreeItem } from "@/components/drive/agent";
import { api, errorMessage } from "@/lib/api";
import { startHandoffs } from "@/lib/handoff";

/** Sent on the window after the assistant, or a drop on the Trash, changed files, so an open Drive list reloads. */
export const DRIVE_CHANGED = "gs:drive-changed";

interface Tree {
  name: string;
  truncated: boolean;
  items: TreeItem[];
}

interface Host {
  /** Shows the assistant for a folder (null is the top of My Drive). */
  open: (folderId: string | null) => void;
  /** Whether what the assistant last changed can be taken back. */
  canUndo: boolean;
  undo: () => Promise<void>;
}

const HostContext = React.createContext<Host>({ open: () => {}, canUndo: false, undo: async () => {} });
export const useAssistant = () => React.useContext(HostContext);

const IDLE: PanelStatus = { running: false, phase: "", clock: "0:00", staged: 0, question: false, ended: null };

/** Opening an upload needs its name; everything else opens by its kind. */
function hrefOf(item: TreeItem): string {
  const ext = item.name.toLowerCase().split(".").pop() ?? "";
  if (item.kind === "blob" && (ext === "md" || ext === "markdown")) return `/md/${item.id}`;
  if (item.kind === "blob" && (ext === "html" || ext === "htm")) return `/page/${item.id}`;
  if (item.kind === "blob") return `/api/files/${item.id}/download?inline=1`;
  return fileHref({ id: item.id, kind: item.kind as FileKind });
}

/**
 * Keeps the Drive assistant alive at the root of the app, so it goes on working while the user opens a file or moves
 * to another screen. Out of sight it is a small pill in the corner: working, waiting with changes to review, or done.
 */
export function AssistantHost({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  /** One conversation: the folder it is about and the listing the assistant works from. `run` changes when a new conversation starts. */
  const [session, setSession] = React.useState<{ run: number; folderId: string | null; tree: Tree } | null>(null);
  const [visible, setVisible] = React.useState(false);
  const shown = usePanelPresence(visible);
  const [status, setStatus] = React.useState<PanelStatus>(IDLE);
  /** The pill for a finished run is put away once the user has seen the result. */
  const [seen, setSeen] = React.useState(true);
  const [undoSteps, setUndoSteps] = React.useState<DriveOp[] | null>(null);
  const controls = React.useRef<{ stop: () => void } | null>(null);
  const busy = status.running || status.staged > 0;
  const busyRef = React.useRef(busy);
  busyRef.current = busy;
  const sessionRef = React.useRef(session);
  sessionRef.current = session;

  const load = React.useCallback((folderId: string | null) => api<Tree>(`/drive/tree${folderId ? `?folder=${encodeURIComponent(folderId)}` : ""}`), []);

  const open = React.useCallback(
    (folderId: string | null) => {
      const now = sessionRef.current;
      setVisible(true);
      setSeen(true);
      // While it works or waits with changes, the listing it started from must stay as it is.
      if (now && busyRef.current) {
        if (now.folderId !== folderId) toast(`The assistant is still busy in "${now.tree.name}". Finish there first.`);
        return;
      }
      load(folderId)
        .then((tree) => setSession((s) => ({ run: s && s.folderId === folderId ? s.run : (s?.run ?? 0) + 1, folderId, tree })))
        .catch((err) => {
          if (!sessionRef.current) setVisible(false);
          toast(errorMessage(err), "error");
        });
    },
    [load, toast],
  );

  const agent = React.useMemo(() => {
    if (!session) return null;
    return createDriveAgent({
      rootId: session.folderId,
      rootName: session.tree.name,
      items: session.tree.items,
      truncated: session.tree.truncated,
      onApplied: async (steps) => {
        setUndoSteps(steps);
        window.dispatchEvent(new Event(DRIVE_CHANGED));
        // The next request starts from the folder as it is now.
        const tree = await load(session.folderId).catch(() => null);
        if (tree) setSession((s) => (s && s.run === session.run ? { ...s, tree } : s));
      },
      onHandoff: (list) => {
        const href = startHandoffs(list);
        if (!href) return;
        // Out of the way: the file's own assistant takes over there.
        setVisible(false);
        router.push(href);
      },
      onOpen: (item) => {
        const href = hrefOf(item);
        if (href.startsWith("/api/")) window.open(href, "_blank", "noopener");
        else router.push(href);
        // Out of the way of what was just opened; the pill shows it is still there.
        setVisible(false);
      },
      readText: async (ids) =>
        ids.length ? (await api<{ files: { id: string; readable: boolean; text: string; truncated: boolean }[] }>("/ai/read", { body: { ids } })).files : [],
      search: async (text) => (await api<{ files: { id: string }[] }>(`/files?q=${encodeURIComponent(text)}`)).files.map((f) => f.id),
    });
  }, [session, load, router]);

  const undo = React.useCallback(async () => {
    if (!undoSteps) return;
    try {
      await runDriveOps(undoSteps);
      setUndoSteps(null);
      toast("The assistant's changes were undone");
    } catch (err) {
      toast(`Could not undo everything: ${errorMessage(err)}`, "error");
    }
    window.dispatchEvent(new Event(DRIVE_CHANGED));
    const now = sessionRef.current;
    if (now && !busyRef.current) {
      const tree = await load(now.folderId).catch(() => null);
      if (tree) setSession((s) => (s && s.run === now.run ? { ...s, tree } : s));
    }
  }, [undoSteps, load, toast]);

  const onStatus = React.useCallback((next: PanelStatus) => {
    setStatus((old) => {
      // A run that has just ended is news until the user looks at it.
      if (old.running && !next.running) setSeen(false);
      return next;
    });
  }, []);

  const host = React.useMemo<Host>(() => ({ open, canUndo: !!undoSteps, undo }), [open, undoSteps, undo]);

  const pill = !session || visible
    ? null
    : status.running
      ? { tone: "work", text: "Assistant working", detail: status.clock }
      : status.question
        ? { tone: "ask", text: "The assistant has a question", detail: "" }
        : status.staged > 0
          ? { tone: "ask", text: `${status.staged} ${status.staged === 1 ? "change" : "changes"} ready`, detail: "Review" }
          : !seen && status.ended
            ? { tone: "done", text: status.ended === "failed" ? "The request failed" : status.ended === "stopped" ? "Stopped" : "The assistant is done", detail: "Show" }
            : null;

  // A finished run with nothing left to decide says so briefly, then gets out of the way.
  const fading = !!session && !visible && !seen && !status.running && !status.question && status.staged === 0 && status.ended !== "failed";
  React.useEffect(() => {
    if (!fading) return;
    const timer = setTimeout(() => setSeen(true), 6000);
    return () => clearTimeout(timer);
  }, [fading]);

  // Lets other corner panels (uploads) sit above the pill instead of under it.
  React.useEffect(() => {
    document.documentElement.toggleAttribute("data-assistant-pill", !!pill);
  }, [pill]);

  return (
    <HostContext.Provider value={host}>
      {children}
      {session && agent && (
        <div className={cn("gs-float no-print fixed inset-y-0 right-0 z-30 flex", !shown.present && "hidden")} data-state={shown.state}>
          <AIPanel
            key={session.run}
            collab={{ fileId: "", readOnly: false }}
            config={{ module: "drive", agent, getInput: () => agent.getInput() }}
            onClose={() => {
              setVisible(false);
              setSeen(true);
            }}
            onStatus={onStatus}
            controls={controls}
          />
        </div>
      )}
      {pill && (
        <div
          role="status"
          className={cn(
            "gs-rise no-print fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-1 rounded-full border bg-surface py-1 pl-1 pr-1 text-sm shadow-lg max-md:bottom-20",
            pill.tone === "ask" ? "border-accent" : "border-border",
          )}
        >
          <button
            type="button"
            title="Show the assistant"
            onClick={() => {
              setVisible(true);
              setSeen(true);
            }}
            className="flex min-w-0 items-center gap-2 rounded-full py-1 pl-2.5 pr-2 hover:bg-surface-2"
          >
            {pill.tone === "work" ? <span className="gs-pulse size-2 shrink-0 rounded-full bg-accent" /> : <Sparkles size={14} className="shrink-0 text-accent" />}
            <span className="truncate font-medium">{pill.text}</span>
            {pill.detail && <span className={cn("shrink-0 tabular-nums", pill.tone === "work" ? "text-muted" : "text-accent")}>{pill.detail}</span>}
          </button>
          {pill.tone === "work" ? (
            <button type="button" aria-label="Stop the assistant" title="Stop" onClick={() => controls.current?.stop()} className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text">
              <Square size={12} />
            </button>
          ) : pill.tone === "done" ? (
            <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => setSeen(true)} className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text">
              <X size={13} />
            </button>
          ) : null}
        </div>
      )}
    </HostContext.Provider>
  );
}
