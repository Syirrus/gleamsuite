"use client";
import * as React from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import { shortWhen } from "@gleamsuite/core";
import { RESEARCH_CHANGED, listResearch } from "@/lib/research";
import { Composer } from "./Composer";
import { useApp } from "./context";
import { useKept } from "./kept";
import { nav } from "./nav";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { Slip, useSlips } from "./slip";

let draft = "";

/** The topics, and a box to look into something new. */
export function ResearchScreen() {
  const app = useApp();
  const { data: list, error: failed, reload: load } = useKept("research", listResearch);
  React.useEffect(() => {
    window.addEventListener(RESEARCH_CHANGED, load);
    return () => window.removeEventListener(RESEARCH_CHANGED, load);
  }, [load]);
  const box = React.useRef<HTMLDivElement>(null);
  const { gone, remove } = useSlips(box, list?.research.map((r) => r.id) ?? []);
  const topics = list?.research.filter((r) => !gone.has(r.id)) ?? [];
  const searches = !app.status || (app.status.webSearch && !app.status.simple);
  return (
    <>
      <ScreenBar big="Re:Search" />
      <div ref={box} data-slips className="app-scroll">
        <h1 className="app-big">
          <span className="text-accent">Re:</span>Search
        </h1>
        {!!failed && !list ? (
          <Failed what="Your topics" again={load} />
        ) : !list ? (
          <ListGhost />
        ) : topics.length ? (
          <ul className="app-list app-column">
            {topics.map((r) => (
              <Slip key={r.id} as="li" id={r.id} title={r.title} onRemove={remove}>
                <button type="button" className="app-row" onClick={() => nav.chat(r.id)}>
                  <i className="app-kind">
                    <BookOpen size={21} strokeWidth={1.75} />
                  </i>
                  <span>
                    <b>{r.title}</b>
                    <small>
                      {r.sources ? `${r.sources} ${r.sources === 1 ? "source" : "sources"} · ` : ""}
                      {shortWhen(r.updatedAt)}
                    </small>
                  </span>
                  <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
                </button>
              </Slip>
            ))}
          </ul>
        ) : (
          <p className="app-hint px-[22px]">{list.on ? "What you look into is kept here as a topic, with its sources, until you delete it." : "Topics are not kept in this workspace. An answer stays for a day."}</p>
        )}
      </div>
      <footer className="app-dock">
        {searches ? (
          <Composer placeholder="What do you want to find out?" draft={{ get: () => draft, set: (t) => (draft = t) }} disabled={!app.status} onSend={(text) => app.begin(text, { research: true })} />
        ) : (
          <p className="app-line">Web search is not set up here, so there is nothing to look things up with. An admin can connect it in Settings › AI.</p>
        )}
      </footer>
    </>
  );
}
