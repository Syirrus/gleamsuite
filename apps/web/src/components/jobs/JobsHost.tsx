"use client";
import * as React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { fileHref, type AIModule, type FileKind } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import type { JobSnapshot } from "@gleamsuite/core/agent";
import { AIPanel, type PanelControls, type Seed } from "@/components/editor/AIPanel";
import type { AIConfig, AgentConfig } from "@/components/editor/EditorChrome";
import { api as request, errorMessage } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { takeAllHandoffs, type Handoff } from "@/lib/handoff";
import { ACTIVE, FINISHED, HOLDER, MODULE_OF, NEEDS_YOU, Runner, jobsStore, useTasks, type RunnerInfo, type TaskRow } from "@/lib/jobs";
import type { AIJobList, AIJobView } from "@gleamsuite/core";
import { undoTask } from "./takeBack";
import { openBackground, type BackgroundAgent } from "./background";

/**
 * Keeps every file's assistant alive at the root of the app, so a request goes on while the person opens another
 * file, uploads or reads. Each assistant is drawn into its own element. While its file is open, that element sits in
 * the file's side panel; otherwise it waits out of sight. When the file closes in the middle of a request, the
 * assistant carries on in a background copy of the file. Work handed over from Drive starts there at once.
 */

/** What a request on the search page is called in the task list, now and up to version 0.8. */
const SEARCH_TITLES = ["Re:Search", "My Search"];

/** What an open editor hands its assistant. */
export interface DockInfo {
  module: AIModule;
  title: string;
  collab: Collab;
  config: AIConfig;
  seed: Seed | null;
  next: { name: string; go: () => void; label?: string } | null;
  onClose: () => void;
}

interface Session {
  key: string;
  kind: FileKind;
  /** The panel's own element: in the editor's side panel while it is open, otherwise parked out of sight. */
  node: HTMLDivElement;
  controls: React.RefObject<PanelControls | null>;
  runner: Runner;
  dock: DockInfo | null;
  slot: HTMLElement | null;
  /** Working in the background copy: from when the editor closed mid-request until the assistant is idle again. */
  away: boolean;
  background: { promise: Promise<BackgroundAgent>; value: BackgroundAgent | null } | null;
  proxy: AgentConfig;
  config: AIConfig;
  seed: DockInfo["seed"];
  restore: { key: number; snapshot: JobSnapshot } | null;
  dropTimer: ReturnType<typeof setTimeout> | null;
}

interface DriveControls {
  /** Shows the assistant; with a task, the conversation that ran it. */
  show: (task?: string) => void;
  /** Turns to the tab of Re:Search that ran a task. False when it is not open here. */
  pick: (task: string) => boolean;
  /** Shows a run of the server's in its conversation, opened anew when it is not open here. */
  follow: (run: string) => Promise<void>;
  /** Puts a question that was cut short back in the box, in the research it was asked in when that is known. */
  again: (ask: string, research: { id: string; title: string } | null) => void;
  hide: () => void;
  /** Files changed: open lists, and what the assistant knows of the folder, are read again. */
  refresh: () => void;
}

interface JobsApi {
  dock: (fileId: string, info: DockInfo | null) => void;
  slot: (fileId: string, el: HTMLElement | null) => void;
  /** Whether the task list asked for this file's assistant to open when the file did. */
  takeOpen: (fileId: string) => boolean;
  /** A new file's own assistant was handed work: it starts in the background, and the person stays where they are. */
  follow: (href: string, live: boolean) => void;
  /** With `show`, the person goes along to the first file and sees its assistant at work. */
  startHandoffs: (list: Handoff[], show?: boolean) => void;
  /** The Drive assistant draws its own panel; it reports through a runner of its own. */
  runner: (key: string, info: RunnerInfo, controls: React.RefObject<PanelControls | null>) => Runner;
  release: (key: string) => void;
  open: (row: TaskRow) => void;
  stop: (row: TaskRow) => Promise<void>;
  answer: (row: TaskRow, text: string) => Promise<void>;
  resume: (row: TaskRow) => Promise<void>;
  dismiss: (row: TaskRow) => Promise<void>;
  /** Takes back what a task changed in Drive. Returns why it did not, when that would take later work with it. */
  undo: (id: string, anyway: boolean) => Promise<string | null>;
  /** Reads the list again at once, when something is known to have changed. */
  check: () => void;
  /** The person has seen how these ended, so the list folds them away. */
  seen: (ids: string[]) => void;
  /** Takes finished tasks off the list, with a moment to put them back. */
  clear: (rows: TaskRow[]) => Promise<void>;
  /** How the Drive assistant is shown, and put away so it does not cover a file's own assistant. */
  setDrive: (drive: DriveControls | null) => void;
  notify: { on: boolean; toggle: () => void };
}

