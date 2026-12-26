"use client";
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, X } from "lucide-react";
import { QUICK_DAYS, researchTitle, type Research } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { useJobs } from "@/components/jobs/JobsHost";
import { usePanelPresence } from "@/components/editor/usePanelPresence";
import { ApiError, errorMessage } from "@/lib/api";
import { Keeper, RESEARCH_CHANGED, branchResearch, fetchResearch, keepAsResearch, readTabs, writeTabs, type OpenTabs } from "@/lib/research";
import { aboutRun, openRunOf } from "@/lib/serverRun";
import type { Branch } from "@/components/editor/AIPanel";
import { HostContext, OpenContext, type Host, type OpenTalks } from "./context";
import { QUIET, Talk, type Brief, type TabInfo, type TalkHandle } from "./Talk";

export { DRIVE_CHANGED } from "./Talk";

/** Pages of a file, where there is no sidebar to get back to Re:Search. */
const FILE_PAGE = /^\/(docs|sheets|slides|md|page)\//;
/** Re:Search, and the address of one conversation in it. */
const SEARCH_PAGE = /^\/search(?:\/([^/]+))?\/?$/;
/** So many conversations stay as they were left while another is in front. An older one is fetched again when it is opened. */
const AWAKE = 5;
/** So many quick questions are listed; they stand in no other list. */
const QUICK_LISTED = 6;

/**
 * Keeps the Drive assistant alive at the root of the app, so it goes on working while the user opens a file or moves
 * to another screen. Out of sight, its requests show in the task list like any other background task. There can be several
 * conversations, each on its own; the one in front is also what Drive's side panel shows.
 */
export function AssistantHost({ children }: { children: React.ReactNode }) {
  // The app on the phone is an assistant of its own, on the same runs.
  return /^\/m(\/|$)/.test(usePathname()) ? children : <Conversations>{children}</Conversations>;
}

