"use client";
import * as React from "react";
import { WorkspaceLogo } from "@gleamsuite/ui";
import { useTasks, type TaskRow } from "@/lib/jobs";
import { aboutRun } from "@/lib/serverRun";
import type { Chat } from "./chat";
import { useApp } from "./context";
import { useSwipe } from "./gestures";
import { nav } from "./nav";

/** How long one stays, and how long it takes to go. The second is kept in step with `.app-news` in app.css. */
const STAYS_MS = 6_000;
const LEAVES_MS = 320;
const WORDS = { asking: "Has a question for you", review: "Needs your OK", done: "Your answer is ready", failed: "Could not finish" } as const;
type Told = keyof typeof WORDS;

interface Item {
  /** The task and how it stands, so that the same thing is told once. */
  key: string;
  chat: string;
  title: string;
  words: string;
}

/**
 * Other chats go on while the person looks at this one. When one of them is answered or waits for something, it says
 * so in a banner at the top: a tap goes there, a swipe up puts it away. `front` is the chat being looked at, if any.
 */
export function News({ front }: { front: Chat | null }) {
  const { rows } = useTasks();
  const [items, setItems] = React.useState<Item[]>([]);
  const before = React.useRef<Map<string, TaskRow["status"]> | null>(null);
  React.useEffect(() => {
    const was = before.current;
    before.current = new Map(rows.map((r) => [r.id, r.status]));
    // What happened before the app was opened, or while it was out of sight, shows in the menu.
    if (!was || document.hidden) return;
    for (const { id, module, run, status, request } of rows) {
      const old = was.get(id);
      if (module !== "drive" || !run || (old !== "running" && old !== "queued") || !(status in WORDS) || id === front?.view.run?.job) continue;
      aboutRun(run).then(
        ({ research }) => research && setItems((l) => [...l.filter((i) => i.chat !== research.id), { key: `${id} ${status}`, chat: research.id, title: research.title || request, words: WORDS[status as Told] }]),
        () => {},
      );
    }
  }, [rows, front]);
  const item = items[0];
  const gone = React.useCallback((key: string) => setItems((l) => l.filter((i) => i.key !== key)), []);
  return (
    <div className="app-news-place" role="status">
      {item && <Banner key={item.key} item={item} onGone={gone} />}
    </div>
  );
}

function Banner({ item, onGone }: { item: Item; onGone: (key: string) => void }) {
  const { branding } = useApp();
  const box = React.useRef<HTMLButtonElement>(null);
  const [leaving, setLeaving] = React.useState(false);
  const { key } = item;
  React.useEffect(() => {
    const t = setTimeout(leaving ? () => onGone(key) : () => setLeaving(true), leaving ? LEAVES_MS : STAYS_MS);
    return () => clearTimeout(t);
  }, [leaving, key, onGone]);
  useSwipe(box, "y", (direction) => {
    const el = box.current!;
    if (direction > 0) return null;
    el.style.transition = "none";
    return {
      move: (by) => void (el.style.transform = `translateY(${Math.min(0, by)}px)`),
      end: (by, speed) => {
        el.style.transition = el.style.transform = "";
        if (by < -24 || speed < -0.3) setLeaving(true);
      },
    };
  });
  return (
    <button
      ref={box}
      type="button"
      className="app-news"
      data-leaving={leaving || undefined}
      onClick={() => {
        setLeaving(true);
        nav.chat(item.chat);
      }}
    >
      <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} size={38} showName={false} />
      <span>
        <b>{item.title}</b>
        <small>{item.words}</small>
      </span>
    </button>
  );
}