const JobsContext = React.createContext<JobsApi | null>(null);
export const useJobs = () => React.useContext(JobsContext);

const NOTIFY_KEY = "gleamsuite.tasks.notify";
/** A finished task nobody is looking at keeps its conversation this long, for when its file is opened. */
const KEEP_IDLE_MS = 10 * 60_000;
const KIND_OF: Record<string, FileKind> = { docs: "doc", sheets: "sheet", slides: "slides" };

function hrefOfKind(id: string, kind: FileKind) {
  return fileHref({ id, kind });
}

export function JobsHost({ signedIn, children }: { signedIn: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const sessions = React.useRef(new Map<string, Session>());
  const [, setVersion] = React.useState(0);
  const bump = React.useCallback(() => setVersion((v) => v + 1), []);
  const park = React.useRef<HTMLDivElement>(null);
  const wantOpen = React.useRef(new Set<string>());
  const drive = React.useRef<DriveControls | null>(null);
  const [notifyOn, setNotifyOn] = React.useState(false);
  React.useEffect(() => {
    try {
      setNotifyOn(localStorage.getItem(NOTIFY_KEY) === "on" && typeof Notification !== "undefined" && Notification.permission === "granted");
    } catch {
      /* stays off */
    }
  }, []);

  /* ---------------- the server's list, refreshed while anything is going ---------------- */

  const poke = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (!signedIn) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const load = async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        jobsStore.list = await request<AIJobList>("/ai/jobs");
        jobsStore.changed();
      } catch {
        /* the next round tries again */
      }
      if (stopped) return;
      const going = jobsStore.get().rows.some((r) => ACTIVE.includes(r.status));
      timer = setTimeout(load, document.hidden ? 15_000 : going ? 3_000 : 20_000);
    };
    poke.current = () => void load();
    void load();
    const onVisible = () => !document.hidden && void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [signedIn]);

  /* ---------------- sessions ---------------- */

  const placeNode = React.useCallback((s: Session) => {
    const target = s.slot ?? park.current;
    if (target && s.node.parentElement !== target) target.appendChild(s.node);
  }, []);

  const drop = React.useCallback(
    (key: string) => {
      const s = sessions.current.get(key);
      if (!s) return;
      if (s.dropTimer) clearTimeout(s.dropTimer);
      sessions.current.delete(key);
      jobsStore.runners.delete(key);
      s.runner.dispose();
      s.background?.value?.close();
      void s.background?.promise.then((b) => b.close(), () => {});
      s.node.remove();
      jobsStore.changed();
      bump();
    },
    [bump],
  );

  const followRef = React.useRef<JobsApi["follow"]>(() => {});
  const resumeRef = React.useRef<JobsApi["resume"]>(async () => {});
  /** A question on Re:Search whose page closed: its text goes back in the box, and the line leaves the task list. */
  const askAgainRef = React.useRef(async (row: TaskRow) => {
    const { state } = await request<{ state: JobSnapshot | null }>(`/ai/jobs/${row.id}/claim`, { body: { holder: HOLDER } }).catch(() => ({ state: null }));
    drive.current?.again(state?.instruction || row.request, state?.research ?? null);
    await request(`/ai/jobs/${row.id}?holder=${encodeURIComponent(HOLDER)}`, { method: "DELETE" }).catch(() => {});
    poke.current();
  });

  /** Opens the background copy of a session's file, once. */
  const ensureBackground = React.useCallback((s: Session) => {
    if (!s.background) {
      const entry: Session["background"] = { promise: openBackground(s.key, (href) => followRef.current(href, false)), value: null };
      s.background = entry;
      entry.promise.then(
        (b) => {
          if (s.background === entry) entry.value = b;
          else b.close();
        },
        () => {
          // The next request tries again.
          if (s.background === entry) s.background = null;
        },
      );
    }
    return s.background.promise;
  }, []);

  /** After every change of the assistant's state: an idle assistant whose editor is back lets go of the copy; one nobody holds is put away. */
  const settle = React.useCallback(
    (s: Session) => {
      if (s.runner.busy) {
        if (s.dropTimer) clearTimeout(s.dropTimer);
        s.dropTimer = null;
        return;
      }
      if (s.dock && s.away) {
        s.away = false;
        s.background?.value?.close();
        s.background = null;
        bump();
      }
      if (!s.dock && !s.dropTimer) s.dropTimer = setTimeout(() => drop(s.key), KEEP_IDLE_MS);
    },
    [bump, drop],
  );

  const create = React.useCallback(
    (key: string, kind: FileKind, title: string, away: boolean) => {
      const existing = sessions.current.get(key);
      if (existing) return existing;
      const module = MODULE_OF[kind] ?? "docs";
      const node = document.createElement("div");
      node.style.display = "contents";
      const controls: React.RefObject<PanelControls | null> = { current: null };
      // eslint-disable-next-line prefer-const
      let s: Session;
      const runner = new Runner(key, { module, fileId: key, title }, controls, {
        changed: () => {
          jobsStore.changed();
          if (s) settle(s);
        },
        lost: (k) => {
          toast("This task moved to another tab or device");
          drop(k);
        },
        started: () => poke.current(),
      });
      const live = () => (!s.away ? s.dock?.config.agent : undefined);
      const target = (): AgentConfig => {
        const l = live();
        if (l) return l;
        if (s.background?.value) return s.background.value.agent;
        throw new Error("The file is still opening in the background. Try again in a moment.");
      };
      const maybe = (): AgentConfig | undefined => {
        try {
          return target();
        } catch {
          return undefined;
        }
      };
      // One agent for the panel to hold on to, whichever copy of the file does the work underneath.
      const proxy: AgentConfig = {
        getInput: () => target().getInput(),
        read: (...asked) => target().read(...asked),
        describe: (call) => target().describe(call),
        apply: (calls) => target().apply(calls),
        get alwaysReview() {
          return maybe()?.alwaysReview;
        },
        mustReview: (calls) => maybe()?.mustReview?.(calls) ?? false,
        validate: (calls) => maybe()?.validate?.(calls),
        recorded: (calls) => maybe()?.recorded?.(calls) ?? "",
        replaces: (calls) => maybe()?.replaces?.(calls) ?? -1,
        gaps: (calls) => maybe()?.gaps?.(calls) ?? null,
        get preview() {
          const t = maybe();
          return t?.preview ? (calls: Parameters<NonNullable<AgentConfig["preview"]>>[0]) => t.preview!(calls) : undefined;
        },
        get check() {
          const t = maybe();
          return t?.check ? (calls: Parameters<NonNullable<AgentConfig["check"]>>[0]) => t.check!(calls) : undefined;
        },
        get getImages() {
          const t = maybe();
          return t?.getImages ? () => t.getImages!() : undefined;
        },
        get imagesLabel() {
          return maybe()?.imagesLabel;
        },
        get changes() {
          const t = maybe();
          return t?.changes ? () => t.changes!() : undefined;
        },
        basis: () => maybe()?.basis?.() ?? "",
        resume: (basis) => maybe()?.resume?.(basis) ?? true,
        ready: async () => {
          if (live()) return;
          await ensureBackground(s);
        },
      };
      const config: AIConfig = {
        module,
        get agent() {
          // A viewer's editor offers no agent; a copy in the background always has one.
          return s.away || !s.dock || s.dock.config.agent ? proxy : undefined;
        },
        getInput: (task) => s.dock?.config.getInput(task) ?? {},
        get onApply() {
          return s.dock?.config.onApply;
        },
        get applyLabel() {
          return s.dock?.config.applyLabel;
        },
      };
      s = { key, kind, node, controls, runner, dock: null, slot: null, away, background: null, proxy, config, seed: null, restore: null, dropTimer: null };
      sessions.current.set(key, s);
      jobsStore.runners.set(key, runner);
      placeNode(s);
      bump();
      return s;
    },
    [bump, drop, ensureBackground, placeNode, settle, toast],
  );

  /* ---------------- the API the rest of the app uses ---------------- */

  const pendingDocks = React.useRef(new Map<string, DockInfo>());
  const host = React.useMemo<JobsApi>(() => {
    const startHandoffs = (list: Handoff[], show = false) => {
      for (const h of list) {
        const s = create(h.id, h.kind, h.name, true);
        s.away = !s.dock;
        s.seed = { text: h.text, auto: true, review: true };
        if (s.dropTimer) clearTimeout(s.dropTimer);
        s.dropTimer = null;
      }
      bump();
      const first = list[0];
      if (!first) return;
      const href = hrefOfKind(first.id, first.kind);
      const go = () => {
        wantOpen.current.add(first.id);
        router.push(href);
      };
      poke.current();
      if (show) return go();
      toast(list.length === 1 ? `Working on “${first.name}” in the background` : `Working on ${list.length} files in the background`, "info", {
        label: "Open",
        onClick: go,
      });
    };
    return {
      dock: (fileId, info) => {
        const s = sessions.current.get(fileId);
        if (!info) {
          if (!s) return;
          s.dock = null;
          s.slot = null;
          s.runner.watched = false;
          placeNode(s);
          // Mid-request, the work moves to the background copy; otherwise the assistant is put away for now.
          if (s.runner.busy) {
            s.away = true;
            void ensureBackground(s).catch((err) => toast(`The task could not go on in the background: ${errorMessage(err)}`, "error"));
          }
          settle(s);
          bump();
          return;
        }
        if (!s) {
          // Only remembered until the panel is first opened or handed a request.
          pendingDocks.current.set(fileId, info);
          return;
        }
        const before = s.dock;
        s.dock = info;
        s.runner.info = { ...s.runner.info, title: info.title };
        if (s.dropTimer) clearTimeout(s.dropTimer);
        s.dropTimer = null;
        if (info.seed && info.seed !== s.seed) s.seed = info.seed;
        if (!before || before.seed !== info.seed || before.next !== info.next || before.collab.readOnly !== info.collab.readOnly || !!before.config.agent !== !!info.config.agent) bump();
      },
      slot: (fileId, el) => {
        let s = sessions.current.get(fileId);
        const pending = pendingDocks.current.get(fileId);
        if (!s && el && pending) {
          s = create(fileId, pending.collab.file.kind, pending.title, false);
          s.dock = pending;
          s.seed = pending.seed;
          pendingDocks.current.delete(fileId);
        }
        if (!s) return;
        s.slot = el;
        // Lent a place in the side panel, the assistant is on screen.
        s.runner.watched = !!el;
        placeNode(s);
        jobsStore.changed();
        bump();
      },
      takeOpen: (fileId) => wantOpen.current.delete(fileId),
      follow: (href, live) => {
        const list = takeAllHandoffs();
        if (list.length) return startHandoffs(list);
        if (live) return router.push(href);
        toast("The assistant made a new file", "info", { label: "Open", onClick: () => router.push(href) });
      },
      startHandoffs,
      runner: (key, info, controls) => {
        const existing = jobsStore.runners.get(key);
        if (existing) {
          existing.info = info;
          return existing;
        }
        const r = new Runner(key, info, controls, {
          changed: () => jobsStore.changed(),
          lost: () => toast("This task moved to another tab or device"),
          started: () => poke.current(),
        });
        jobsStore.runners.set(key, r);
        return r;
      },
      release: (key) => {
        jobsStore.runners.get(key)?.dispose();
        jobsStore.runners.delete(key);
        jobsStore.changed();
      },
      open: (row) => {
        if (row.module === "drive") {
          // A request asked on Re:Search goes on there, with its sources; others open in Drive's panel.
          const { run } = row;
          if (SEARCH_TITLES.includes(row.title)) {
            if (!drive.current?.pick(row.id) && run) void drive.current?.follow(run).catch((err) => toast(errorMessage(err), "error"));
            else if (!run && row.status === "paused") void askAgainRef.current(row);
            return void router.push("/search");
          }
          if (run && !drive.current?.pick(row.id)) void drive.current?.follow(run).catch((err) => toast(errorMessage(err), "error"));
          return drive.current?.show(row.id);
        }
        if (!row.href || !row.fileId) return;
        // The file's own assistant holds the question or the changes: Drive's panel would sit on top of it.
        drive.current?.hide();
        // A question or changes waiting in another tab, or left by one that is gone, are brought here first, so the
        // file opens on them. The other tab hears that the task moved.
        if (!row.local && row.resumable && (row.status === "asking" || row.status === "review")) void resumeRef.current(row);
        wantOpen.current.add(row.fileId);
        window.dispatchEvent(new Event("gs:task-open"));
        router.push(row.href);
      },
      stop: async (row) => {
        const local = [...jobsStore.runners.values()].find((r) => r.jobId === row.id);
        if (local?.busy) local.controls.current?.stop();
        else await request(`/ai/jobs/${row.id}/stop`, { body: {} });
        poke.current();
      },
      answer: async (row, text) => {
        const local = [...jobsStore.runners.values()].find((r) => r.jobId === row.id);
        if (local?.status.ask) {
          if (!local.onServer) local.carryOn(row.id);
          local.controls.current?.send(text);
          return;
        }
        await request(`/ai/jobs/${row.id}/answer`, { body: { text } });
        poke.current();
      },
      resume: async (row) => {
        if (row.module === "drive" || !row.fileId) return void drive.current?.show(row.id);
        const kind = KIND_OF[row.module] as FileKind;
        const s0 = sessions.current.get(row.fileId);
        if (s0?.runner.busy) {
          toast("The assistant in that file is busy. Finish there first.", "error");
          return;
        }
        const { state } = await request<{ state: JobSnapshot | null }>(`/ai/jobs/${row.id}/claim`, { body: { holder: HOLDER } });
        if (!state || state.v !== 1) {
          toast("Nothing was saved to carry on from. Ask the assistant again.", "error");
          poke.current();
          return;
        }
        const s = s0 ?? create(row.fileId, kind, row.title, true);
        if (!s.dock) s.away = true;
        s.runner.carryOn(row.id);
        s.restore = { key: Date.now(), snapshot: state };
        if (s.dropTimer) clearTimeout(s.dropTimer);
        s.dropTimer = null;
        bump();
        poke.current();
      },
      dismiss: async (row) => {
        const local = [...jobsStore.runners.values()].find((r) => r.jobId === row.id);
        if (local?.busy) {
          toast("Stop the task first", "error");
          return;
        }
        // This tab holds it and is done with it, so the server lets it go at once.
        await request(`/ai/jobs/${row.id}?holder=${encodeURIComponent(HOLDER)}`, { method: "DELETE" });
        local?.forget();
        poke.current();
      },
      undo: async (id, anyway) => {
        try {
          return await undoTask(id, anyway);
        } finally {
          if (drive.current) drive.current.refresh();
          else window.dispatchEvent(new Event("gs:drive-changed"));
          poke.current();
        }
      },
      check: () => poke.current(),
      seen: (ids) => {
        const list = jobsStore.list;
        const fresh = ids.filter((id) => list?.jobs.some((j) => j.id === id && !j.seen));
        if (!list || !fresh.length) return;
        // Shown at once; should the report get lost, the next look at the list brings it back as new.
        jobsStore.list = { ...list, jobs: list.jobs.map((j) => (fresh.includes(j.id) ? { ...j, seen: true } : j)) };
        jobsStore.changed();
        void request("/ai/jobs/seen", { body: { ids: fresh.slice(0, 200) } }).catch(() => {});
      },
      clear: async (rows) => {
        const ids = rows.map((r) => r.id).slice(0, 200);
        if (!ids.length) return;
        await request("/ai/jobs/clear", { body: { ids } });
        for (const r of jobsStore.runners.values()) if (r.jobId && ids.includes(r.jobId) && !r.busy) r.forget();
        poke.current();
        toast(ids.length === 1 ? "1 task cleared" : `${ids.length} tasks cleared`, "info", {
          label: "Put back",
          onClick: () => void request("/ai/jobs/clear", { body: { ids, back: true } }).then(() => poke.current(), (err) => toast(errorMessage(err), "error")),
        });
      },
      setDrive: (next) => {
        drive.current = next;
      },
      notify: {
        on: notifyOn,
        toggle: () => {
          if (notifyOn) {
            localStorage.setItem(NOTIFY_KEY, "off");
            setNotifyOn(false);
            return;
          }
          if (typeof Notification === "undefined") return toast("This browser cannot show notifications", "error");
          void Notification.requestPermission().then((p) => {
            const on = p === "granted";
            localStorage.setItem(NOTIFY_KEY, on ? "on" : "off");
            setNotifyOn(on);
            if (!on) toast("Notifications are blocked for this site in the browser's settings", "error");
          });
        },
      },
    };
  }, [bump, create, ensureBackground, notifyOn, placeNode, router, settle, toast]);
  followRef.current = host.follow;
  resumeRef.current = host.resume;

  return (
    <JobsContext.Provider value={host}>
      {children}
      <div ref={park} hidden aria-hidden className="no-print" />
      {signedIn && <Attention open={host.open} seen={host.seen} notifyOn={notifyOn} />}
      {[...sessions.current.values()].map((s) =>
        createPortal(
          <AIPanel
            key={s.key}
            collab={{ fileId: s.key, readOnly: !s.away && !!s.dock?.collab.readOnly }}
            config={s.config}
            seed={s.seed}
            next={s.dock?.next ?? null}
            onClose={() => s.dock?.onClose()}
            onStatus={s.runner.onStatus}
            controls={s.controls}
            job={s.runner.job}
            restore={s.restore}
          />,
          s.node,
          s.key,
        ),
      )}
    </JobsContext.Provider>
  );
}


