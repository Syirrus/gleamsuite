"use client";
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, X } from "lucide-react";
import { fileHref, type FileKind, type FileRead } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { useJobs } from "@/components/jobs/JobsHost";
import { unfinished } from "@/lib/scans";
import { usePanelPresence } from "@/components/editor/usePanelPresence";
import { AIPanel, type PanelControls, type PanelStatus } from "@/components/editor/AIPanel";
import { IDLE_STATUS as IDLE } from "@/lib/jobs";
import { UndoTask } from "@/components/jobs/UndoTask";
import { createDriveAgent, type TreeItem } from "@/components/drive/agent";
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
  /** My Search's page area: the assistant draws itself there as a full page while it is on screen. */
  slot: (el: HTMLElement | null) => void;
}

const HostContext = React.createContext<Host>({ open: () => {}, slot: () => {} });
export const useAssistant = () => React.useContext(HostContext);


/** Pages of a file, where there is no sidebar to get back to My Search. */
const FILE_PAGE = /^\/(docs|sheets|slides|md|page)\//;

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
 * to another screen. Out of sight, its requests show in the task list like any other background task.
 */
export function AssistantHost({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const jobs = useJobs();
  /** One conversation: the folder it is about and the listing the assistant works from. `run` changes when a new conversation starts. */
  const [session, setSession] = React.useState<{ run: number; folderId: string | null; tree: Tree } | null>(null);
  const [visible, setVisible] = React.useState(false);
  const shown = usePanelPresence(visible);
  const [status, setStatus] = React.useState<PanelStatus>(IDLE);
  /** The file the last approved plan made, offered to open: a saved answer goes straight on to its document. */
  const [made, setMade] = React.useState<{ name: string; href: string } | null>(null);
  const controls = React.useRef<PanelControls | null>(null);
  /** My Search's page area, while that page is open, and where it is on screen. */
  const [slotEl, setSlotEl] = React.useState<HTMLElement | null>(null);
  const [rect, setRect] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const page = !!slotEl && !!rect;
  const pageRef = React.useRef(page);
  pageRef.current = page;
  /** The person went from My Search to a file, so the file offers the way back until they take it or close it. */
  const [cameFromSearch, setCameFromSearch] = React.useState(false);
  const wasPage = React.useRef(false);
  React.useEffect(() => {
    // Only a move from My Search straight to a file counts; going to Drive or elsewhere first drops the offer.
    if (page || !FILE_PAGE.test(pathname)) setCameFromSearch(false);
    else if (wasPage.current) setCameFromSearch(true);
    wasPage.current = page;
  }, [page, pathname]);
  React.useLayoutEffect(() => {
    if (!slotEl) return setRect(null);
    const update = () => {
      const r = slotEl.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(slotEl);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [slotEl]);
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

  // My Search opens on the conversation already going, or starts one at the top of My Drive.
  React.useEffect(() => {
    if (!slotEl || sessionRef.current) return;
    load(null)
      .then((tree) => setSession((s) => s ?? { run: 1, folderId: null, tree }))
      .catch((err) => toast(errorMessage(err), "error"));
  }, [slotEl, load, toast]);

  const agent = React.useMemo(() => {
    if (!session) return null;
    return createDriveAgent({
      rootId: session.folderId,
      rootName: session.tree.name,
      items: session.tree.items,
      truncated: session.tree.truncated,
      onApplied: async (steps) => {
        // Kept with the task that made the changes, so its line in the task list can take them back.
        if (runnerRef.current) runnerRef.current.made = { steps, file: null };
        window.dispatchEvent(new Event(DRIVE_CHANGED));
        // The next request starts from the folder as it is now.
        const tree = await load(session.folderId).catch(() => null);
        if (tree) setSession((s) => (s && s.run === session.run ? { ...s, tree } : s));
      },
      onHandoff: (list) => {
        // Each file's own assistant takes over in the background; the person stays where they are.
        if (jobs) return jobs.startHandoffs(list);
        const href = startHandoffs(list);
        if (!href) return;
        // Out of the way: the file's own assistant takes over there.
        setVisible(false);
        router.push(href);
      },
      onMade: (file) => {
        setMade({ name: file.name, href: fileHref({ id: file.id, kind: file.kind }) });
        if (runnerRef.current) runnerRef.current.made.file = file;
      },
      onOpen: (item) => {
        const href = hrefOf(item);
        if (href.startsWith("/api/")) window.open(href, "_blank", "noopener");
        else router.push(href);
        // Out of the way of what was just opened; the pill shows it is still there.
        setVisible(false);
      },
      readText: async (ids, about, untilRead) => {
        if (!ids.length) return [];
        const read = async () => (await api<{ files: FileRead[] }>("/ai/read", { body: { ids, ...(about ? { about } : {}) } })).files;
        const files = await read();
        const scans = files.filter((f) => f.scan?.whole && unfinished(f)).map((f) => f.id);
        if (!scans.length || !untilRead) return files;
        await untilRead(scans);
        return read();
      },
      search: async (text) => (await api<{ files: { id: string }[] }>(`/files?q=${encodeURIComponent(text)}`)).files.map((f) => f.id),
    });
  }, [session, load, router, jobs]);

  /** After a task's changes were taken back: open lists reload, and the next request starts from the folder as it is. */
  const refresh = React.useCallback(() => {
    window.dispatchEvent(new Event(DRIVE_CHANGED));
    // What was just made may be in the trash now, so it is no longer offered.
    setMade(null);
    const now = sessionRef.current;
    if (!now || busyRef.current) return;
    load(now.folderId).then(
      (tree) => setSession((s) => (s && s.run === now.run ? { ...s, tree } : s)),
      () => {},
    );
  }, [load]);

  // The Drive assistant's requests are background tasks too.
  const runner = React.useMemo(
    // On My Search it is listed as one, also after Drive reloads when a change is applied.
    () => (jobs && session ? jobs.runner("drive", { module: "drive", fileId: session.folderId, title: page ? "My Search" : session.tree.name }, controls) : null),
    [jobs, session, page],
  );
  React.useEffect(() => {
    if (runner) runner.watched = visible || page;
  }, [runner, visible, page]);
  // A request asked on My Search is listed as one, by the name it had when it started.
  React.useEffect(() => {
    if (runner && session && !status.running) runner.info = { ...runner.info, title: page ? "My Search" : session.tree.name };
  }, [runner, session, page, status.running]);
  React.useEffect(() => {
    if (!jobs) return;
    jobs.setDrive({
      show: () => {
        setVisible(true);
        if (!sessionRef.current) open(null);
      },
      hide: () => setVisible(false),
      refresh,
    });
    return () => jobs.setDrive(null);
  }, [jobs, open, refresh]);
  const onStatus = React.useCallback((next: PanelStatus) => {
    runnerRef.current?.onStatus(next);
    setStatus((old) => {
      // A new request moves on from the file the last one made.
      if (!old.running && next.running) setMade(null);
      return next;
    });
  }, []);

  const runnerRef = React.useRef(runner);
  runnerRef.current = runner;

  const host = React.useMemo<Host>(() => ({ open, slot: setSlotEl }), [open]);

  // Out of sight, the task list shows what the assistant is doing.
  // In a file opened from My Search: the way back to the research, when nothing more pressing is showing.
  const backToSearch = !page && !visible && cameFromSearch && status.talking && FILE_PAGE.test(pathname);

  // Lets other corner panels (uploads) sit above the pill instead of under it.
  React.useEffect(() => {
    document.documentElement.toggleAttribute("data-assistant-pill", backToSearch);
  }, [backToSearch]);

  return (
    <HostContext.Provider value={host}>
      {children}
      {session && agent && (
        // One element in one place for both looks, so the conversation is the same one on My Search and in Drive.
        <div
          className={page ? "no-print fixed z-10 flex" : cn("gs-float no-print fixed inset-y-0 right-0 z-30 flex", !shown.present && "hidden")}
          style={page ? rect! : undefined}
          data-state={page ? undefined : shown.state}
        >
          <AIPanel
            key={session.run}
            layout={page ? "page" : "panel"}
            next={
              made
                ? {
                    name: made.name,
                    label: "Open",
                    go: () => {
                      setMade(null);
                      setVisible(false);
                      router.push(made.href);
                    },
                  }
                : null
            }
            collab={{ fileId: "", readOnly: false }}
            config={{ module: "drive", agent, getInput: () => agent.getInput() }}
            onClose={() => setVisible(false)}
            onStatus={onStatus}
            controls={controls}
            job={runner?.job}
            undo={<UndoTask id={runner?.jobId} />}
          />
        </div>
      )}
      {backToSearch && (
        <div className="gs-glass gs-rise gs-assistant-pill no-print fixed bottom-4 right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-1 rounded-full border border-border bg-surface py-1 pl-1 pr-1 text-sm shadow-lg max-md:bottom-20">
          <button type="button" onClick={() => router.push("/search")} className="flex min-w-0 items-center gap-2 rounded-full py-1 pl-2.5 pr-2 hover:bg-surface-2">
            <ArrowLeft size={14} className="shrink-0 text-accent" />
            <span className="truncate font-medium">Back to your search</span>
          </button>
          <button type="button" aria-label="Dismiss" title="Dismiss" onClick={() => setCameFromSearch(false)} className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-text">
            <X size={13} />
          </button>
        </div>
      )}
    </HostContext.Provider>
  );
}
