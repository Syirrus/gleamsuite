"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BookSearch, Clock, HardDrive, LogOut, Monitor, Moon, Music, Search, Server, Settings, Star, Sun, Trash2, Users } from "lucide-react";
import { cleanWallpaper, formatBytes, type AddonId, type Branding, type User, type Wallpaper } from "@gleamsuite/core";
import { Avatar, Menu, ProgressBar, WorkspaceLogo, cn, useToast } from "@gleamsuite/ui";
import { DRIVE_CHANGED } from "@/components/assistant/AssistantHost";
import { useMyAddons, useServers } from "@/lib/addons";
import { api, errorMessage } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { WALLPAPER_CHANGED, wallpaperFill } from "@/lib/wallpaper";
import { SearchList } from "./SearchList";
import { WallpaperLayer } from "./Wallpaper";
import { TasksSection } from "@/components/jobs/TaskList";
import { SpeakButton, SpokenMark, useSpokenField } from "@/components/editor/DictationMark";
import { MusicOpen } from "@/components/music/bits";
import { useAssistant } from "@/components/assistant/context";
import { useVoice } from "@/lib/dictation";
import { UnsentNotice } from "@/components/editor/UnsentEdits";
import { signOutHere } from "@/lib/signOut";

const NAV = [
  { href: "/drive", view: null, label: "My Drive", short: "Drive", icon: HardDrive },
  { href: "/search", view: null, label: "Re:Search", short: "Re:Search", icon: BookSearch },
  { href: "/drive?view=shared", view: "shared", label: "Shared with me", short: "Shared", icon: Users },
  { href: "/drive?view=recent", view: "recent", label: "Recent", short: "Recent", icon: Clock },
  { href: "/drive?view=starred", view: "starred", label: "Starred", short: "Starred", icon: Star },
  { href: "/drive?view=trash", view: "trash", label: "Trash", short: "Trash", icon: Trash2 },
];