function Conversations({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const jobs = useJobs();

  /* ---------------- the open conversations ---------------- */

  const [tabs, setTabs] = React.useState<TabInfo[]>([]);
  const [active, setActive] = React.useState(0);
  const tabsRef = React.useRef(tabs);
  const activeRef = React.useRef(active);
  const [briefs, setBriefs] = React.useState<Record<number, Brief>>({});
  const briefsRef = React.useRef(briefs);
  const talks = React.useRef(new Map<number, TalkHandle>());
  const runs = React.useRef(0);
  /** Those that finish something before they go, out of sight. */
  const [closing, setClosing] = React.useState<ReadonlySet<number>>(new Set());
  /** The names of saved conversations live in their keepers; this makes a change of one show. */
  const [, setNamed] = React.useState(0);
  const named = React.useCallback(() => setNamed((n) => n + 1), []);

  // Both are read by handlers between renders, so they change together with what is drawn.
  const change = React.useCallback((next: TabInfo[], front = activeRef.current) => {
    tabsRef.current = next;
    activeRef.current = front;
    setTabs(next);
    setActive(front);
  }, []);
  const make = React.useCallback(
    (part: Partial<TabInfo> = {}): TabInfo => {
      // Every new conversation starts as a quick question.
      const quick = part.quick ?? (part.start ? !!part.start.info.quick : true);
      return { run: ++runs.current, folderId: null, keeper: new Keeper(part.start ?? null, named, null, quick), unsaved: false, start: null, asleep: null, follow: null, ask: null, focus: 0, ...part, quick };
    },
    [named],
  );
  const briefOf = (run: number) => briefsRef.current[run] ?? QUIET;
  const untouched = (t: TabInfo) => !t.follow && !t.start && !t.asleep && !briefOf(t.run).talking && !briefOf(t.run).running;

  const forget = React.useCallback(
    (run: number) => {
      const runner = talks.current.get(run)?.runner();
      runner?.close();
      jobs?.release(`drive:${run}`);
      const { [run]: _gone, ...rest } = briefsRef.current;
      briefsRef.current = rest;
      setBriefs(rest);
    },
    [jobs],
  );
  const remove = React.useCallback(
    (run: number) => {
      const list = tabsRef.current;
      const at = list.findIndex((t) => t.run === run);
      if (at < 0) return;
      const rest = list.filter((t) => t.run !== run);
      // With the one in front gone, the start page is what comes next.
      let front = activeRef.current;
      if (front === run) {
        const start = rest.find((t) => t.folderId === null && untouched(t)) ?? make();
        if (!rest.includes(start)) rest.push(start);
        front = start.run;
      }
      change(rest, front);
    },
    [change, make],
  );

  /** The address of a conversation that turned out to be gone is not one to come back to. */
  const replaces = React.useRef(false);
  /** Research from the server in place of a conversation that is only known by name. */
  const wake = React.useCallback(
    async (run: number, id: string) => {
      // A reload during the very first question left nothing to show: that is a new one.
      const fill = (start: Research) => change(tabsRef.current.map((t) => (t.run === run ? { ...make({ ...(start.turns.length ? { start } : {}), quick: !!start.info.quick }), run, ask: t.ask, follow: open ?? t.follow } : t)));
      let open: string | null = null;
      try {
        const [research, going] = await Promise.all([fetchResearch(id), openRunOf(id)]);
        open = going;
        if (!research.info.trashedAt) return fill(research);
        toast("That research is in the trash. Restore it to go on with it.");
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) return toast(`The research could not be opened: ${errorMessage(err)}`, "error");
        const quick = tabsRef.current.find((t) => t.run === run)?.quick;
        toast(quick ? `Quick answers are kept for ${QUICK_DAYS} days, so that one is gone` : "That research was deleted");
      }
      replaces.current = true;
      // A question brought along for it is not lost with it.
      const ask = tabsRef.current.find((t) => t.run === run)?.ask;
      if (ask) return change(tabsRef.current.map((t) => (t.run === run ? { ...make({ ask }), run } : t)));
      remove(run);
    },
    [change, make, remove, toast],
  );
  // One known by name is fetched when it comes to the front, and one asleep never costs anything.
  const waking = React.useRef(new Set<number>());
  React.useEffect(() => {
    const tab = tabs.find((t) => t.run === active);
    if (!tab?.asleep || waking.current.has(tab.run)) return;
    waking.current.add(tab.run);
    void wake(tab.run, tab.asleep.id).finally(() => waking.current.delete(tab.run));
  }, [tabs, active, wake]);

  const idOf = (t: TabInfo) => t.asleep?.id ?? t.keeper?.id ?? null;
  const titleOf = (t: TabInfo) => t.asleep?.title ?? t.keeper?.title ?? (briefs[t.run]?.first ? researchTitle(briefs[t.run]!.first) : "New");

  // Renamed here or on its own page: every conversation with it shows the new name.
  React.useEffect(() => {
    const onChanged = (e: Event) => {
      const renamed = (e as CustomEvent<{ id: string; title: string } | undefined>).detail;
      if (!renamed) return;
      for (const t of tabsRef.current) if (t.keeper?.id === renamed.id) t.keeper.title = renamed.title;
      change(tabsRef.current.map((t) => (t.asleep?.id === renamed.id ? { ...t, asleep: renamed } : t)));
    };
    window.addEventListener(RESEARCH_CHANGED, onChanged);
    return () => window.removeEventListener(RESEARCH_CHANGED, onChanged);
  }, [change]);

  /* ---------------- where it shows ---------------- */

  const [visible, setVisible] = React.useState(false);
  const shown = usePanelPresence(visible);
  /** Re:Search's page area, while that page is open, and where it is on screen. */
  const [slotEl, setSlotEl] = React.useState<HTMLElement | null>(null);
  const [rect, setRect] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const page = !!slotEl && !!rect;
  /** The person went from Re:Search to a file, so the file offers the way back until they take it or close it. */
  const [cameFromSearch, setCameFromSearch] = React.useState(false);
  const wasPage = React.useRef(false);
  React.useEffect(() => {
    // Only a move from Re:Search straight to a file counts; going to Drive or elsewhere first drops the offer.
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

  /** What this browser had in front, its quick questions, or a new one. Read once, the first time the assistant is needed. */
  const begin = React.useCallback(
    (folderId: string | null = null) => {
      if (tabsRef.current.length) return;
      const kept = readTabs();
      const list = kept.open.filter((t) => t.quick || t.id === kept.active).map((t) => make({ keeper: null, asleep: t, quick: !!t.quick }));
      const front = list.find((t) => t.asleep!.id === kept.active);
      if (front && folderId === null) return change(list, front.run);
      const fresh = make({ folderId });
      change([...list, fresh], fresh.run);
    },
    [change, make],
  );
  React.useEffect(() => {
    if (slotEl) begin();
  }, [slotEl, begin]);
  // Which research is open survives a reload; what is in it comes from the server.
  const kept = JSON.stringify(tabs.flatMap((t) => (idOf(t) && !closing.has(t.run) ? [{ id: idOf(t)!, title: titleOf(t), ...(t.quick ? { quick: true } : {}) }] : [])));
  const inFront = tabs.find((t) => t.run === active);
  const keptActive = inFront ? idOf(inFront) : null;
  React.useEffect(() => {
    if (tabsRef.current.length) writeTabs({ open: JSON.parse(kept) as OpenTabs["open"], active: keptActive });
  }, [kept, keptActive]);

  const open = React.useCallback(
    (folderId: string | null) => {
      setVisible(true);
      if (!tabsRef.current.length) return begin(folderId);
      const now = tabsRef.current.find((t) => t.run === activeRef.current)!;
      if (now.folderId === folderId) return;
      // The assistant for another folder is another conversation: the one there was, or a new one.
      const same = tabsRef.current.findLast((t) => t.folderId === folderId && !t.asleep);
      if (same) return change(tabsRef.current, same.run);
      const fresh = make({ folderId });
      change([...tabsRef.current.filter((t) => t.run !== now.run || !untouched(now)), fresh], fresh.run);
    },
    [begin, change, make],
  );

  const newTab = React.useCallback(
    (folderId: string | null = null, write = false) => {
      const focus = write ? Date.now() : 0;
      // One that nothing was asked in yet will do.
      const free = tabsRef.current.find((t) => t.folderId === folderId && untouched(t));
      if (free) return change(write ? tabsRef.current.map((t) => (t === free ? { ...t, focus } : t)) : tabsRef.current, free.run);
      const fresh = make({ folderId, focus });
      change([...tabsRef.current, fresh], fresh.run);
    },
    [change, make],
  );

  /** The start page, with all topics. */
  const home = React.useCallback(
    (write = false) => {
      begin();
      newTab(null, write);
    },
    [begin, newTab],
  );

  const openResearch = React.useCallback(
    (id: string, title: string, ask?: string, send?: boolean) => {
      begin();
      const text = ask ? { text: ask, ...(send ? { auto: true, typed: true } : {}) } : null;
      const there = tabsRef.current.find((t) => idOf(t) === id);
      if (there) change(tabsRef.current.map((t) => (t === there && text ? { ...t, ask: text } : t)), there.run);
      else {
        const tab = make({ keeper: null, asleep: { id, title }, ask: text, quick: false });
        // The start page the person came from makes room for it.
        change([...tabsRef.current.filter((t) => t.run !== activeRef.current || !untouched(t)), tab], tab.run);
      }
      // On the page itself the address follows by itself.
      if (!SEARCH_PAGE.test(window.location.pathname)) router.push(`/search/${id}`);
    },
    [begin, change, make, router],
  );

  /* ---------------- the address ---------------- */

  // Each saved conversation has one, so a reload, a bookmark and the browser's Back all lead to it. What is in front
  // decides, and the address follows; only a link or Back changes it the other way round.
  const front = tabs.find((t) => t.run === active);
  const place = front && idOf(front) ? `/search/${idOf(front)}` : "/search";
  /** The address the page and what is in front last agreed on; null while another page is open. */
  const agreed = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!slotEl) agreed.current = null;
    // Until Next has caught up with the last change there is nothing to compare.
    if (!slotEl || !tabs.length || window.location.pathname !== pathname) return;
    const m = SEARCH_PAGE.exec(pathname);
    if (!m) return;
    let arrived = false;
    if (agreed.current !== pathname) {
      arrived = agreed.current === null;
      agreed.current = pathname;
      if (m[1] && pathname !== place) return openResearch(m[1], "your search");
      if (!m[1] && !arrived) return home();
    }
    if (place === pathname) return void (replaces.current = false);
    agreed.current = place;
    // Come back to Re:Search, it opens where it was left, and that is no step of its own.
    if (arrived || replaces.current) window.history.replaceState(null, "", place);
    else window.history.pushState(null, "", place);
    replaces.current = false;
  }, [slotEl, tabs, pathname, place, home, openResearch]);

  /* ---------------- tidying up ---------------- */

  /** When each was last in front. */
  const looked = React.useRef(new Map<number, number>());
  const step = React.useRef(0);
  React.useEffect(() => {
    looked.current.set(active, ++step.current);
    const age = (t: TabInfo) => looked.current.get(t.run) ?? 0;
    const idle = tabs
      .filter((t) => {
        const b = briefs[t.run] ?? QUIET;
        return t.run !== active && idOf(t) && !t.unsaved && !t.ask && !t.follow && !closing.has(t.run) && !b.running && !b.needs && !b.staged && !b.draft;
      })
      .sort((a, b) => age(b) - age(a));
    const rest = [...idle.filter((t) => !t.asleep).slice(AWAKE), ...idle.filter((t) => t.asleep && !t.quick)];
    const old = new Set([...rest.filter((t) => !t.quick), ...idle.filter((t) => t.quick).slice(QUICK_LISTED)].map((t) => t.run));
    const sleepy = new Set(rest.filter((t) => t.quick && !old.has(t.run)).map((t) => t.run));
    if (!old.size && !sleepy.size) return;
    for (const run of [...old, ...sleepy]) forget(run);
    change(tabsRef.current.filter((t) => !old.has(t.run)).map((t) => (sleepy.has(t.run) ? make({ keeper: null, folderId: t.folderId, asleep: { id: idOf(t)!, title: t.keeper?.title ?? "Quick question" }, quick: true }) : t)));
  }, [tabs, active, briefs, closing, change, forget, make]);

  /* ---------------- closing ---------------- */

  // One that was still working goes once it has stopped, so what it had is saved.
  React.useEffect(() => {
    for (const run of closing) {
      if (briefs[run]?.running) continue;
      setClosing((c) => new Set([...c].filter((r) => r !== run)));
      forget(run);
      remove(run);
    }
  }, [closing, briefs, forget, remove]);

  const close = (run: number) => {
    const tab = tabsRef.current.find((t) => t.run === run);
    if (!tab) return;
    const brief = briefOf(run);
    if (brief.running && !window.confirm("The assistant is still working on this. Stop it and close?")) return;
    if (!brief.running && brief.staged && !window.confirm("Changes are waiting for your OK here. Close without making them?")) return;
    if (tab.unsaved && brief.talking && !window.confirm("This search is not saved. Close it and lose it?")) return;
    const { keeper } = tab;
    const id = idOf(tab);
    if (brief.running) {
      talks.current.get(run)?.stop();
      if (run === activeRef.current) {
        newTab();
      }
      setClosing((c) => new Set([...c, run]));
    } else {
      forget(run);
      remove(run);
    }
    if (!id && !keeper?.title) return;
    if (tab.unsaved) return;
    if (tab.quick) {
      return toast("Closed. Quick answers are not listed in your topics", "info", {
        label: "Keep it",
        onClick: () => {
          const kept = keeper?.id ?? id;
          if (kept) keepAsResearch(kept).then(() => toast("Saved in your topics"), (err) => toast(errorMessage(err), "error"));
        },
      });
    }
    toast("Closed. Saved in your topics");
  };

  const dropResearch = React.useCallback(
    (id: string) => {
      const tab = tabsRef.current.find((t) => idOf(t) === id);
      if (!tab) return;
      talks.current.get(tab.run)?.stop();
      forget(tab.run);
      remove(tab.run);
    },
    [forget, remove],
  );

  /* ---------------- what the conversations and the task list ask of the host ---------------- */

  const talkHost = React.useMemo(
    () => ({
      brief: (run: number, brief: Brief) => {
        briefsRef.current = { ...briefsRef.current, [run]: brief };
        setBriefs(briefsRef.current);
      },
      hold: (run: number, handle: TalkHandle | null) => {
        if (handle) talks.current.set(run, handle);
        else talks.current.delete(run);
      },
      hide: () => setVisible(false),
      /** A new conversation: what is saved, or was chosen not to be, stays open; anything else makes way. */
      startNew: (run: number) => {
        const tab = tabsRef.current.find((t) => t.run === run);
        if (tab && !tab.keeper?.id && !tab.unsaved) {
          forget(run);
          const fresh = make({ folderId: tab.folderId });
          return change(tabsRef.current.map((t) => (t.run === run ? fresh : t)), fresh.run);
        }
        newTab(tab?.folderId ?? null);
      },
      branch: async (run: number, key: string, how: Branch) => {
        const keeper = tabsRef.current.find((t) => t.run === run)?.keeper;
        if (!keeper || !(await keeper.saved())) return void toast("This question is not saved yet. Try again in a moment.", "error");
        try {
          const made = await branchResearch(keeper.id!, how === "move" ? { key, move: true } : { key, sources: how });
          const at = tabsRef.current.findIndex((t) => t.run === run);
          if (at < 0) return;
          const list = [...tabsRef.current];
          const { quick } = list[at]!;
          // The question is no longer in this one, so it is opened afresh from what is saved.
          if (how === "move") {
            forget(run);
            list[at] = make({ folderId: list[at]!.folderId, keeper: null, asleep: { id: keeper.id!, title: keeper.title ?? "Research" }, quick });
          }
          const tab = make({ keeper: null, asleep: made, quick });
          list.splice(at + 1, 0, tab);
          change(list, tab.run);
        } catch (err) {
          toast(errorMessage(err), "error");
        }
      },
      save: (run: number, on: boolean) => change(tabsRef.current.map((t) => (t.run === run ? { ...t, unsaved: !on, keeper: on ? new Keeper(null, named, null, t.quick) : null } : t))),
      /** Quick question or research. False when a saved one could not be changed over. */
      setQuick: async (run: number, quick: boolean) => {
        const set = (to: boolean) => change(tabsRef.current.map((t) => (t.run === run ? { ...t, quick: to } : t)));
        set(quick);
        try {
          await tabsRef.current.find((t) => t.run === run)?.keeper?.setQuick(quick);
          return true;
        } catch (err) {
          set(!quick);
          toast(errorMessage(err), "error");
          return false;
        }
      },
    }),
    [change, forget, make, named, newTab, toast],
  );

  const pick = React.useCallback(
    (task: string) => {
      const run = [...talks.current].find(([, t]) => t.runner()?.ran.has(task))?.[0];
      if (run !== undefined) change(tabsRef.current, run);
      return run !== undefined;
    },
    [change],
  );
  const again = React.useCallback(
    (ask: string, research: { id: string; title: string } | null) => {
      if (research) return openResearch(research.id, research.title, ask);
      begin();
      const free = tabsRef.current.find((t) => t.folderId === null && untouched(t));
      const tab = make({ ask: { text: ask } });
      change([...tabsRef.current.filter((t) => t !== free), tab], tab.run);
    },
    [begin, change, make, openResearch],
  );
  /** A request the server has, in the conversation it was asked in, whether that is open or not. */
  const follow = React.useCallback(
    async (id: string) => {
      begin();
      const { research, folderId, quick } = await aboutRun(id);
      const there = research ? tabsRef.current.find((t) => idOf(t) === research.id) : undefined;
      if (there) return change(tabsRef.current.map((t) => (t === there ? { ...t, follow: id } : t)), there.run);
      const tab = make({ folderId, quick, follow: id });
      change([...tabsRef.current.filter((t) => t.run !== activeRef.current || !untouched(t)), tab], tab.run);
    },
    [begin, change, make],
  );
  React.useEffect(() => {
    if (!jobs) return;
    jobs.setDrive({
      follow,
      show: (task) => {
        if (task) pick(task);
        setVisible(true);
        begin();
      },
      pick,
      again,
      hide: () => setVisible(false),
      refresh: () => {
        window.dispatchEvent(new Event("gs:drive-changed"));
        talks.current.forEach((t) => t.refresh());
      },
    });
    return () => jobs.setDrive(null);
  }, [jobs, begin, pick, again, follow]);

  const host = React.useMemo<Host>(() => ({ open, slot: setSlotEl, home, openResearch, dropResearch }), [open, home, openResearch, dropResearch]);

  // In a file opened from Re:Search: the way back to the research, when nothing more pressing is showing.
  const backToSearch = !page && !visible && cameFromSearch && !!briefs[active]?.talking && FILE_PAGE.test(pathname);
  // Lets other corner panels (uploads) sit above the pill instead of under it.
  React.useEffect(() => {
    document.documentElement.toggleAttribute("data-assistant-pill", backToSearch);
  }, [backToSearch]);
  // The box to write in is where the task list's button would be on a phone.
  React.useEffect(() => {
    document.documentElement.toggleAttribute("data-search-page", page);
  }, [page]);

  const list = JSON.stringify(
    tabs
      // One nothing was asked in is the start page.
      .filter((t) => !closing.has(t.run) && !untouched(t))
      .map((t) => {
        const b = briefs[t.run] ?? QUIET;
        return { run: t.run, id: idOf(t), title: titleOf(t), unsaved: t.unsaved, quick: t.quick, state: b.running ? "running" : b.needs ? "needs" : null };
      }),
  );
  const closeNow = React.useRef(close);
  closeNow.current = close;
  const openTalks = React.useMemo<OpenTalks>(
    () => ({
      list: JSON.parse(list) as OpenTalks["list"],
      front: active,
      go: (run) => {
        change(tabsRef.current, run);
        if (!SEARCH_PAGE.test(window.location.pathname)) router.push("/search");
      },
      close: (run) => closeNow.current(run),
    }),
    [list, active, change, router],
  );

  return (
    <HostContext.Provider value={host}>
      <OpenContext.Provider value={openTalks}>
      {children}
      {tabs.length > 0 && (
        // One element in one place for both looks, so the conversation is the same one on Re:Search and in Drive.
        <div
          className={page ? "no-print fixed z-10 flex flex-col" : cn("gs-float no-print fixed inset-y-0 right-0 z-30 flex", !shown.present && "hidden")}
          style={page ? rect! : undefined}
          data-state={page ? undefined : shown.state}
        >
          {front?.asleep && (
            <div className={cn("flex flex-1 items-center justify-center bg-bg text-sm text-muted", !page && "w-[22rem] border-l border-border")} role="status">
              <span className="gs-shimmer font-medium">Opening {front.asleep.title}</span>
            </div>
          )}
          {tabs.map((t) => (t.asleep ? null : <Talk key={t.run} tab={t} front={t.run === active} page={page} shown={t.run === active && (page || visible)} host={talkHost} />))}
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
      </OpenContext.Provider>
    </HostContext.Provider>
  );
}
