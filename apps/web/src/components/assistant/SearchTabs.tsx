"use client";
import * as React from "react";
import { BookSearch, EyeOff, Plus, X, Zap } from "lucide-react";
import { cn } from "@gleamsuite/ui";

export interface TabLook {
  run: number;
  title: string;
  /** Nothing of it is saved. */
  unsaved: boolean;
  /** Working, or waiting for the person. */
  state: "running" | "needs" | null;
  canRename: boolean;
  /** A quick question, not one of the topics. */
  quick: boolean;
}

/** One subject per tab. A double click renames it. */
export function SearchTabs({ tabs, active, home, onPick, onClose, onHome, onRename }: {
  tabs: TabLook[];
  active: number;
  onPick: (run: number) => void;
  onClose: (run: number) => void;
  /** The search box and the topics are in front. */
  home: boolean;
  onHome: () => void;
  onRename: (run: number, title: string) => void;
}) {
  const [renaming, setRenaming] = React.useState<number | null>(null);
  const bar = React.useRef<HTMLUListElement>(null);
  // The tab in front is always in sight, also after it was opened from somewhere else.
  React.useEffect(() => {
    bar.current?.querySelector('[data-front="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, tabs.length]);
  return (
    <nav aria-label="Open searches" className="gs-glass flex shrink-0 items-center gap-1 border-b border-border bg-surface px-2 py-1.5">
      <button
        type="button"
        aria-current={home ? "page" : undefined}
        title="The search box and all your topics"
        onClick={onHome}
        className={cn("flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent", home ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface-2 hover:text-text")}
      >
        <BookSearch size={15} className="shrink-0" /> Topics
      </button>
      <span aria-hidden className="h-5 w-px shrink-0 bg-border" />
      <ul ref={bar} className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
        {tabs.map((t) => {
          const front = t.run === active;
          return (
            <li key={t.run} data-front={front} className={cn("group flex h-9 shrink-0 items-center rounded-lg text-sm transition-colors", front ? "bg-accent/10 text-accent" : "text-muted hover:bg-surface-2 hover:text-text")}>
              {renaming === t.run ? (
                <input
                  autoFocus
                  defaultValue={t.title}
                  maxLength={160}
                  aria-label="Name of this research"
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => {
                    const name = e.currentTarget.value.replace(/\s+/g, " ").trim();
                    setRenaming(null);
                    if (name && name !== t.title) onRename(t.run, name);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = t.title;
                      e.currentTarget.blur();
                    }
                  }}
                  className="mx-1 h-7 w-48 rounded-md border border-accent bg-surface px-2 text-sm text-text focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  aria-current={front ? "page" : undefined}
                  title={t.canRename ? `${t.title}\nDouble-click to rename` : t.title}
                  onClick={() => onPick(t.run)}
                  onDoubleClick={() => t.canRename && setRenaming(t.run)}
                  className="flex h-full min-w-0 items-center gap-2 rounded-lg pl-3 pr-1 font-medium focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {t.state && (
                    <span className={cn("size-1.5 shrink-0 rounded-full", t.state === "needs" ? "bg-amber-500" : "gs-pulse bg-accent")}>
                      <span className="sr-only">{t.state === "needs" ? "Waits for you" : "Working"}</span>
                    </span>
                  )}
                  {t.quick && !t.unsaved && <Zap size={12} className="shrink-0 opacity-70" aria-label="Quick question" />}
                  {t.unsaved && <EyeOff size={13} className="shrink-0" aria-label="Not saved" />}
                  <span className="max-w-44 truncate max-md:max-w-32">{t.title}</span>
                </button>
              )}
              <button
                type="button"
                aria-label={`Close "${t.title}"`}
                title="Close"
                onClick={() => onClose(t.run)}
                className={cn("mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted transition-opacity hover:bg-surface-2 hover:text-text focus-visible:opacity-100 pointer-coarse:opacity-100", !front && "opacity-0 group-hover:opacity-100")}
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={onHome} className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent", home && "hidden")}>
        <Plus size={15} /> New
      </button>
    </nav>
  );
}
