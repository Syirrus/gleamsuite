"use client";
import * as React from "react";
import { Ellipsis, MessageSquare, Plus, Server } from "lucide-react";
import { SYS_ADMIN, addonChoiceOf, chosenServers, shortWhen, type AddonChoice, type AddonServer, type ChatInfo } from "@gleamsuite/core";
import { useServers, wayTo } from "@/lib/addons";
import { api } from "@/lib/api";
import { RESEARCH_CHANGED } from "@/lib/research";
import { AddServer } from "./AddServer";
import type { Chat } from "./chat";
import { Composer } from "./Composer";
import { useApp, useWebSwitch } from "./context";
import { Documentation, SavedResearch } from "./Documentation";
import { useKept } from "./kept";
import { ManageServer } from "./ManageServer";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { useAlong } from "./PlusSheet";
import { useServerPick } from "./ServerPick";
import { Skills } from "./Skills";
import { Slip, useSlips } from "./slip";

interface Chats {
  chats: ChatInfo[];
  next: string | null;
}
const fetchChats = (before?: string) => api<Chats>(`/chats?addon=${SYS_ADMIN}${before ? `&before=${encodeURIComponent(before)}` : ""}`, { prompt: true });
/** What the checks found there, without what the person ignores. */
const wrong = (s: AddonServer) => s.watch?.problems.filter((p) => !p.ignored) ?? [];
/** So many are listed at first. */
const FIRST = 6;

let draft = "";
const going: Pick<Chat, "attached"> = { attached: [] };
/** The server chosen for the next question; undefined while nobody chose. */
let picked: AddonChoice | undefined;

