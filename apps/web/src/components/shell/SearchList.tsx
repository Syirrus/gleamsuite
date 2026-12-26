"use client";
import * as React from "react";
import Link from "next/link";
import { EyeOff, X, Zap } from "lucide-react";
import { cn } from "@gleamsuite/ui";
import { useAssistant, useOpenTalks, type OpenTalk } from "@/components/assistant/context";
import { stateOf } from "@/components/research/OpenNow";
import { useResearch } from "@/components/research/RecentResearch";

/** So many at most, without counting what is worked on. */
const FEW = 6;

interface Row {
  key: string;
  id: string | null;
  title: string;
  talk: OpenTalk | null;
}

/**
 * Under Re:Search in the menu: what is open and in no list of topics, then the latest topics. A dot says that one is
 * worked on, or waits for the person.
 */
export function SearchList({ pathname, onCount }: { pathname: string; onCount: (shown: number) => void }) {
  const { list: topics } = useResearch();
  const { list, front, go, close } = useOpenTalks();
  const { openResearch } = useAssistant();
  const talkOf = (id: string) => list.find((t) => t.id === id) ?? null;
  const known = new Set(topics?.map((r) => r.id));
  const own: Row[] = list.filter((t) => !t.id || !known.has(t.id)).map((t) => ({ key: t.id ?? `run-${t.run}`, id: t.unsaved ? null : t.id, title: t.title, talk: t }));
  const rest: Row[] = (topics ?? []).map((r) => ({ key: r.id, id: r.id, title: r.title, talk: talkOf(r.id) }));
  // What is in front, and what is worked on, is listed however long ago it began.
  const room = Math.max(2, FEW - own.length);
  const rows = [...own, ...rest.filter((r, i) => i < room || r.talk?.state || r.talk?.run === front)];
  const shown = topics ? Math.min(rows.length, FEW) : 0;
  React.useEffect(() => {
    onCount(shown);
    return () => onCount(0);
  }, [shown, onCount]);
  if (!shown) return null;
  const atSearch = pathname.startsWith("/search");
  return (
    <ul aria-label="Latest searches" className="mb-1 ml-[1.35rem] max-h-[15.25rem] shrink-0 space-y-0.5 overflow-y-auto border-l border-border pl-2.5 [scrollbar-width:thin]">
      {rows.map(({ key, id, title, talk }) => {
        const here = atSearch && talk?.run === front;
        const state = talk && stateOf(talk);
        const loose = talk && (talk.quick || talk.unsaved);
        const look = cn("flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] focus-visible:outline-2 focus-visible:outline-accent", here ? "font-medium text-text" : "text-muted group-hover:text-text");
        const inside = (
          <>
            {state && (
              <span className={cn("size-1.5 shrink-0 rounded-full", talk.state === "needs" ? "bg-amber-500" : "gs-pulse bg-accent")}>
                <span className="sr-only">{state}</span>
              </span>
            )}
            {!state && talk?.unsaved && <EyeOff size={12} className="shrink-0" aria-label="Not saved" />}
            {!state && talk?.quick && !talk.unsaved && <Zap size={12} className="shrink-0" aria-label="Quick question" />}
            <span className="truncate">{title}</span>
          </>
        );
        return (
          <li key={key} className={cn("group flex items-center rounded-md transition-colors", here ? "bg-surface-2" : "hover:bg-surface-2")}>
            {id ? (
              <Link
                href={`/search/${id}`}
                prefetch={false}
                title={title}
                aria-current={here ? "page" : undefined}
                className={look}
                onClick={(e) => {
                  // A new tab or window of the browser is its own affair; here nothing has to be loaded.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  openResearch(id, title);
                }}
              >
                {inside}
              </Link>
            ) : (
              <button type="button" title={title} aria-current={here ? "page" : undefined} className={look} onClick={() => talk && go(talk.run)}>
                {inside}
              </button>
            )}
            {loose && (
              <button type="button" aria-label={`Close "${title}"`} title="Close" onClick={() => close(talk.run)} className="mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity hover:text-text focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                <X size={13} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
