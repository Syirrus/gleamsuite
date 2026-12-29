"use client";
import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import type { Branding } from "@gleamsuite/core";
import { AppContext, type App } from "@/components/app/context";
import { useUser } from "@/components/shell/AppShell";
import { useAIStatus } from "@/lib/aiStatus";
import { playingNow, toggle } from "@/lib/music/player";
import { MusicPlace } from "./Places";
import "@/components/app/app.css";

/* Music in the web version: the same places as in the app, beside the menu of the page. */

export function MusicPage({ branding }: { branding: Branding }) {
  const user = useUser();
  const router = useRouter();
  const path = usePathname().split("/").slice(2, 4).join("/");
  const status = useAIStatus();
  const app = React.useMemo<App>(() => {
    const none = () => {};
    return {
      user, branding, status, online: true, desk: true, openMenu: none, newChat: none, begin: none, openChat: none, openServers: none,
      openFull: none, openFile: none,
      back: () => ((window.history.state as { gsBelow?: boolean } | null)?.gsBelow ? window.history.back() : path ? window.history.replaceState(null, "", "/music") : router.push("/drive")),
    };
  }, [user, branding, status, router, path]);
  // The space bar, as in any other player, unless it belongs to what has the focus.
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== " " || e.defaultPrevented || (e.target instanceof Element && e.target.closest("button, a, input, textarea, select, dialog, [contenteditable]"))) return;
      if (!playingNow().songs.length) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <AppContext.Provider value={app}>
      <div className="app" data-desk>
        <div className="app-view" key={path}>
          <MusicPlace path={path} />
        </div>
      </div>
    </AppContext.Provider>
  );
}
