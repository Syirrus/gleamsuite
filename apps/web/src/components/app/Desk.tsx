"use client";
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Branding } from "@gleamsuite/core";
import { useUser } from "@/components/shell/AppShell";
import { useAIStatus } from "@/lib/aiStatus";
import { itemHref } from "@/lib/itemHref";
import { chatOf, freshChat, keepOpen, startFresh } from "./chat";
import { ChatScreen } from "./ChatScreen";
import { AppContext, type App } from "./context";
import { ServerScreen } from "./ServerScreen";
import { ServersScreen } from "./ServersScreen";
import "./app.css";

/*
 * sys:admin in the web version: the screens of the phone app beside the menu of the page. Going from one to another
 * changes the address and asks the server for nothing, so a chat at work stays as it is.
 */

export const DESK = "/sys-admin";
const chatPath = (id: string | null) => `${DESK}/chat${id ? `/${id}` : ""}`;
const go = (path: string) => window.history.pushState(null, "", path);

const onLine = (fn: () => void) => {
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  return () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
  };
};

export function Desk({ branding }: { branding: Branding }) {
  const user = useUser();
  const router = useRouter();
  const [, , at, id] = usePathname().split("/");
  const status = useAIStatus();
  const online = React.useSyncExternalStore(onLine, () => navigator.onLine, () => true);
  const app = React.useMemo<App>(() => {
    const openFull = (file: { id: string; name: string; kind: string }) => router.push(itemHref(file));
    return {
      user, branding, status, online, desk: true, openFull, openFile: openFull,
      openMenu: () => go(DESK),
      back: () => go(DESK),
      newChat: () => go(DESK),
      openChat: (chat) => go(chatPath(chat)),
      openServers: (server) => go(server ? `${DESK}/server/${server}` : DESK),
      begin: (text, o = {}) => {
        void startFresh(o.addon).ask(text, status, { research: false, web: !!o.web, refs: o.refs ?? [] });
        go(chatPath(null));
      },
    };
  }, [user, branding, status, online, router]);
  return (
    <AppContext.Provider value={app}>
      <div className="app" data-desk>
        <main className="app-view" key={at === "chat" ? "chat" : `${at} ${id}`}>
          {at === "chat" ? <Talk id={id ?? null} /> : at === "server" && id ? <ServerScreen id={id} /> : <ServersScreen />}
        </main>
      </div>
    </AppContext.Provider>
  );
}

function Talk({ id }: { id: string | null }) {
  const chat = id ? chatOf(id) : freshChat();
  const nothing = !id && !chat.view.addon;
  // Reloaded before its first question was taken: there is no such chat.
  React.useEffect(() => {
    if (nothing) window.history.replaceState(null, "", DESK);
  }, [nothing]);
  React.useEffect(() => {
    chat.onNamed = (named) => {
      keepOpen(named, chat);
      window.history.replaceState(null, "", chatPath(named));
    };
    return () => {
      chat.onNamed = null;
    };
  }, [chat]);
  return nothing ? null : <ChatScreen key={chat.uid} chat={chat} front />;
}
