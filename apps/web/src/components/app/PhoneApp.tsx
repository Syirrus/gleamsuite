"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import type { Branding, User } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { itemHref } from "@/lib/itemHref";
import { setInApp } from "@/lib/inApp";
import { useTasks, type TaskRow } from "@/lib/jobs";
import { aboutRun } from "@/lib/serverRun";
import { chatOf, freshChat, keepOpen, startFresh, useAssistant, type Chat } from "./chat";
import { ChatScreen } from "./ChatScreen";
import { AppContext, type App } from "./context";
import { DriveScreen } from "./DriveScreen";
import { FileScreen } from "./FileScreen";
import { carriesOn, useSwipe } from "./gestures";
import { InstallScreen } from "./InstallScreen";
import { LookScreen } from "./LookScreen";
import { HOME, folderPath, nav, screenOf, useStack } from "./nav";
import { ResearchScreen } from "./ResearchScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SideMenu } from "./SideMenu";
import "./app.css";

/** How long a screen takes to leave. Kept in step with `.app-view` in app.css. */
const LEAVE_MS = 420;

function Screen({ path }: { path: string }) {
  const s = screenOf(path);
  switch (s.at) {
    case "research":
      return <ResearchScreen />;
    case "drive":
      return <DriveScreen folder={s.folder} />;
    case "file":
      return <FileScreen id={s.id} />;
    case "settings":
      return <SettingsScreen />;
    case "look":
      return <LookScreen />;
    case "install":
      return <InstallScreen />;
    default:
      return null;
  }
}

/**
 * Keeps the app as high as what can be seen of it: on an iPhone the keyboard lies over the page and pushes it up,
 * instead of making it smaller.
 */
function useVisibleHeight(root: React.RefObject<HTMLElement | null>) {
  React.useEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return;
    const fit = () => {
      const el = root.current;
      // Zoomed in with two fingers, it stays as it is.
      if (!el || seen.scale > 1.01) return;
      el.style.setProperty("--app-h", `${seen.height}px`);
      el.style.setProperty("--app-y", `${seen.offsetTop}px`);
      el.toggleAttribute("data-keyboard", document.documentElement.clientHeight - seen.height > 120 || window.innerHeight - seen.height > 120);
    };
    fit();
    seen.addEventListener("resize", fit);
    seen.addEventListener("scroll", fit);
    return () => {
      seen.removeEventListener("resize", fit);
      seen.removeEventListener("scroll", fit);
    };
  }, [root]);
}

const onLine = (fn: () => void) => {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
};

/** Says when another chat is answered or waits for the person, while they look at this one. */
function useNews(chat: Chat) {
  const toast = useToast();
  const { rows } = useTasks();
  const before = React.useRef<Map<string, TaskRow["status"]> | null>(null);
  React.useEffect(() => {
    const was = before.current;
    before.current = new Map(rows.map((r) => [r.id, r.status]));
    if (!was || document.hidden) return;
    for (const row of rows) {
      const old = was.get(row.id);
      if (row.module !== "drive" || !row.run || !old || old === row.status || !["asking", "review", "done", "failed"].includes(row.status)) continue;
      if (row.id === chat.view.run?.job || (old !== "running" && old !== "queued")) continue;
      const text = row.request.length > 48 ? `${row.request.slice(0, 48).trimEnd()}…` : row.request;
      const words = { asking: `A question about “${text}”`, review: `“${text}” needs your OK`, done: `“${text}” is answered`, failed: `“${text}” could not finish` }[row.status as "asking"];
      const { run } = row;
      toast(words, row.status === "failed" ? "error" : "info", { label: "Open", onClick: () => void aboutRun(run).then((r) => r.research && nav.chat(r.research.id), () => {}) });
    }
  }, [rows, chat, toast]);
}

