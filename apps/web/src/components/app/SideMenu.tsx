"use client";
import * as React from "react";
import { BookOpen, Folder, Music, Server, Settings2, SquarePen } from "lucide-react";
import { dayHeading, type ChatInfo } from "@gleamsuite/core";
import { api } from "@/lib/api";
import { RESEARCH_CHANGED } from "@/lib/research";
import { still } from "@/lib/motion";
import { FindBox } from "./FindBox";
import { HOME, musicPath, nav, serverPath } from "./nav";
import { useApp } from "./context";
import { Slip, useSlips } from "./slip";

interface List {
  chats: ChatInfo[];
  next: string | null;
}
const fetchChats = (q: string, before?: string | null) => {
  const query = new URLSearchParams({ ...(q ? { q } : {}), ...(before ? { before } : {}) }).toString();
  return api<List>(`/chats${query ? `?${query}` : ""}`, { prompt: true });
};

/** One chat. The menu hears of every request, also while it is closed, and most of the time no row is any different. */
const Row = React.memo(function Row({ c, here, finding, onOpen, onRemove }: { c: ChatInfo; here: boolean; finding: boolean; onOpen: (id: string) => void; onRemove: (row: HTMLElement) => void }) {
  return (
    <Slip id={c.id} title={c.title} onRemove={onRemove}>
      <button type="button" className="app-chat" aria-current={here ? "page" : undefined} onClick={() => onOpen(c.id)}>
        <span>
          <b>{c.title}</b>
          {c.found && <small>{c.found}</small>}
        </span>
        {c.addon && <Server size={17} strokeWidth={1.75} className="shrink-0 text-muted" aria-label="Sys:Admin" />}
        {finding && !c.chat && <BookOpen size={17} strokeWidth={1.75} className="shrink-0 text-muted" aria-label="Topic" />}
        {c.state && <span className="app-dot" style={{ flex: "none", padding: 0 }} data-busy={c.state === "working" || undefined} role="img" aria-label={c.state === "working" ? "Being worked on" : "Waits for you"} />}
      </button>
    </Slip>
  );
});
/** The new list, with the chats of the old one where they are the same. */
const taken = (was: List | null, got: List): List => {
  const old = new Map(was?.chats.map((c) => [c.id, c]));
  const chats = got.chats.map((c) => {
    const o = old.get(c.id);
    return o && JSON.stringify(o) === JSON.stringify(c) ? o : c;
  });
  return was && was.next === got.next && was.chats.length === chats.length && chats.every((c, i) => c === was.chats[i]) ? was : { chats, next: got.next };
};

/** What it showed last, so that it is full from the first moment after coming back from a file. */
let last: List | null = null;

