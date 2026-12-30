"use client";
import * as React from "react";
import { Bell, BellOff, Check, ChevronDown, ListChecks, Pause, Square, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { fileHref, pastChange, type AIContextGauge, type AIHeldReason } from "@gleamsuite/core";
import { cn, useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { ACTIVE, FINISHED, NEEDS_YOU, useTasks, type TaskRow } from "@/lib/jobs";
import { carriesOn, useSwipe } from "@/components/app/gestures";
import { Slide, type Part } from "@/lib/motion";
import { ago } from "@/components/assistant/recentSearches";
import { useJobs } from "./JobsHost";
import { UndoTask } from "./UndoTask";
import { FlipNumber } from "@/components/editor/FlipNumber";

/*
 * The task list: what the assistant is doing for the person, everywhere. In the sidebar under Trash on a wide
 * screen; elsewhere a pill in the corner that opens the same list. Each task is one line with a status dot; a tap
 * opens what it is doing, how fast and how much of the model it takes, and the buttons to act on it.
 *
 * A finished task is a record: what was asked, what it changed, and Undo for those changes. Finished tasks fold into
 * one line; only those that ended while the person was elsewhere stay in view, until they were opened.
 */

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k` : String(Math.round(n)));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const WORD: Record<TaskRow["status"], string> = {
  queued: "Waiting for room",
  running: "Working",
  asking: "Needs your answer",
  review: "Ready to review",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  paused: "Paused",
};

/** The status at a glance: a pulsing light while it works, amber when it needs the person. */
export function StatusDot({ status, className }: { status: TaskRow["status"]; className?: string }) {
  const base = "relative inline-flex size-2.5 shrink-0 items-center justify-center rounded-full";
  if (status === "running") return <span aria-hidden className={cn(base, "bg-accent gs-pulse", className)} />;
  if (status === "queued") return <span aria-hidden className={cn(base, "border-[1.5px] border-muted", className)} />;
  if (status === "asking" || status === "review") return <span aria-hidden className={cn(base, "bg-amber-500 ring-[3px] ring-amber-500/25", className)} />;
  if (status === "paused") return <span aria-hidden className={cn(base, "border-2 border-amber-500", className)} />;
  if (status === "done") return <Check aria-hidden size={13} strokeWidth={3} className={cn("shrink-0 text-accent", className)} />;
  if (status === "failed") return <X aria-hidden size={13} strokeWidth={3} className={cn("shrink-0 text-danger", className)} />;
  return <span aria-hidden className={cn(base, "bg-muted/50", className)} />;
}

/** Context in use against what is allowed, as a thin bar with its numbers. */
function Gauge({ label, gauge, title }: { label: string; gauge: AIContextGauge; title: string }) {
  const pct = gauge.limit ? Math.min(100, (gauge.used / gauge.limit) * 100) : 0;
  return (
    <div title={title}>
      <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums">
          {gauge.limit ? `${compact(gauge.used)} / ${compact(gauge.limit)}` : `${compact(gauge.used)} in use`}
          {gauge.queued ? ` · ${gauge.queued} waiting` : ""}
        </span>
      </div>
      {gauge.limit ? (
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
          <div className={cn("h-full rounded-full transition-[width] duration-500", pct > 90 ? "bg-amber-500" : "bg-accent")} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

/** Why changes wait for review although auto-apply is on. */
const HELD: Record<AIHeldReason, string> = {
  web: "Auto-apply is on, but this waits for you: it is based on a web search, so a person checks it first.",
  always: "Auto-apply is on, but this waits for you: new files and changes in Drive are always checked by a person first.",
};

/** How a task ended, in a few words: what it changed, or that it only answered. */
function ending(row: TaskRow): string {
  const o = row.outcome;
  if (o?.undo === "done") return "Undone";
  if (o?.file && o.count === 1) return `Created “${o.file.name}”`;
  if (o && row.status === "done") return o.count === 1 && o.did[0] ? pastChange(o.did[0]) : `Made ${o.count} changes`;
  return WORD[row.status];
}

/** Changes listed on an opened task before "and 3 more". */
const DID_SHOWN = 5;

function TaskItem({ row, open, onToggle }: { row: TaskRow; open: boolean; onToggle: () => void }) {
  const jobs = useJobs();
  const router = useRouter();
  const toast = useToast();
  const [answer, setAnswer] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const act = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const live = row.live;
  const going = row.status === "running" || row.status === "queued";
  const room = live.window ?? null;
  const pct = room ? Math.min(100, (row.context / room) * 100) : 0;
  const elsewhere = !row.local && !!row.holder && !row.run;
  const when = going && live.seconds ? clock(live.seconds) : ago(new Date(row.updatedAt).getTime());
  const state = going ? (live.phase || WORD[row.status]) : row.status === "review" && live.staged ? `${live.staged} ${live.staged === 1 ? "change" : "changes"} to review` : ending(row);
  // Where it was asked, unless the line already says what became of it in Drive: the sidebar has little room.
  const sub = row.module === "drive" && (row.status === "review" || row.outcome) ? state : `${row.title} · ${state}`;
  const finished = FINISHED.includes(row.status);
  const { outcome } = row;
  const made = outcome?.undo === "done" ? null : outcome?.file;
  const canResume = !row.local && row.resumable && row.module !== "drive" && (row.status === "paused" || (elsewhere && row.status !== "done" && row.status !== "failed"));
  const ask = row.status === "asking" ? live.question : null;
  const send = (text: string) => act(async () => {
    if (!jobs || !text.trim()) return;
    await jobs.answer(row, text.trim());
    setAnswer("");
  });

  return (
    <li className={cn("rounded-lg transition-colors", open ? "bg-surface-2/70" : "hover:bg-surface-2/60")}>
      <button
        type="button"
        onClick={(e) => {
          const item = e.currentTarget.parentElement;
          // Once it has unfolded, all of it is brought into the list's visible part.
          if (!open) setTimeout(() => item?.scrollIntoView({ block: "nearest" }), 300);
          onToggle();
        }}
        aria-expanded={open}
        className="flex w-full items-start gap-2.5 px-2.5 py-2 text-left"
      >
        <span className="flex h-4 shrink-0 items-center">
          <StatusDot status={row.status} className={row.status === "done" && row.seen ? "text-muted" : undefined} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("break-words text-[13px] font-medium leading-[1.3]", open ? "line-clamp-6" : "line-clamp-2")}>{row.request || row.title}</span>
          <span className="mt-0.5 flex items-baseline gap-2 text-[11px] leading-tight">
            <span className={cn("min-w-0 flex-1 truncate", NEEDS_YOU.includes(row.status) || row.status === "paused" ? "text-amber-700 dark:text-amber-400" : "text-muted")}>{sub}</span>
            <span className="shrink-0 tabular-nums text-muted">{when}</span>
          </span>
        </span>
      </button>
      <div className={cn("gs-collapse", open && "gs-open")}>
        <div>
          <div className="space-y-2.5 px-2.5 pb-2.5 pl-7 text-xs">
            {outcome && (
              <ul className={cn("space-y-1", outcome.undo === "done" && "text-muted line-through")}>
                {outcome.did.slice(0, DID_SHOWN).map((d, i) => (
                  <li key={i} className="flex gap-1.5">
                    <Check aria-hidden size={11} strokeWidth={2.5} className="mt-[3px] shrink-0 text-muted" />
                    <span className="line-clamp-3 min-w-0 break-words">{pastChange(d)}</span>
                  </li>
                ))}
                {outcome.count > DID_SHOWN && <li className="pl-[17px] text-muted">and {outcome.count - DID_SHOWN} more</li>}
              </ul>
            )}
            {row.status === "done" && !outcome && <p className="text-muted">It answered and changed nothing.</p>}
            {!finished && (going || live.rate || row.context > 0) && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 whitespace-nowrap tabular-nums text-muted">
                  {live.rate ? (
                    <span className="inline-flex shrink-0 items-center gap-1" title="How fast the model writes, in tokens per second">
                      <FlipNumber value={live.rate} />
                      <span className="text-[10px] tracking-wide">tok/s</span>
                      <span className="sr-only">{Math.round(live.rate)} tokens per second</span>
                    </span>
                  ) : (
                    <span>{going ? "–" : ""}</span>
                  )}
                  <span className="min-w-0 truncate" title="How much of the model's context this task fills">
                    {compact(row.context)}
                    {room ? ` / ${compact(room)}` : ""} context
                  </span>
                </div>
                {room ? (
                  <div className="h-1 overflow-hidden rounded-full bg-border/60">
                    <div className="h-full rounded-full bg-accent/70 transition-[width] duration-500" style={{ width: `${pct}%` }} />
                  </div>
                ) : null}
              </div>
            )}
            {going && live.thought && (
              <p className="flex gap-1.5 text-muted">
                <span className="mt-[5px] size-1.5 shrink-0 rounded-full bg-accent gs-pulse" />
                <span key={live.thought} className="gs-tick line-clamp-2 italic">{live.thought}</span>
              </p>
            )}
            {going && row.run && <p className="text-muted">The server works on this. You can close GleamSuite and come back later.</p>}
            {elsewhere && <p className="text-muted">Running in another tab or on another device.</p>}
            {row.status === "review" && live.held && <p className="text-muted">{HELD[live.held]}</p>}
            {row.status === "paused" && <p className="text-muted">The tab that ran this closed. {row.resumable && row.module !== "drive" ? "Resume carries on from the last step it finished." : row.title === "Re:Search" ? "Open brings the question back, ready to ask again." : "Ask the assistant again to carry on."}</p>}
            {ask && (
              <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2">
                <p className="whitespace-pre-wrap text-[13px] text-text">{ask.text}</p>
                {ask.options.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {ask.options.map((o) => (
                      <button key={o} type="button" disabled={busy} onClick={() => void send(o)} className="rounded-full border border-border bg-surface px-2.5 py-1 text-xs hover:border-accent/60 disabled:opacity-50">
                        {o}
                      </button>
                    ))}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(answer);
                  }}
                  className="flex gap-1"
                >
                  <input
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Your answer"
                    aria-label="Your answer"
                    className="min-w-0 flex-1 rounded-md border border-border bg-surface px-2 py-1 text-xs focus:border-accent focus:outline-none"
                  />
                  <button type="submit" disabled={busy || !answer.trim()} className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-fg disabled:opacity-50">
                    Send
                  </button>
                </form>
              </div>
            )}
            <UndoTask id={row.id}>
              {made ? (
                <Action onClick={() => router.push(fileHref(made))}>Open {made.kind === "doc" ? "document" : made.kind === "sheet" ? "spreadsheet" : "presentation"}</Action>
              ) : (
                (row.href || row.module === "drive") && <Action onClick={() => jobs?.open(row)}>{row.status === "review" ? "Review" : "Open"}</Action>
              )}
              {going && !row.status.startsWith("paused") && (
                <Action disabled={busy} onClick={() => void act(() => jobs?.stop(row))}>
                  <Square size={10} /> Stop
                </Action>
              )}
              {canResume && (
                <Action primary disabled={busy} onClick={() => void act(() => jobs?.resume(row))}>
                  {elsewhere ? "Take over" : "Resume"}
                </Action>
              )}
              {!going && !(row.local && NEEDS_YOU.includes(row.status)) && (
                <Action disabled={busy} onClick={() => void act(() => jobs?.dismiss(row))}>
                  {finished ? "Remove" : "Dismiss"}
                </Action>
              )}
            </UndoTask>
          </div>
        </div>
      </div>
    </li>
  );
}

function Action({ children, onClick, disabled, primary }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium disabled:opacity-50",
        primary ? "bg-accent text-accent-fg hover:opacity-90" : "border border-border bg-surface hover:border-accent/50",
      )}
    >
      {children}
    </button>
  );
}

/** The list itself, the same in the sidebar and in the pill's sheet. */
function TaskListBody({ rows }: { rows: TaskRow[] }) {
  const jobs = useJobs();
  const toast = useToast();
  const { list } = useTasks();
  // Until the person opens or folds a task, the first one waiting on them is open, so its question shows at once.
  const [picked, setPicked] = React.useState<string | null | undefined>(undefined);
  const waiting = rows.find((r) => NEEDS_YOU.includes(r.status))?.id ?? null;
  React.useEffect(() => setPicked(undefined), [waiting]);
  const openId = picked === undefined ? waiting : picked;
  const [all, setAll] = React.useState(false);
  const active = rows.filter((r) => ACTIVE.includes(r.status));
  const finished = rows.filter((r) => FINISHED.includes(r.status));
  // An opened task stays where it is until it is closed again: only then does it count as seen and fold away.
  const shown = all ? finished : finished.filter((r) => !r.seen || r.id === openId);
  const pick = (id: string) => {
    if (openId && finished.some((r) => r.id === openId)) jobs?.seen([openId]);
    setPicked(openId === id ? null : id);
  };
  const items = (of: TaskRow[]) => (
    <ul className="space-y-0.5">
      {of.map((r) => (
        <TaskItem key={r.id} row={r} open={openId === r.id} onToggle={() => pick(r.id)} />
      ))}
    </ul>
  );
  return (
    <div className="space-y-2">
      {list && (list.bucket.running > 0 || list.bucket.queued > 0 || list.pool) && (
        <div className="space-y-1.5 px-2.5">
          <Gauge label="Your context" gauge={list.bucket} title="How much of the model your running tasks take, out of what you are allowed" />
          {list.pool && <Gauge label="Server" gauge={list.pool} title="How much of the model everyone's running tasks take, out of the server's pool" />}
        </div>
      )}
      {rows.length === 0 && <p className="px-2.5 py-1 text-xs text-muted">Nothing running. Ask the assistant for something long and carry on; it shows up here.</p>}
      {active.length > 0 && items(active)}
      {finished.length > 0 && (
        <section aria-label="Finished tasks">
          <div className="flex items-center pr-1 text-xs font-medium text-muted">
            <button
              type="button"
              onClick={() => setAll(!all)}
              aria-expanded={all}
              title="What the assistant has done in the last 7 days"
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left hover:text-text"
            >
              <ChevronDown size={13} className={cn("shrink-0 transition-transform duration-200", !all && "-rotate-90")} />
              Finished <span className="tabular-nums">{finished.length}</span>
            </button>
            <button
              type="button"
              onClick={() => void jobs?.clear(finished).catch((err) => toast(errorMessage(err), "error"))}
              title="Takes finished tasks off this list. Your files and searches stay as they are."
              className="rounded-md px-2 py-1.5 hover:bg-surface-2 hover:text-text"
            >
              Clear
            </button>
          </div>
          {shown.length > 0 && items(shown)}
        </section>
      )}
    </div>
  );
}

/** Active first (those that need the person at the very top), then the rest, newest first. */
function ordered(rows: TaskRow[]): TaskRow[] {
  const rank = (r: TaskRow) => (NEEDS_YOU.includes(r.status) ? 0 : r.status === "running" || r.status === "queued" ? 1 : r.status === "paused" ? 2 : 3);
  return [...rows].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
}

/** How many of these tasks are going, and how many wait on the person. */
function counts(list: TaskRow[]) {
  return {
    needs: list.filter((r) => NEEDS_YOU.includes(r.status)).length,
    working: list.filter((r) => r.status === "running" || r.status === "queued").length,
    active: list.filter((r) => ACTIVE.includes(r.status)).length,
  };
}

/**
 * The tasks in order, with counts for all of them and for those away from the screen. A task whose panel is on screen
 * is in front of the person already, so it calls for no attention: no pill, no badge, no list opening for it.
 */
function useSummary() {
  const { rows, inView } = useTasks();
  const sorted = React.useMemo(() => ordered(rows), [rows]);
  const away = sorted.filter((r) => !inView.has(r.id));
  return { rows: sorted, all: counts(sorted), away: { ...counts(away), first: away[0] } };
}

function NotifyToggle() {
  const jobs = useJobs();
  if (!jobs || typeof window === "undefined" || !("Notification" in window)) return null;
  const on = jobs.notify.on;
  return (
    <button
      type="button"
      onClick={jobs.notify.toggle}
      aria-pressed={on}
      title={on ? "Notifications on: you are told when a task needs you" : "Tell me when a task needs me, even when this tab is in the background"}
      className={cn("flex size-7 items-center justify-center rounded-md hover:bg-surface-2", on ? "text-accent" : "text-muted")}
    >
      {on ? <Bell size={14} /> : <BellOff size={14} />}
    </button>
  );
}

const OPEN_KEY = "gleamsuite.tasks.open";

/** The sidebar's Tasks, under Trash: one line that opens into the list. */
export function TasksSection() {
  const { rows, all, away } = useSummary();
  const { working, active } = all;
  const { needs } = away;
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    try {
      setOpen(localStorage.getItem(OPEN_KEY) === "1");
    } catch {
      /* starts folded */
    }
  }, []);
  // With the list on screen in the sidebar, the corner pill is not needed there.
  React.useEffect(() => {
    document.documentElement.setAttribute("data-tasks-sidebar", "");
    return () => document.documentElement.removeAttribute("data-tasks-sidebar");
  }, []);
  // Something new that needs the person opens the list.
  const prevNeeds = React.useRef(needs);
  React.useEffect(() => {
    if (needs > prevNeeds.current) setOpen(true);
    prevNeeds.current = needs;
  }, [needs]);
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(OPEN_KEY, o ? "0" : "1");
      } catch {
        /* not kept */
      }
      return !o;
    });
  };
  return (
    <div className="mt-1 border-t border-border/70 pt-1">
      <div className="flex items-center">
        <button type="button" onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-text hover:bg-surface-2">
          <ListChecks size={17} />
          <span className="flex-1 text-left">Tasks</span>
          {needs > 0 ? (
            <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold leading-[18px] text-white">{needs}</span>
          ) : working > 0 ? (
            <span className="flex items-center gap-1.5 text-[11px] tabular-nums text-muted">
              <span className="size-2 rounded-full bg-accent gs-pulse" /> {working}
            </span>
          ) : active > 0 ? (
            <span className="text-[11px] tabular-nums text-muted">{active}</span>
          ) : null}
          <ChevronDown size={14} className={cn("shrink-0 text-muted transition-transform duration-200", open && "rotate-180")} />
        </button>
        {open && <NotifyToggle />}
      </div>
      <div className={cn("gs-collapse", open && "gs-open")}>
        <div>
          {/* The places above it and the storage below stay in sight on a low window. */}
          <div className="max-h-[min(45vh,max(6rem,calc(100dvh-29rem-var(--gs-more-places,0rem))))] overflow-y-auto pb-1 pt-1">
            <TaskListBody rows={rows} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Where there is no sidebar (a file, or a phone): a pill in the corner while tasks are going or waiting, opening the
 * list as a sheet from the bottom on a phone and as a card above the pill on a wide screen.
 */
export function TasksPill() {
  // The app on the phone shows in its chats what is going on.
  return /^\/m(\/|$)|^\/slides\/[^/]+\/present$/.test(usePathname()) ? null : <Pill />;
}

/** The list on top of a page. On a phone it comes from below, and can be pulled down again. */
function TaskCard({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const veil = React.useRef<HTMLButtonElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const [slide] = React.useState(() => new Slide(0));
  React.useEffect(() => () => slide.rest(), [slide]);
  const parts = (): Part[] => [
    { el: box.current!, pose: (at) => ({ transform: `translateY(${at * 104}%)` }) },
    { el: veil.current!, pose: (at) => ({ opacity: String(1 - at) }) },
  ];
  useSwipe(box, "y", (direction) => {
    const el = box.current!;
    if (direction < 0 || el.scrollTop > 0 || window.matchMedia("(min-width: 48rem)").matches) return null;
    const size = el.offsetHeight;
    // The way it came in would hold it at its place.
    el.style.animation = "none";
    const from = slide.hold(parts());
    return {
      move: (by) => slide.move(from + by / size),
      end: (by, speed) => {
        const away = carriesOn(by, speed, size);
        slide.go(parts(), away ? 1 : 0, { speed: (speed * 1000) / size, then: () => (away ? onClose() : slide.rest(0)) });
      },
    };
  });
  return (
    <>
      <button ref={veil} type="button" aria-label="Close the task list" onClick={onClose} className="fixed inset-0 z-40 bg-black/20 md:bg-transparent" />
      <div
        ref={box}
        role="dialog"
        aria-label="Tasks"
        className="gs-glass gs-rise gs-pill-card fixed inset-x-0 bottom-0 z-50 max-h-[75dvh] overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-surface p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-2xl md:inset-x-auto md:bottom-16 md:right-4 md:w-[22rem] md:rounded-2xl"
      >
        <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-border md:hidden" />
        {children}
      </div>
    </>
  );
}

function Pill() {
  const {
    rows,
    away: { first, needs, working, active },
  } = useSummary();
  const [open, setOpen] = React.useState(false);
  const shown = active > 0 || open;
  React.useEffect(() => {
    document.documentElement.toggleAttribute("data-tasks-pill", shown);
    return () => document.documentElement.removeAttribute("data-tasks-pill");
  }, [shown]);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onTask = () => setOpen(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("gs:task-open", onTask);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("gs:task-open", onTask);
    };
  }, [open]);
  if (!shown) return null;
  const label = needs > 0 ? (needs === 1 ? "A task needs you" : `${needs} tasks need you`) : working > 0 ? (working === 1 ? (first?.title ?? "1 task") : `${working} tasks working`) : active === 1 ? "1 task" : `${active} tasks`;
  return (
    <div className="gs-tasks-pill no-print" data-needs={needs > 0 || open ? "" : undefined}>
      {open && (
        <TaskCard onClose={() => setOpen(false)}>
          <div className="flex items-center gap-2 px-2.5 py-1.5">
            <ListChecks size={16} />
            <h2 className="flex-1 text-sm font-semibold">Tasks</h2>
            <NotifyToggle />
            <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2">
              <X size={14} />
            </button>
          </div>
          <TaskListBody rows={rows} />
        </TaskCard>
      )}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className={cn(
          "gs-glass gs-rise gs-pill-spot fixed right-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-full border bg-surface py-1.5 pl-3 pr-3.5 text-sm shadow-lg",
          needs > 0 ? "border-amber-500" : "border-border",
        )}
      >
        {needs > 0 ? <StatusDot status="asking" /> : working > 0 ? <StatusDot status="running" /> : <Pause size={12} className="shrink-0 text-muted" />}
        <span className="gs-pill-label truncate font-medium">{label}</span>
        <span className="gs-pill-count font-medium tabular-nums" aria-hidden>
          {needs || active}
        </span>
        {first && working > 0 && !needs && first.live.seconds ? <span className="shrink-0 tabular-nums text-muted">{clock(first.live.seconds)}</span> : null}
      </button>
    </div>
  );
}
