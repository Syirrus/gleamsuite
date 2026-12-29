"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import type { AddonId, Branding, User } from "@gleamsuite/core";
import { FileScreenGhost } from "@/components/editor/FileCover";
import { itemHref } from "@/lib/itemHref";
import { useMyAddons, warmServers } from "@/lib/addons";
import { listResearch } from "@/lib/research";
import { MusicOpen } from "@/components/music/bits";
import { MusicPlace } from "@/components/music/Places";
import { MiniBar, NowPlaying } from "@/components/music/Playing";
import { appIsBack, openedFile, setInApp, type Covered } from "@/lib/inApp";
import { chatOf, freshChat, keepOpen, startFresh } from "./chat";
import { useAIStatus } from "@/lib/aiStatus";
import { ChatScreen } from "./ChatScreen";
import { AddonsScreen } from "./AddonsScreen";
import { AppContext, type App } from "./context";
import { DevicesScreen } from "./DevicesScreen";
import { DriveScreen, warmDrive } from "./DriveScreen";
import { FileScreen, isLive } from "./FileScreen";
import { carriesOn, EdgeStrip, useSwipe } from "./gestures";
import { InstallScreen } from "./InstallScreen";
import { LockScreen } from "./LockScreen";
import { LookScreen } from "./LookScreen";
import { names, places, tapped, warm } from "./kept";
import { followKeyboard } from "@/lib/keyboard";
import { barColour } from "@/lib/barColour";
import { Slide, still, type Part } from "@/lib/motion";
import { GO } from "@/lib/presence";
import { usesMiles } from "@/lib/whereabouts";
import { HOME, alreadyShown, folderPath, musicPath, nav, screenOf, serverPath, useStack } from "./nav";
import { News } from "./News";
import { ResearchScreen } from "./ResearchScreen";
import { ServerScreen } from "./ServerScreen";
import { ServersScreen } from "./ServersScreen";
import { SettingsScreen } from "./SettingsScreen";
import { SideMenu } from "./SideMenu";
import { rowTakes } from "./slip";
import { keepCode, ownSignIn } from "./install";
import { NotifyScreen } from "./NotifyScreen";
import { getReady } from "./openFile";
import { clearTold, pushNow } from "./push";
import "./app.css";

/* The screens are drawn again only when something in them changes, never because one of them moves. */
const Chat = React.memo(ChatScreen);
const Screen = React.memo(function Screen({ path }: { path: string }) {
  const s = screenOf(path);
  switch (s.at) {
    case "research":
      return <ResearchScreen />;
    case "music":
      return (
        <>
          <MusicPlace path={s.path} />
          <MiniBar always below />
        </>
      );
    case "servers":
      return <ServersScreen />;
    case "server":
      return <ServerScreen id={s.id} />;
    case "addons":
      return <AddonsScreen />;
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
    case "notify":
      return <NotifyScreen />;
    case "lock":
      return <LockScreen />;
    case "devices":
      return <DevicesScreen />;
    default:
      return null;
  }
});

/** How a screen slides over the one below: 0 is there, 1 is away to the right. */
const over = (top: HTMLElement | undefined, below: HTMLElement | undefined): Part[] => {
  const shade = below?.querySelector<HTMLElement>(":scope > .app-shade");
  below?.removeAttribute("data-covered");
  return [
    ...(top ? [{ el: top, pose: (at: number) => ({ transform: `translateX(${at * 104}%)` }) }] : []),
    ...(below ? [{ el: below, pose: (at: number) => ({ transform: `translateX(${(at - 1) * 28}%)` }) }] : []),
    ...(shade ? [{ el: shade, pose: (at: number) => ({ opacity: String(1 - at) }) }] : []),
  ];
};

const onLine = (fn: () => void) => {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
};