/**
 * Calls the person when a task needs them and its panel is not in front of them: a message with a button, the count
 * in the tab's title, and, when they allowed it and the tab is in the background, a notification from the system.
 * Apart from the host, so the many small updates of a running task do not redraw every panel.
 */
function Attention({ open, seen: markSeen, notifyOn }: { open: (row: TaskRow) => void; seen: (ids: string[]) => void; notifyOn: boolean }) {
  const toast = useToast();
  const tasks = useTasks();

  const seen = React.useRef(new Map<string, AIJobView>());
  React.useEffect(() => {
    // A panel on screen covers every task it ran, so an earlier request finishing there is not news either.
    const watched = new Set<string>(document.hidden ? [] : tasks.inView);
    // A file whose page is open is in view even before its assistant is opened.
    for (const row of tasks.rows) if (row.fileId && !document.hidden && window.location.pathname.endsWith(`/${row.fileId}`)) watched.add(row.id);
    // Whoever watched a task end needs no reminder of it.
    markSeen(tasks.rows.filter((r) => !r.seen && FINISHED.includes(r.status) && watched.has(r.id)).map((r) => r.id));
    let waiting = 0;
    for (const row of tasks.rows) {
      const before = seen.current.get(row.id);
      seen.current.set(row.id, row.status);
      const needs = NEEDS_YOU.includes(row.status);
      if (needs && !watched.has(row.id)) waiting++;
      // Only a change seen while this page is open is news; the first load just takes stock.
      if (before === undefined || before === row.status || watched.has(row.id)) continue;
      // The app on the phone tells of its chats itself.
      if (row.module === "drive" && /^\/m(\/|$)/.test(window.location.pathname)) continue;
      const search = row.module === "drive" && SEARCH_TITLES.includes(row.title);
      const name = `“${search ? (row.request.length > 60 ? `${row.request.slice(0, 60).trimEnd()}…` : row.request) : row.title}”`;
      if (row.status === "asking" || row.status === "review") {
        const text = row.status === "asking" ? `The assistant has a question about ${name}` : `${row.live.staged ?? "Some"} ${row.live.staged === 1 ? "change" : "changes"} ready to review in ${name}`;
        toast(text, "info", { label: row.status === "asking" ? "Answer" : "Review", onClick: () => open(row) });
        if (notifyOn && document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
          const n = new Notification(row.status === "asking" ? "The assistant needs you" : "Changes ready to review", { body: row.status === "asking" ? (row.live.question?.text ?? row.title) : row.title, tag: row.id });
          n.onclick = () => {
            window.focus();
            open(row);
          };
        }
      } else if (row.status === "done" && (before === "running" || before === "queued")) {
        toast(`${name} is ${search ? "answered" : "done"}`, "info", { label: "Open", onClick: () => {
          markSeen([row.id]);
          open(row);
        } });
      } else if (row.status === "failed") {
        toast(`The task for ${name} failed`, "error");
      }
    }
    // The tab's title says how many tasks wait on the person, as mail does.
    const apply = () => {
      const plain = document.title.replace(/^\(\d+\)\s/, "");
      const next = waiting ? `(${waiting}) ${plain}` : plain;
      if (document.title !== next) document.title = next;
    };
    apply();
    const titleEl = document.querySelector("title");
    if (!titleEl || !waiting) return;
    const watch = new MutationObserver(apply);
    watch.observe(titleEl, { childList: true, characterData: true, subtree: true });
    return () => watch.disconnect();
  }, [tasks, notifyOn, markSeen]);

  return null;
}

/**
 * The dot on an editor's assistant button while its panel is closed: pulsing while the assistant works, amber when it
 * waits on the person. Its own component, so the editor is not redrawn as the task runs.
 */
export function AssistantBadge({ fileId }: { fileId: string | undefined }) {
  useTasks();
  const status = fileId ? jobsStore.runners.get(fileId)?.status : undefined;
  if (!status) return null;
  const needs = !status.running && (!!status.ask || status.staged > 0);
  if (!status.running && !needs) return null;
  return <span aria-hidden className={cn("absolute right-1 top-1 size-2 rounded-full ring-2 ring-surface", needs ? "bg-amber-500" : "bg-accent gs-pulse")} />;
}
