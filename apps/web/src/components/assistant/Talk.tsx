"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { fileHref, type FileKind, type FileRead, type Research } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { createDriveAgent, type TreeItem } from "@/components/drive/agent";
import { AIPanel, type Branch, type PanelControls, type PanelStatus, type Seed, type ServerSide } from "@/components/editor/AIPanel";
import { verdictsOf, type Verdict } from "@/components/editor/FactCheck";
import { useJobs } from "@/components/jobs/JobsHost";
import { UndoTask } from "@/components/jobs/UndoTask";
import { api, errorMessage } from "@/lib/api";
import { startHandoffs } from "@/lib/handoff";
import type { Runner } from "@/lib/jobs";
import { linkResearch, type Keeper } from "@/lib/research";
import { RUN_LOOK } from "@/lib/serverRun";
import { refreshWallpaper } from "@/lib/wallpaper";
import { unfinished } from "@/lib/scans";

/** Sent on the window after the assistant, or a drop on the Trash, changed files, so an open Drive list reloads. */
export const DRIVE_CHANGED = "gs:drive-changed";

interface Tree {
  name: string;
  truncated: boolean;
  items: TreeItem[];
}

/** One conversation: a tab in Re:Search, and what Drive's side panel shows while it is in front. */
export interface TabInfo {
  run: number;
  /** The folder it is about: null is the top of My Drive. */
  folderId: string | null;
  /** Saves it in Research; null when nothing is to be kept. */
  keeper: Keeper | null;
  /** The person chose to keep nothing of it. */
  unsaved: boolean;
  /** A quick question, or research. */
  quick: boolean;
  /** Opened again from the topics. */
  start: Research | null;
  /** Known by name only until it is looked at, after a reload. */
  asleep: { id: string; title: string } | null;
  /** A request the server works on, or one that waits for the person, to be shown in it. */
  follow: string | null;
  /** Waits in the box, to be sent or changed. */
  ask: Seed | null;
}

/** What the host needs to know of a conversation; the rest changes many times a second. */
export interface Brief {
  running: boolean;
  needs: boolean;
  staged: boolean;
  talking: boolean;
  first: string;
}
export const QUIET: Brief = { running: false, needs: false, staged: false, talking: false, first: "" };

/** How the host works a conversation from outside. */
export interface TalkHandle {
  stop: () => void;
  refresh: () => void;
  runner: () => Runner | null;
}

interface TalkHost {
  brief: (run: number, brief: Brief) => void;
  hold: (run: number, handle: TalkHandle | null) => void;
  /** Closes the side panel, so it does not cover what was just opened. */
  hide: () => void;
  startNew: (run: number) => void;
  /** Goes on from one question in a tab of its own. */
  branch: (run: number, key: string, how: Branch) => Promise<void>;
  save: (run: number, on: boolean) => void;
  setQuick: (run: number, quick: boolean) => Promise<boolean>;
}

/** Opening an upload needs its name; everything else opens by its kind. */
function hrefOf(item: Pick<TreeItem, "id" | "name" | "kind">): string {
  const ext = item.name.toLowerCase().split(".").pop() ?? "";
  if (item.kind === "blob" && (ext === "md" || ext === "markdown")) return `/md/${item.id}`;
  if (item.kind === "blob" && (ext === "html" || ext === "htm")) return `/page/${item.id}`;
  if (item.kind === "blob") return `/api/files/${item.id}/download?inline=1`;
  return fileHref({ id: item.id, kind: item.kind as FileKind });
}

/**
 * One conversation with the Drive assistant, with an assistant of its own: what it searched, read and was told never
 * reaches another. It stays mounted out of sight, so it goes on working while the person is elsewhere.
 */
