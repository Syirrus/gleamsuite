"use client";
import * as React from "react";
import { WorkspaceLogo } from "@gleamsuite/ui";
import { useTasks, type TaskRow } from "@/lib/jobs";
import { Slide, type Part } from "@/lib/motion";
import { sawRun } from "@/lib/presence";
import { aboutRun } from "@/lib/serverRun";
import type { Chat } from "./chat";
import { useApp } from "./context";
import { useSwipe } from "./gestures";
import { nav } from "./nav";

/** How long one stays. */
const STAYS_MS = 6_000;
const WORDS = { asking: "Has a question for you", review: "Needs your OK", done: "Your answer is ready", failed: "Could not finish" } as const;
type Told = keyof typeof WORDS;

interface Item {
  /** The task and how it stands, so that the same thing is told once. */
  key: string;
  /** What it is about: of each chat or file, only the latest is told. */
  about: string;
  go: () => void;
  title: string;
  words: string;
}

/**
 * Other chats go on while the person looks at this one. When one of them is answered or waits for something, it says
 * so in a banner at the top: a tap goes there, a swipe up puts it away. `front` is the chat being looked at, if any,
 * and `file` the open file, which tells of its own work.
 */
export function News({ front, file: open }: { front: Chat | null; file: string | null }) {
  const { rows } = useTasks();
  const app = useApp();
  const [items, setItems] = React.useState<Item[]>([]);
  const before = React.useRef<Map<string, TaskRow["status"]> | null>(null);
  React.useEffect(() => {
    const was = before.current;
    before.current = new Map(rows.map((r) => [r.id, r.status]));
    // What happened before the app was opened, or while it was out of sight, shows in the menu.
    if (!was || document.hidden) return;
    for (const { id, run, status, request } of rows) {
      const old = was.get(id);
      if (!run || (old !== "running" && old !== "queued") || !(status in WORDS) || id === front?.view.run?.job) continue;
      aboutRun(run).then(
        ({ research, file, from }) => {
          // Work that a chat handed to a file shows in that chat; asked in a file, it shows there.
          const chat = from ? from.research : file ? null : research?.id;
          if (!chat && !file) return;
          if (chat && file && chat === front?.view.id) return;
          if (!chat && file!.id === open) return;
          sawRun(run, true);
          const about = chat ?? file!.id;
          const go = () => {
            if (chat) return nav.chat(chat);
            app.openFile(file!);
          };
          const words = file && status === "done" ? "Done" : WORDS[status as Told];
          setItems((l) => [...l.filter((i) => i.about !== about), { key: `${id} ${status}`, about, go, title: file?.name || research?.title || request, words }]);
        },
        () => {},
      );
    }
  }, [rows, front, open, app]);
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
  const { key } = item;
  const [slide] = React.useState(() => new Slide(0));
  const parts = (): Part[] => [{ el: box.current!, pose: (at) => ({ transform: `translateY(${at * -150}%)`, opacity: String(1 - at * at) }) }];
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const go = (to: 0 | 1, o: { from?: number; speed?: number } = {}) => {
    clearTimeout(timer.current);
    slide.go(parts(), to, { ...o, then: () => (to ? onGone(key) : slide.rest(0)) });
    if (!to) timer.current = setTimeout(() => act.current(1), STAYS_MS);
  };
  const act = React.useRef(go);
  React.useLayoutEffect(() => {
    act.current = go;
  });
  React.useLayoutEffect(() => {
    act.current(0, { from: 1 });
    return () => {
      clearTimeout(timer.current);
      slide.rest();
    };
  }, [slide]);
  useSwipe(box, "y", (direction) => {
    const el = box.current!;
    if (direction > 0) return null;
    clearTimeout(timer.current);
    const size = el.offsetHeight * 1.5;
    const start = slide.hold(parts());
    return {
      move: (by) => slide.move(start - by / size),
      end: (by, speed) => go(by < -24 || speed < -0.3 ? 1 : 0, { speed: (-speed * 1000) / size }),
    };
  });
  return (
    <button
      ref={box}
      type="button"
      className="app-news"
      onClick={() => {
        go(1);
        item.go();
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