export function PhoneApp({ user, branding }: { user: User; branding: Branding }) {
  const router = useRouter();
  const stack = useStack();
  const status = useAssistant();
  const online = React.useSyncExternalStore(onLine, () => navigator.onLine, () => true);
  const [menu, setMenu] = React.useState(false);
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const root = React.useRef<HTMLDivElement>(null);
  const drawer = React.useRef<HTMLElement>(null);
  const veil = React.useRef<HTMLDivElement>(null);
  useVisibleHeight(root);
  React.useEffect(() => setInApp(true), []);

  /* ---------------- the chat at the bottom of everything ---------------- */

  const base = screenOf(stack[0]!);
  const id = base.at === "chat" ? base.id : null;
  const chat = id ? chatOf(id) : freshChat();
  React.useEffect(() => {
    chat.onNamed = (named) => {
      keepOpen(named, chat);
      nav.named(named);
    };
    return () => {
      chat.onNamed = null;
    };
  }, [chat]);
  useNews(chat);

  /* ---------------- screens on top ---------------- */

  const top = stack.slice(1);
  const [shown, setShown] = React.useState(top);
  const [swiped, setSwiped] = React.useState(false);
  if (shown.length < top.length || shown.slice(0, top.length).join() !== top.join()) setShown(top);
  React.useEffect(() => {
    if (shown.length <= top.length) return;
    const t = setTimeout(() => setShown((s) => s.slice(0, top.length)), swiped ? 0 : LEAVE_MS);
    setSwiped(false);
    return () => clearTimeout(t);
  }, [shown.length, top.length]);
  const layers = React.useRef(new Map<number, HTMLElement>());
  const layer = (n: number) => (el: HTMLElement | null) => void (el ? layers.current.set(n, el) : layers.current.delete(n));
  // What a finger moved is put back in place together with the screen it belonged to.
  React.useLayoutEffect(() => {
    for (const el of layers.current.values()) el.style.cssText = "";
  }, [stack]);

  /* ---------------- fingers ---------------- */

  const loose = (el: HTMLElement | null, on: boolean) => el && (el.style.transition = on ? "none" : "");
  useSwipe(root, "x", (direction) => {
    const width = root.current!.clientWidth;
    if (menu || (direction > 0 && !top.length)) {
      if (menu && direction > 0) return null;
      const el = drawer.current!;
      const size = el.offsetWidth;
      loose(el, true);
      loose(veil.current, true);
      el.style.visibility = "visible";
      const at = (by: number) => Math.max(0, Math.min(1, (menu ? size : 0) / size + by / size));
      return {
        move: (by) => {
          el.style.transform = `translateX(${(at(by) - 1) * 100}%)`;
          veil.current!.style.opacity = String(at(by));
        },
        end: (by, speed) => {
          const open = menu ? !carriesOn(-by, -speed, size) : carriesOn(by, speed, size);
          // The stylesheet takes it from where the finger left it.
          for (const x of [el, veil.current!]) x.style.cssText = "";
          setMenu(open);
        },
      };
    }
    if (direction < 0 || !top.length) return null;
    const over = layers.current.get(top.length);
    const under = layers.current.get(top.length - 1);
    if (!over) return null;
    loose(over, true);
    loose(under ?? null, true);
    return {
      move: (by) => {
        const to = Math.max(0, by);
        over.style.transform = `translateX(${to}px)`;
        if (under) under.style.cssText = `transition:none;transform:translateX(${-24 * (1 - to / width)}%);opacity:${0.6 + 0.4 * (to / width)}`;
      },
      end: (by, speed) => {
        const goes = carriesOn(by, speed, width);
        for (const el of [over, under]) if (el) el.style.transition = "transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.26s";
        over.style.transform = goes ? "translateX(104%)" : "";
        if (under) Object.assign(under.style, goes ? { transform: "none", opacity: "1" } : { transform: "", opacity: "" });
        if (!goes) return;
        setSwiped(true);
        setTimeout(nav.back, 240);
      },
    };
  });

  // Escape and Android's back button put the menu away.
  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    const Watcher = (window as unknown as { CloseWatcher?: new () => EventTarget & { destroy: () => void } }).CloseWatcher;
    if (Watcher) {
      const watch = new Watcher();
      watch.addEventListener("close", close);
      return () => watch.destroy();
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  /* ---------------- what the screens can do ---------------- */

  const app = React.useMemo<App>(() => {
    const newChat = () => {
      startFresh();
      nav.chat(null);
      again();
    };
    return {
      user, branding, status, online, newChat,
      openMenu: () => setMenu(true),
      begin: (text, o = {}) => {
        const next = startFresh();
        next.folderId = o.folderId ?? null;
        void next.ask(text, status, { research: !!o.research, web: !!o.web, refs: o.refs ?? [] });
        nav.chat(null);
        again();
      },
      openFile: (file) => {
        if (file.kind === "folder") return nav.open(folderPath(file.id));
        const href = itemHref(file);
        if (href.startsWith("/api/")) return nav.open(`${HOME}/file/${file.id}`);
        router.push(href);
      },
    };
  }, [user, branding, status, online, router]);

  const covered = menu || top.length > 0;
  return (
    <AppContext.Provider value={app}>
      <div ref={root} className="app">
        <main ref={layer(0)} className="app-view" data-below={top.length > 0 || undefined} inert={covered}>
          <ChatScreen key={chat.uid} chat={chat} front={!top.length} />
        </main>
        {shown.map((path, i) => {
          const leaving = i >= top.length;
          return (
            <section key={`${i}:${path}`} ref={layer(i + 1)} className="app-view" data-over data-below={i < top.length - 1 || undefined} data-leaving={leaving || undefined} inert={menu || leaving || i < top.length - 1}>
              <Screen path={path} />
            </section>
          );
        })}
        <div ref={veil} className="app-veil" data-on={menu || undefined} onClick={() => setMenu(false)} />
        <SideMenu ref={drawer} on={menu} current={chat.view.id} onClose={() => setMenu(false)} />
      </div>
    </AppContext.Provider>
  );
}