const SERVERS = { href: "/sys-admin", view: null, label: "Sys:Admin", short: "Servers", icon: Server };
const SONGS = { href: "/music", view: null, label: "Music", short: "Music", icon: Music };
/* Only for those who have Music. */
const PlayerBar = dynamic(() => import("@/components/music/Playing").then((m) => m.PlayerBar), { ssr: false });
const QueuePanel = dynamic(() => import("@/components/music/Playing").then((m) => m.QueuePanel), { ssr: false });
const NowPlaying = dynamic(() => import("@/components/music/Playing").then((m) => m.NowPlaying), { ssr: false });
/** The servers, under their entry in the menu while one is there. */
function ServerList({ pathname, onCount }: { pathname: string; onCount: (shown: number) => void }) {
  const { servers } = useServers();
  const ready = servers?.filter((s) => s.ready) ?? [];
  const shown = Math.min(ready.length, 5);
  React.useEffect(() => {
    onCount(shown);
    return () => onCount(0);
  }, [shown, onCount]);
  if (!shown) return null;
  return (
    <ul className="mb-1 ml-[1.35rem] max-h-[10rem] space-y-0.5 overflow-y-auto border-l border-border pl-2.5">
      {ready.map((s) => {
        const href = `/sys-admin/server/${s.id}`;
        return (
          <li key={s.id}>
            <Link href={href} aria-current={pathname === href ? "page" : undefined} className={cn("block truncate rounded-md px-2.5 py-1.5 text-[13px]", pathname === href ? "font-medium text-accent" : "text-muted hover:bg-surface-2 hover:text-text")}>
              {s.name}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Searching and what came of it: one place in the menu, for the search page and the record of each topic. */
const atSearch = (pathname: string) => pathname.startsWith("/search") || pathname.startsWith("/research");
/** On the search page a click on its entry goes back to the start page, at once. From elsewhere it opens where it was left. */
const toStart = (e: React.MouseEvent, href: string, pathname: string, home: () => void) => {
  if (href !== "/search" || !pathname.startsWith("/search") || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  home();
};

export const UserContext = React.createContext<User | null>(null);
export const useUser = () => React.useContext(UserContext)!;

/** Header with the workspace logo, search and account menu, plus the Drive sidebar. */
export function AppShell({ user, branding, addons, children }: { user: User; branding: Branding; /** Those this person may use. */ addons: AddonId[]; children: React.ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const [theme, setTheme] = useTheme();
  const [quota, setQuota] = React.useState({ used: user.usedBytes, total: user.quotaBytes });
  const view = params.get("view");
  const inSettings = pathname.startsWith("/settings");
  const { home } = useAssistant();
  const atServers = pathname.startsWith("/sys-admin");
  const { sysAdmin: hasServers, music: hasMusic } = useMyAddons(addons);
  const atMusic = pathname.startsWith("/music");
  const openMusic = React.useCallback(
    (path = "") => {
      const to = `/music${path ? `/${path}` : ""}`;
      // Within Music the address changes and nothing is asked of the server: see MusicPage.tsx.
      if (!window.location.pathname.startsWith("/music")) router.push(to);
      else if (window.location.pathname !== to) window.history.pushState({ gsBelow: true }, "", to);
    },
    [router],
  );
  const [listed, setListed] = React.useState(0);
  const places = [...NAV.slice(0, 2), ...(hasServers ? [SERVERS] : []), ...(hasMusic ? [SONGS] : []), ...NAV.slice(2)];
  const isAt = (item: (typeof NAV)[number]): boolean | null => (item.href === SERVERS.href ? atServers : item.href === SONGS.href ? atMusic : item.href === "/search" ? atSearch(pathname) : null);

  // The wallpaper shows behind My Drive and Re:Search; a change anywhere (settings, the assistant) shows at once.
  const [wall, setWall] = React.useState<Wallpaper>(() => cleanWallpaper(user.wallpaper));
  React.useEffect(() => setWall(cleanWallpaper(user.wallpaper)), [user.wallpaper]);
  React.useEffect(() => {
    const onChange = (e: Event) => setWall(cleanWallpaper((e as CustomEvent<Wallpaper>).detail));
    window.addEventListener(WALLPAPER_CHANGED, onChange);
    return () => window.removeEventListener(WALLPAPER_CHANGED, onChange);
  }, []);
  const walled = !!wallpaperFill(wall) && (pathname.startsWith("/drive") || atSearch(pathname));
  // On the page itself, so panels drawn outside the shell (the assistant, Re:Search) turn to glass too.
  React.useEffect(() => {
    document.documentElement.classList.toggle("gs-wall", walled);
    return () => document.documentElement.classList.remove("gs-wall");
  }, [walled]);

  /** What was said replaces what was searched for, and is looked up at once: a search changes nothing. */
  const searchForm = React.useRef<HTMLFormElement>(null);
  const searchField = React.useRef<HTMLInputElement>(null);
  const { voice } = useVoice();
  const spoken = useSpokenField(searchField, { whole: true, onSaid: () => searchForm.current?.requestSubmit() });

  // Uploads and deletes change usage; the Drive browser announces them with this event.
  React.useEffect(() => {
    const refresh = () =>
      api<{ user: User }>("/auth/me")
        .then(({ user: u }) => setQuota({ used: u.usedBytes, total: u.quotaBytes }))
        .catch(() => {});
    window.addEventListener("gs:quota", refresh);
    return () => window.removeEventListener("gs:quota", refresh);
  }, []);

  const search = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get("q") ?? "").trim();
    router.push(q ? `/drive?q=${encodeURIComponent(q)}` : "/drive");
  };

  const toast = useToast();
  const [overBin, setOverBin] = React.useState(false);
  const toTrash = async (data: string) => {
    let ids: string[];
    try {
      ids = (JSON.parse(data) as unknown[]).filter((v): v is string => typeof v === "string").slice(0, 500);
    } catch {
      return;
    }
    const done = await Promise.allSettled(ids.map((id) => api(`/files/${id}`, { method: "PATCH", body: { trashed: true } })));
    const moved = done.filter((d) => d.status === "fulfilled").length;
    const failed = done.find((d): d is PromiseRejectedResult => d.status === "rejected");
    if (moved) toast(`Moved ${moved} ${moved === 1 ? "item" : "items"} to the trash`);
    if (failed) toast(errorMessage(failed.reason), "error");
    window.dispatchEvent(new Event(DRIVE_CHANGED));
  };

  const signOut = () => signOutHere(user.id);

  const pct = quota.total > 0 ? (quota.used / quota.total) * 100 : 0;

  return (
    <UserContext.Provider value={user}>
    <MusicOpen.Provider value={hasMusic ? openMusic : null}>
      {walled && <WallpaperLayer wall={wall} />}
      {/* The glass is also on the shell itself, so it shows from the first paint, before scripts run. Clipped, and the
          frame for hidden labels far down a list: those would make the page longer than the screen, and a link to a
          place in it would then push the header away. */}
      <div className={cn("relative flex h-dvh flex-col overflow-clip", walled && "gs-wall")}>
        <header className="gs-glass relative z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-3 md:gap-4 md:px-4">
          <Link href="/drive" aria-label={branding.workspaceName} className="flex shrink-0 items-center rounded-md py-1 md:w-52">
            <span className="hidden md:contents">
              <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} />
            </span>
            <span className="contents md:hidden">
              <WorkspaceLogo showName={false} name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} />
            </span>
          </Link>
          <form ref={searchForm} onSubmit={search} role="search" {...spoken.boxProps} className="gs-speakable max-w-2xl flex-1 rounded-lg">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              key={params.get("q") ?? ""}
              ref={searchField}
              name="q"
              type="search"
              defaultValue={params.get("q") ?? ""}
              placeholder="Search file names and contents"
              aria-label="Search files"
              className="h-10 w-full rounded-lg border border-transparent text-ellipsis bg-surface-2 pl-9 text-sm placeholder:text-muted focus:border-accent focus:bg-surface focus:outline-none"
              style={{ paddingRight: !voice ? 12 : spoken.state === "on" ? 76 : 44 }}
            />
            {voice && (
              <div className="absolute inset-y-0 right-1 flex items-center">
                <SpeakButton spoken={spoken} label="Say what to search for" />
              </div>
            )}
            <SpokenMark spoken={spoken} />
          </form>
          <div className="ml-auto">
            <Menu
              align="end"
              trigger={
                <button aria-label="Account menu" className="rounded-full focus-visible:outline-2 focus-visible:outline-accent">
                  <Avatar name={user.name} color={user.color} size={32} />
                </button>
              }
              items={[
                { label: `${user.name} (${user.email})`, disabled: true },
                { label: "Settings", icon: <Settings size={15} />, onSelect: () => router.push("/settings"), separator: true },
                // When an admin has fixed the look for everyone, light or dark is not a personal choice.
                ...(branding.themeLocked
                  ? []
                  : [
                      { label: `Light theme${theme === "light" ? " ✓" : ""}`, icon: <Sun size={15} />, onSelect: () => setTheme("light"), separator: true },
                      { label: `Dark theme${theme === "dark" ? " ✓" : ""}`, icon: <Moon size={15} />, onSelect: () => setTheme("dark") },
                      { label: `Match system${theme === "system" ? " ✓" : ""}`, icon: <Monitor size={15} />, onSelect: () => setTheme("system") },
                    ]),
                { label: "Sign out", icon: <LogOut size={15} />, onSelect: signOut, separator: true },
              ]}
            />
          </div>
        </header>

        <div className="flex min-h-0 flex-1">
          <nav aria-label="Drive" style={{ "--gs-more-places": `${(hasServers ? 2.4 : 0) + (hasMusic ? 2.4 : 0) + listed * 2.1}rem` } as React.CSSProperties} className="gs-glass hidden w-60 shrink-0 flex-col overflow-y-auto border-r border-border bg-surface p-3 md:flex">
            <ul className="space-y-0.5">
              {places.map((item) => {
                const active = isAt(item) ?? (!inSettings && pathname.startsWith("/drive") && (item.view ? view === item.view : !view && !params.get("q") && pathname === "/drive"));
                // Files dragged from the list can be dropped on the Trash.
                const bin = item.view === "trash";
                return (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={(e) => toStart(e, item.href, pathname, home)}
                      onDragOver={(e) => {
                        if (!bin || !e.dataTransfer.types.includes("application/x-gleamsuite-files")) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        setOverBin(true);
                      }}
                      onDragLeave={() => bin && setOverBin(false)}
                      onDrop={(e) => {
                        if (!bin || !e.dataTransfer.types.includes("application/x-gleamsuite-files")) return;
                        e.preventDefault();
                        setOverBin(false);
                        void toTrash(e.dataTransfer.getData("application/x-gleamsuite-files"));
                      }}
                      className={cn(
                        "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium",
                        bin && overBin ? "bg-danger/10 text-danger ring-1 ring-danger" : active ? "bg-accent/10 text-accent" : "text-text hover:bg-surface-2",
                      )}
                    >
                      <item.icon size={17} /> {item.label}
                    </Link>
                    {item.href === "/search" && atSearch(pathname) && <SearchList pathname={pathname} onCount={setListed} />}
                    {item === SERVERS && atServers && <ServerList pathname={pathname} onCount={setListed} />}
                  </li>
                );
              })}
            </ul>
            <TasksSection />
            <div className="mt-auto space-y-2 px-3 pb-2">
              <ProgressBar value={pct} />
              <p className="text-xs text-muted">
                {formatBytes(quota.used)} of {formatBytes(quota.total)} used
              </p>
              <Link href="/settings" className={cn("flex items-center gap-2 pt-2 text-sm font-medium hover:text-accent", inSettings ? "text-accent" : "text-muted")}>
                <Settings size={15} /> Settings
              </Link>
            </div>
          </nav>
          <main className="flex min-w-0 flex-1 flex-col">
            {children}
            {/* Below the list: it can appear a while after the page did, and nothing above may move under the pointer. */}
            {pathname.startsWith("/drive") && <UnsentNotice userId={user.id} />}
            {hasMusic && <PlayerBar always={atMusic} />}
          </main>
          {hasMusic && atMusic && <QueuePanel />}
          {hasMusic && <NowPlaying />}
        </div>

        {/* On phones the sidebar is replaced by a bar along the bottom. */}
        <nav aria-label="Drive" className="gs-glass flex shrink-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
          {places.map((item) => {
            const active = isAt(item) ?? (!inSettings && pathname.startsWith("/drive") && (item.view ? view === item.view : !view && !params.get("q")));
            return (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={(e) => toStart(e, item.href, pathname, home)}
                className={cn("flex min-w-0 flex-1 flex-col items-center gap-0.5 px-1 py-2 text-[11px] font-medium", active ? "text-accent" : "text-muted")}
              >
                <item.icon size={19} />
                <span className="truncate">{item.short}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </MusicOpen.Provider>
    </UserContext.Provider>
  );
}