/** The start of Sys:Admin: the servers, what was asked, and a box to ask. */
export function ServersScreen() {
  const app = useApp();
  const { servers, error, load } = useServers();
  const chats = useKept("servers:chats", fetchChats);
  const [more, setMore] = React.useState<Chats | null>(null);
  const [all, setAll] = React.useState(false);
  const [adding, setAdding] = React.useState<AddonServer | true | null>(null);
  const [managing, setManaging] = React.useState<{ server: AddonServer; removing?: boolean } | null>(null);
  const box = React.useRef<HTMLDivElement>(null);
  // Its key would be gone for good, so a swipe only asks.
  const { remove } = useSlips(box, servers?.map((s) => s.id) ?? [], {
    ask: (id) => {
      const server = servers?.find((s) => s.id === id);
      if (server) setManaging({ server, removing: true });
    },
  });
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const web = useWebSwitch(app.status);
  const along = useAlong(going);
  const { reload } = chats;
  React.useEffect(() => {
    window.addEventListener(RESEARCH_CHANGED, reload);
    return () => window.removeEventListener(RESEARCH_CHANGED, reload);
  }, [reload]);
  const ready = servers?.filter((s) => s.ready) ?? [];
  const chosen = addonChoiceOf(SYS_ADMIN, (ready.length === 1 ? ready : chosenServers(ready, picked ?? { on: null })).map((s) => s.id));
  const unset = app.status?.configured === false;
  const send = (text: string) => app.begin(text, { addon: chosen, web: !!web?.on, refs: along.take() });
  const pick = (next: AddonChoice) => {
    picked = next;
    again();
  };
  const choice = useServerPick(chosen, pick);
  const listed = [...(chats.data?.chats ?? []), ...(more?.chats ?? [])];
  const next = more ? more.next : (chats.data?.next ?? null);
  return (
    <>
      <ScreenBar big="Sys:Admin" root />
      <div ref={box} data-slips className="app-scroll pb-6">
        <div className="app-column">
          <h1 className="app-big" style={{ paddingBottom: 6 }}>
            <span className="text-accent">Sys:</span>Admin
          </h1>
          <p className="app-hint px-[22px] pb-5" style={{ fontSize: "0.9375rem" }}>
            Ask about your servers. It looks by itself, and runs a command only after your yes.
          </p>
          {!servers ? (
            error ? <Failed what="Your servers" again={() => void load()} /> : <ListGhost />
          ) : (
            <>
              {!servers.length && <p className="px-[22px] pb-5">Add a droplet, a home server or any Linux machine you can sign in to. Then ask how it is doing, why a page is slow or what fills the disk.</p>}
              <div className="app-group">
                {servers.map((s) => (
                  <Slip key={s.id} id={s.id} title={s.name} asks onRemove={remove}>
                    <div className="app-pair">
                      <button type="button" className="app-row" onClick={() => (s.ready ? app.openServers(s.id) : setAdding(s))}>
                        <i className="app-kind">
                          <Server size={21} strokeWidth={1.75} />
                        </i>
                        <span>
                          <b>{s.name}</b>
                          <small style={wrong(s).length ? { color: "var(--danger)" } : undefined}>{wrong(s).length ? `${wrong(s)[0]!.text}${wrong(s).length > 1 ? `, and ${wrong(s).length - 1} more` : ""}` : s.ready ? [s.about?.os, wayTo(s.host)].filter(Boolean).join(" · ") : "Not connected yet. Finish setting it up."}</small>
                        </span>
                      </button>
                      <button type="button" className="app-ic" aria-label={`${s.name}: options`} onClick={() => setManaging({ server: s })}>
                        <Ellipsis size={20} strokeWidth={1.75} className="text-muted" />
                      </button>
                    </div>
                  </Slip>
                ))}
                <button type="button" className="app-row text-accent" onClick={() => setAdding(true)}>
                  <i className="app-kind">
                    <Plus size={22} strokeWidth={1.9} />
                  </i>
                  <span>Add a server</span>
                </button>
              </div>
            </>
          )}
          {!!servers?.length && <Documentation web={web} />}
          {!!servers?.length && <Skills />}
          {listed.length > 0 && (
            <>
              <h2 className="app-sec">What you asked</h2>
              <div className="app-group">
                {(all ? listed : listed.slice(0, FIRST)).map((c) => (
                  <button key={c.id} type="button" className="app-row" style={{ minHeight: 56 }} onClick={() => app.openChat(c.id)}>
                    <MessageSquare size={20} strokeWidth={1.75} className="shrink-0 text-muted" />
                    <span>
                      <b>{c.title}</b>
                    </span>
                    {c.state ? <span className="app-dot" style={{ flex: "none" }} data-busy={c.state === "working" || undefined} role="img" aria-label={c.state === "working" ? "Being worked on" : "Waits for you"} /> : <small className="!mt-0 shrink-0">{shortWhen(c.updatedAt)}</small>}
                  </button>
                ))}
                {((!all && listed.length > FIRST) || next) && (
                  <button
                    type="button" className="app-row text-accent" style={{ minHeight: 52 }}
                    onClick={() => {
                      if (!all) setAll(true);
                      if (next && (all || listed.length <= FIRST)) void fetchChats(next).then((got) => setMore((m) => ({ chats: [...(m?.chats ?? []), ...got.chats], next: got.next })), () => {});
                    }}
                  >
                    <span>Show more</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <footer className="app-dock">
        {unset ? (
          <p className="app-line">The assistant is not set up yet. An admin can connect one in Settings › AI.</p>
        ) : (
          <Composer
            placeholder={chosen.on ? `Ask about ${ready.find((s) => s.id === chosen.on)!.name}` : chosen.some ? `Ask about ${chosen.some.length} servers` : "Ask about servers"} draft={{ get: () => draft, set: (t) => (draft = t) }}
            disabled={!app.status || !ready.length} onSend={send} about={choice.chip} options={{ web, more: <SavedResearch /> }} {...along.box}
          />
        )}
      </footer>
      {choice.sheet}
      {along.sheet}
      {managing && <ManageServer {...managing} onClose={() => setManaging(null)} />}
      {adding && <AddServer begun={adding === true ? undefined : adding} onClose={() => setAdding(null)} onAsk={(s) => app.openServers(s.id)} />}
    </>
  );
}