export function PhoneApp({ user, branding, addons }: { user: User; branding: Branding; /** Those this person may use. */ addons: AddonId[] }) {
  const router = useRouter();
  const stack = useStack();
  const status = useAIStatus();
  const { sysAdmin: servers, music } = useMyAddons(addons);
  const online = React.useSyncExternalStore(onLine, () => navigator.onLine, () => true);
  const [menu, setMenu] = React.useState(false);
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  const root = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => followKeyboard(root.current!), []);
  // For what lies outside of the app but looks different with it: see the end of app.css.
  React.useLayoutEffect(() => {
    document.documentElement.dataset.app = "";
    return () => void delete document.documentElement.dataset.app;
  }, []);
  React.useEffect(() => setInApp(stack.at(-1)!), [stack]);
  React.useEffect(() => {
    keepCode();
    void ownSignIn().then(() => pushNow(user.id)).catch(() => {});
  }, [user.id]);
  // A question says which time zone it is from. Browsers read those in at first use, which takes a moment: not while one is sent.
  React.useEffect(() => {
    const timer = setTimeout(() => void still().then(usesMiles), 600);
    return () => clearTimeout(timer);
  }, []);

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

  // A tap on a notification, while the app is open somewhere.
  React.useEffect(() => {
    const go = (e: Event) => {
      const to = (e as CustomEvent<string>).detail;
      if (to !== HOME && !to.startsWith(`${HOME}/`)) return;
      e.preventDefault();
      const s = screenOf(to);
      if (s.at === "chat") nav.chat(s.id);
      else nav.open(to);
    };
    window.addEventListener(GO, go);
    return () => window.removeEventListener(GO, go);
  }, []);
  const facing = stack.length === 1 ? id : null;
  React.useEffect(() => {
    if (!facing) return;
    const look = () => void (document.hidden || clearTold(facing).catch(() => {}));
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [facing]);

  /* ---------------- screens on top ---------------- */

  const top = stack.slice(1);
  const front = top.length ? screenOf(top.at(-1)!) : null;
  /** With those that are still sliding away. */
  const [shown, setShown] = React.useState(top);
  if (shown.length < top.length || shown.slice(0, top.length).join() !== top.join()) setShown(top);
  /** The file whose screen slides in; its page follows when that has come to rest. */
  const [opening, setOpening] = React.useState<Covered | null>(null);
  const layers = React.useRef(new Map<number, HTMLElement>());
  const layer = (n: number) => (el: HTMLElement | null) => void (el ? layers.current.set(n, el) : layers.current.delete(n));
  const [side] = React.useState(() => new Slide(0));
  const [drawer] = React.useState(() => new Slide(0));
  const menuBox = React.useRef<HTMLElement>(null);
  const veil = React.useRef<HTMLDivElement>(null);
  const menuParts = (): Part[] => [
    { el: menuBox.current!, pose: (at) => ({ transform: `translateX(${(at - 1) * 102}%)` }) },
    { el: veil.current!, pose: (at) => ({ opacity: String(at) }) },
  ];

  /** The way back begins with the tap. Everything that has to be drawn anew for it follows when it is done. */
  const gone = React.useRef(false);
  const fromMenu = React.useRef(false);
  const leave = (speed?: number) => {
    const n = stack.length - 1;
    if (gone.current) return;
    gone.current = true;
    const below = layers.current.get(n - 1);
    side.go(over(layers.current.get(n), below), 1, { speed, then: nav.back });
    // The screen below can be used before the last pixel has come to rest.
    void still().then(() => gone.current && below && (below.inert = false));
  };
  const showMenu = (open: boolean, speed?: number) => {
    // Can be tapped from its first moment, and the keyboard goes away.
    menuBox.current!.inert = false;
    if (open && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    drawer.go(menuParts(), open ? 1 : 0, { speed, then: () => drawer.rest() });
    setMenu(open);
    if (!open) return;
    warmDrive();
    warm("research", listResearch);
    if (servers) warmServers();
  };

  const before = React.useRef(stack);
  React.useLayoutEffect(() => {
    const was = before.current;
    before.current = stack;
    if (was === stack) return;
    const [n, old] = [stack.length, was.length];
    const done = gone.current || alreadyShown();
    gone.current = false;
    if (n > old && stack.slice(0, old).join() === was.join()) {
      // From the menu it is there already when the menu slides away: one movement, not two that cross.
      if (alreadyShown() || fromMenu.current) side.rest(0);
      else side.go(over(layers.current.get(n - 1), layers.current.get(n - 2)), 0, { from: 1, then: () => side.rest(0) });
    } else if (n < old && !done) {
      const away = () => {
        side.rest(0);
        setShown(stack.slice(1));
      };
      side.go(over(layers.current.get(old - 1), layers.current.get(n - 1)), 1, { from: 0, then: away });
    } else {
      side.rest(0);
      setShown(stack.slice(1));
    }
    fromMenu.current = false;
  }, [stack, side]);

  // What is covered is out of reach for a keyboard and a screen reader. With a long chat that takes a moment, so it
  // waits until nothing moves; a finger cannot reach it anyway.
  const depth = opening ? shown.length + 1 : top.length;
  React.useEffect(() => {
    let live = true;
    void still().then(() => {
      if (!live) return;
      for (const [n, el] of layers.current) {
        el.inert = menu || n !== depth;
        el.toggleAttribute("data-covered", n < depth);
      }
      menuBox.current!.inert = !menu;
    });
    return () => {
      live = false;
    };
  }, [menu, depth, shown]);

  React.useEffect(barColour, [depth, shown]);

  /** On second thoughts: the file's screen turns round. Once its page is asked for, the cover sees to that. */
  const turnBack = () => {
    const n = shown.length + 1;
    const away = () => {
      side.rest(0);
      setOpening(null);
    };
    side.go(over(layers.current.get(n), layers.current.get(n - 1)), 1, { then: away });
  };
  React.useLayoutEffect(() => {
    if (!opening) return;
    const n = shown.length + 1;
    const go = () => {
      openedFile(opening);
      router.push(opening.href);
    };
    side.go(over(layers.current.get(n), layers.current.get(n - 1)), 0, { from: 1, then: go });
    // The program for the file comes once the screen is on its way: reading it in keeps the page busy for a moment.
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        router.prefetch(opening.href);
        getReady(opening.href);
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [opening, shown.length, side, router]);

  // Back from a file: as it was, and only now the picture of the file slides away.
  React.useLayoutEffect(() => {
    for (const [n, el] of layers.current) {
      const box = el.querySelector(".app-scroll");
      const at = places.get(before.current[n] ?? "");
      if (n && box && at) box.scrollTop = at;
    }
    places.clear();
    appIsBack();
    return () => {
      side.rest();
      drawer.rest();
    };
  }, [side, drawer]);

  // The bar of a screen is glass while something is scrolled behind it.
  React.useEffect(() => {
    const el = root.current!;
    const look = ({ target }: Event) => {
      if (!(target instanceof HTMLElement) || !target.matches(".app-view .app-scroll")) return;
      const bar = target.closest(".app-view")!.querySelector(":scope > .app-bar");
      const behind = target.scrollTop > 0;
      if (bar && bar.hasAttribute("data-behind") !== behind) bar.toggleAttribute("data-behind", behind);
    };
    el.addEventListener("scroll", look, { capture: true, passive: true });
    return () => el.removeEventListener("scroll", look, { capture: true });
  }, []);

  /* ---------------- fingers ---------------- */

  useSwipe(root, "x", (direction, target) => {
    const width = root.current!.clientWidth;
    // A sheet lies over the screens and the menu: what is done on it is for it alone.
    if (gone.current || opening || (target instanceof Element && target.closest("dialog")) || rowTakes(direction, target)) return null;
    if (menu || (direction > 0 && !top.length)) {
      if (menu && direction > 0) return null;
      const size = menuBox.current!.offsetWidth;
      const start = drawer.hold(menuParts());
      return {
        move: (by) => drawer.move(start + by / size),
        end: (by, speed) => showMenu(menu ? !carriesOn(-by, -speed, size) : carriesOn(by, speed, size), (speed * 1000) / size),
      };
    }
    if (direction < 0 || !top.length) return null;
    const start = side.hold(over(layers.current.get(top.length), layers.current.get(top.length - 1)));
    return {
      move: (by) => side.move(start + by / width),
      end: (by, speed) => {
        const pace = (speed * 1000) / width;
        if (carriesOn(by, speed, width)) leave(pace);
        else side.go(over(layers.current.get(top.length), layers.current.get(top.length - 1)), 0, { speed: pace, then: () => side.rest(0) });
      },
    };
  });

  // Escape and Android's back button put the menu away.
  React.useEffect(() => {
    if (!menu) return;
    const close = () => act.current.showMenu(false);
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

  const act = React.useRef({ leave, showMenu, shown, stack });
  React.useLayoutEffect(() => {
    act.current = { leave, showMenu, shown, stack };
  });
  const closeMenu = React.useCallback((goesOn = false) => {
    fromMenu.current = goesOn;
    act.current.showMenu(false);
  }, []);
  const app = React.useMemo<App>(() => {
    const newChat = () => {
      startFresh();
      nav.chat(null);
      again();
    };
    const openFull: App["openFull"] = (file) => {
      for (const [n, el] of layers.current) places.set(act.current.stack[n] ?? "", el.querySelector(".app-scroll")?.scrollTop ?? 0);
      setOpening((was) => was ?? { href: itemHref(file), name: file.name });
    };
    return {
      user, branding, status, online, newChat, openFull,
      openMenu: () => act.current.showMenu(true),
      back: () => act.current.leave(),
      begin: (text, o = {}) => {
        const next = startFresh(o.addon);
        next.folderId = o.folderId ?? null;
        void next.ask(text, status, { research: !!o.research, web: !!o.web, refs: o.refs ?? [] });
        nav.chat(null);
        again();
      },
      openChat: nav.chat,
      openServers: (id) => nav.open(serverPath(id)),
      openFile: (file) => {
        if (file.kind === "folder") {
          names.set(file.id, file.name);
          return nav.open(folderPath(file.id));
        }
        if (!isLive(file.kind) && !itemHref(file).startsWith("/api/")) return openFull(file);
        tapped.set(file.id, { name: file.name, kind: file.kind });
        nav.open(`${HOME}/file/${file.id}`);
      },
    };
  }, [user, branding, status, online, router]);

  const openMusic = React.useCallback((path?: string) => nav.open(musicPath(path)), []);

  return (
    <AppContext.Provider value={app}>
      <MusicOpen.Provider value={music ? openMusic : null}>
      <div ref={root} className="app">
        <main ref={layer(0)} className="app-view" data-below={top.length > 0 || undefined}>
          <Chat key={chat.uid} chat={chat} front={!top.length} />
          <i className="app-shade" aria-hidden />
        </main>
        {shown.map((path, i) => (
          <section
            key={`${i}:${path}`} ref={layer(i + 1)} className="app-view" data-over data-below={i < top.length - 1 || undefined}
            // Of several that go at once, only the one on top is seen going.
            data-leaving={i >= top.length || undefined} hidden={i >= top.length && i < shown.length - 1}
          >
            <Screen path={path} />
            <i className="app-shade" aria-hidden />
          </section>
        ))}
        {/* Taps meant for a file's screen do not go to the one it slides over. */}
        {opening && <div className="absolute inset-0" />}
        {opening && (
          <section ref={layer(shown.length + 1)} className="app-view" data-over>
            <FileScreenGhost file={opening} onBack={turnBack} />
          </section>
        )}
        <div ref={veil} className="app-veil" data-on={menu || undefined} onClick={() => closeMenu()} />
        <SideMenu ref={menuBox} servers={servers} music={music} on={menu} current={chat.view.id} onClose={closeMenu} />
        <News front={top.length ? null : chat} file={front?.at === "file" ? front.id : null} />
        <EdgeStrip />
        {music && <NowPlaying />}
      </div>
      </MusicOpen.Provider>
    </AppContext.Provider>
  );
}