export const Talk = React.memo(function Talk({ tab, front, page, shown, host }: {
  tab: TabInfo;
  /** The tab in front. */
  front: boolean;
  page: boolean;
  /** Its panel is on screen. */
  shown: boolean;
  host: TalkHost;
}) {
  const router = useRouter();
  const toast = useToast();
  const jobs = useJobs();
  const { run, folderId, keeper } = tab;
  const [tree, setTree] = React.useState<Tree | null>(null);
  /** The file the last approved plan made, offered to open: a saved answer goes straight on to its document. */
  const [made, setMade] = React.useState<{ name: string; href: string } | null>(null);
  const controls = React.useRef<PanelControls | null>(null);
  const busy = React.useRef(false);
  const keeperRef = React.useRef(keeper);
  keeperRef.current = keeper;
  /** The research that files made here come from: this conversation, and what was brought into it. */
  const madeFrom = React.useCallback(() => [...new Set([...(keeperRef.current?.id ? [keeperRef.current.id] : []), ...(controls.current?.brought() ?? []).map((b) => b.id)])], []);

  const load = React.useCallback(() => api<Tree>(`/drive/tree${folderId ? `?folder=${encodeURIComponent(folderId)}` : ""}`), [folderId]);
  // While it works or waits with changes, the listing it started from must stay as it is.
  const reload = React.useCallback(() => {
    if (busy.current) return;
    load().then(
      (t) => !busy.current && setTree(t),
      () => {},
    );
  }, [load]);
  React.useEffect(() => {
    load().then(setTree, (err) => toast(errorMessage(err), "error"));
  }, [load, toast]);
  // Another conversation, or the person, may have changed files since this one was last in front.
  const seen = React.useRef(false);
  React.useEffect(() => {
    if (shown && seen.current) reload();
    if (shown) seen.current = true;
  }, [shown, reload]);

  const openItem = React.useCallback(
    (item: { id: string; name: string; kind: string }) => {
      const href = hrefOf(item);
      if (href.startsWith("/api/")) window.open(href, "_blank", "noopener");
      else router.push(href);
      host.hide();
    },
    [host, router],
  );

  const agent = React.useMemo(() => {
    if (!tree) return null;
    return createDriveAgent({
      rootId: folderId,
      rootName: tree.name,
      items: tree.items,
      truncated: tree.truncated,
      onApplied: async (steps) => {
        // Kept with the task that made the changes, so its line in the task list can take them back.
        if (runnerRef.current) runnerRef.current.made = { steps, file: null };
        window.dispatchEvent(new Event(DRIVE_CHANGED));
        // The next request starts from the folder as it is now.
        const next = await load().catch(() => null);
        if (next) setTree(next);
      },
      onHandoff: async (list) => {
        // The file's assistant gets the same sources to work from, so they are tied together before it starts.
        await Promise.all(list.map((h) => linkResearch(madeFrom(), h.id)));
        // Each file's own assistant takes over in the background; the person stays where they are.
        if (jobs) return jobs.startHandoffs(list);
        const href = startHandoffs(list);
        if (!href) return;
        // Out of the way: the file's own assistant takes over there.
        host.hide();
        router.push(href);
      },
      onMade: (file) => {
        setMade({ name: file.name, href: fileHref({ id: file.id, kind: file.kind }) });
        if (runnerRef.current) runnerRef.current.made.file = file;
        // The research lists what was made from it.
        void linkResearch(madeFrom(), file.id, true);
      },
      onOpen: openItem,
      readText: async (ids, about, untilRead) => {
        if (!ids.length) return [];
        keeperRef.current?.read(ids);
        const read = async () => (await api<{ files: FileRead[] }>("/ai/read", { body: { ids, ...(about ? { about } : {}) } })).files;
        const files = await read();
        const scans = files.filter((f) => f.scan?.whole && unfinished(f)).map((f) => f.id);
        if (!scans.length || !untilRead) return files;
        await untilRead(scans);
        return read();
      },
      search: async (text) => (await api<{ files: { id: string }[] }>(`/files?q=${encodeURIComponent(text)}`)).files.map((f) => f.id),
    });
  }, [tree, folderId, load, router, jobs, host, madeFrom, openItem]);

  // Its requests are background tasks too. On Re:Search they are listed as such, by the name they had when they started.
  const title = page ? "Re:Search" : (tree?.name ?? "My Drive");
  const runner = React.useMemo(() => jobs?.runner(`drive:${run}`, { module: "drive", fileId: folderId, title: "My Drive" }, controls) ?? null, [jobs, run, folderId]);
  const runnerRef = React.useRef(runner);
  runnerRef.current = runner;
  React.useEffect(() => {
    if (runner) runner.watched = shown;
  }, [runner, shown]);
  const [running, setRunning] = React.useState(false);
  React.useEffect(() => {
    if (runner && !running) runner.info = { ...runner.info, title };
  }, [runner, title, running]);

  React.useEffect(() => {
    host.hold(run, {
      stop: () => controls.current?.stop(),
      // After a task's changes were taken back; what was just made may be in the trash now, so it is no longer offered.
      refresh: () => {
        setMade(null);
        reload();
      },
      runner: () => runnerRef.current,
    });
    return () => host.hold(run, null);
  }, [host, run, reload]);

  const last = React.useRef("");
  const first = React.useRef(tab.start?.info.title ?? "");
  const onStatus = React.useCallback(
    (next: PanelStatus) => {
      runnerRef.current?.onStatus(next);
      busy.current = next.running || next.staged > 0;
      setRunning((was) => {
        // A new request moves on from the file the last one made.
        if (!was && next.running) setMade(null);
        return next.running;
      });
      if (!first.current && next.talking) first.current = next.request;
      const brief: Brief = { running: next.running, needs: !next.running && (next.staged > 0 || !!next.ask), staged: next.staged > 0, talking: next.talking, first: first.current };
      const text = JSON.stringify(brief);
      if (text === last.current) return;
      last.current = text;
      host.brief(run, brief);
    },
    [host, run],
  );

  const start = React.useMemo(
    () => (tab.start ? { turns: tab.start.turns.map((t) => ({ ...t.turn, key: t.key })), checks: new Map<string, Verdict>(verdictsOf(tab.start.checks)) } : null),
    [tab.start],
  );
  const onNew = React.useCallback(() => host.startNew(run), [host, run]);
  const onBranch = React.useCallback((key: string, how: Branch) => host.branch(run, key, how), [host, run]);
  const saving = React.useMemo(() => ({ on: !tab.unsaved, choose: (on: boolean) => host.save(run, on) }), [tab.unsaved, host, run]);

  const kind = React.useMemo(() => ({ quick: tab.quick, choose: (quick: boolean) => host.setQuick(run, quick) }), [tab.quick, host, run]);

  const shownRef = React.useRef(shown);
  shownRef.current = shown;
  // The one in front follows its request live; the others make do with a look now and then.
  React.useEffect(() => void window.dispatchEvent(new Event(RUN_LOOK)), [shown]);
  const server = React.useMemo<ServerSide>(
    () => ({
      folderId,
      title,
      follow: tab.follow,
      shown: () => shownRef.current,
      effect: (e) => {
        if (e.do === "open") openItem(e.item);
        else refreshWallpaper().catch(() => {});
      },
      applied: (file) => {
        if (file) setMade({ name: file.name, href: fileHref({ id: file.id, kind: file.kind }) });
        window.dispatchEvent(new Event(DRIVE_CHANGED));
        load().then(setTree, () => {});
      },
      handoffs: (list) => jobs?.startHandoffs(list),
    }),
    [folderId, title, tab.follow, openItem, load, jobs],
  );

  if (!agent) return null;
  return (
    <div className={cn("flex min-h-0 min-w-0 flex-1", !front && "hidden")}>
      <AIPanel
        layout={page ? "page" : "panel"}
        next={
          made
            ? {
                name: made.name,
                label: "Open",
                go: () => {
                  setMade(null);
                  host.hide();
                  router.push(made.href);
                },
              }
            : null
        }
        collab={{ fileId: "", readOnly: false }}
        config={{ module: "drive", agent, getInput: () => agent.getInput() }}
        onClose={host.hide}
        onStatus={onStatus}
        controls={controls}
        job={runner?.job}
        undo={<UndoTask id={runner?.jobId} />}
        server={server}
        keeper={keeper}
        start={start}
        seed={tab.ask}
        onNew={onNew}
        onBranch={page && keeper ? onBranch : undefined}
        saving={saving}
        kind={kind}
      />
    </div>
  );
});