export const SideMenu = React.memo(function SideMenu({ on, servers, music, current, onClose, ref }: { on: boolean; /** The person has Sys:Admin. */ servers: boolean; music: boolean; current: string | null; /** `goesOn`: a screen takes its place, which is there when the menu slides away. */
  onClose: (goesOn?: boolean) => void; ref: React.Ref<HTMLElement> }) {
  const app = useApp();
  const [q, setQ] = React.useState("");
  const [list, setList] = React.useState<List | null>(() => last);
  const [failed, setFailed] = React.useState(false);
  const find = q.trim();
  const at = React.useRef(0);
  const load = React.useCallback(async (words: string) => {
    const mine = ++at.current;
    try {
      const got = await fetchChats(words);
      if (!words) last = got;
      await still();
      if (mine !== at.current) return;
      setList((was) => taken(was, got));
      setFailed(false);
    } catch {
      if (mine === at.current) setFailed(true);
    }
  }, []);
  // Ready before it is first opened, and brought up to date each time it is.
  React.useEffect(() => {
    const t = setTimeout(() => void load(find), find ? 220 : 0);
    return () => clearTimeout(t);
  }, [find, on, load]);
  React.useEffect(() => {
    const again = () => void load(find);
    window.addEventListener(RESEARCH_CHANGED, again);
    return () => window.removeEventListener(RESEARCH_CHANGED, again);
  }, [find, load]);
  const moving = on && !!list?.chats.some((c) => c.state === "working");
  React.useEffect(() => {
    if (!moving) return;
    const t = setInterval(() => !document.hidden && void load(find), 4_000);
    return () => clearInterval(t);
  }, [moving, find, load]);
  const more = async () => {
    const before = list?.next;
    if (!before) return;
    const mine = at.current;
    const got = await fetchChats(find, before).catch(() => null);
    if (got && mine === at.current) setList((l) => l && { chats: [...l.chats, ...got.chats.filter((c) => !l.chats.some((o) => o.id === c.id))], next: got.next });
  };
  const foot = React.useRef<HTMLDivElement>(null);
  const further = React.useRef(more);
  further.current = more;
  React.useEffect(() => {
    if (!on || !list?.next || !foot.current) return;
    const watch = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && void further.current(), { rootMargin: "300px" });
    watch.observe(foot.current);
    return () => watch.disconnect();
  }, [on, list]);

  const go = (path: string) => {
    onClose(true);
    nav.open(path);
  };
  const open = React.useCallback(
    (id: string) => {
      onClose();
      nav.chat(id);
    },
    [onClose],
  );
  const box = React.useRef<HTMLDivElement>(null);
  const { gone, remove } = useSlips(box, list?.chats.map((c) => c.id) ?? [], { on, onGone: (id) => id === current && app.newChat() });
  const chats = list?.chats.filter((c) => !gone.has(c.id)) ?? [];
  let day = "";
  return (
    <nav ref={ref} className="app-menu" data-on={on || undefined} aria-label="Menu">
      <FindBox value={q} onChange={setQ} placeholder="Search" label="Search your chats and topics" />
      <div ref={box} data-slips className="app-scroll" style={{ paddingBottom: 16 }}>
        {!find && (
          <>
            <button
              type="button"
              className="app-nav"
              onClick={() => {
                onClose();
                app.newChat();
              }}
            >
              <SquarePen size={22} strokeWidth={1.75} /> New chat
            </button>
            <button type="button" className="app-nav" onClick={() => go(`${HOME}/research`)}>
              <BookOpen size={22} strokeWidth={1.75} /> Re:Search
            </button>
            <button type="button" className="app-nav" onClick={() => go(`${HOME}/drive`)}>
              <Folder size={22} strokeWidth={1.75} /> Drive
            </button>
            {servers && (
              <button type="button" className="app-nav" onClick={() => go(serverPath())}>
                <Server size={22} strokeWidth={1.75} /> Sys:Admin
              </button>
            )}
            {music && (
              <button type="button" className="app-nav" onClick={() => go(musicPath())}>
                <Music size={22} strokeWidth={1.75} /> Music
              </button>
            )}
          </>
        )}
        {chats.map((c) => {
          const heading = dayHeading(c.updatedAt);
          const first = heading !== day;
          day = heading;
          return [
            // Apart from its first chat, so that it stays when that one goes.
            first && (
              <p key={heading} className="app-day">
                {heading}
              </p>
            ),
            <Row key={c.id} c={c} here={c.id === current} finding={!!find} onOpen={open} onRemove={remove} />,
          ];
        })}
        {!list && !failed && (
          <div className="grid gap-5 px-[22px] pt-8" role="status" aria-label="Loading your chats">
            {["w-3/4", "w-1/2", "w-2/3"].map((w) => (
              <div key={w} className={`app-ghost h-4 ${w}`} />
            ))}
          </div>
        )}
        {list && !chats.length && !failed && <p className="app-day">{find ? "Nothing has these words." : "Your chats will be here."}</p>}
        {failed && (
          <div className="px-[22px] pt-6">
            <p className="app-hint">Your chats could not be loaded.</p>
            <button type="button" className="min-h-11 font-semibold text-accent" onClick={() => void load(find)}>
              Try again
            </button>
          </div>
        )}
        <div ref={foot} />
      </div>
      <button type="button" className="app-who" onClick={() => go(`${HOME}/settings`)}>
        <i aria-hidden>{app.user.name.trim()[0]?.toUpperCase()}</i>
        <span>{app.user.name}</span>
        <Settings2 size={22} strokeWidth={1.75} className="shrink-0 text-muted" aria-label="Settings" />
      </button>
    </nav>
  );
});
