"use client";
import * as React from "react";
import { MUSIC, SYS_ADMIN, type AddonId, type AddonInfo, type AddonLogEntry, type AddonOutput, type AddonRunning, type AddonServer, type AddonSkill, type AddonUndoNow, type AddonUsers, type AddonWatch, type DocsChoice, type WatchEvery } from "@gleamsuite/core";
import { api, ApiError, errorMessage } from "./api";

/*
 * Addons, and the servers of Sys:Admin. One copy of each for the whole page, so that a server added in one place shows
 * in every other.
 */

/** One copy of something for the whole page: whoever shows it hears of every change. */
export function shared<T>(fetch: () => Promise<T>) {
  let now: { data: T | null; error: string | null } = { data: null, error: null };
  let turn = 0;
  const waiting = new Set<() => void>();
  const set = (next: typeof now) => {
    now = next;
    waiting.forEach((fn) => fn());
  };
  const load = async () => {
    const mine = ++turn;
    try {
      const data = await fetch();
      if (mine === turn) set({ data, error: null });
    } catch (err) {
      if (mine === turn) set({ data: now.data, error: errorMessage(err) });
    }
  };
  return {
    load,
    now: () => now,
    set: (data: T | null) => {
      turn++;
      set({ data, error: null });
    },
    subscribe: (fn: () => void) => {
      waiting.add(fn);
      return () => void waiting.delete(fn);
    },
  };
}
const EMPTY = { data: null, error: null };

/* ---- which addons this person has ---- */

const addons = shared(() => api<{ addons: AddonInfo[] }>("/addons").then((r) => r.addons));
/** The addons this person may use. `first` is what the page came with, so that the menu is right at once. */
export function useMyAddons(first: readonly AddonId[]): { sysAdmin: boolean; music: boolean } {
  const { data } = React.useSyncExternalStore(addons.subscribe, addons.now, () => EMPTY);
  const mine = data?.map((a) => a.id) ?? first;
  return { sysAdmin: mine.includes(SYS_ADMIN), music: mine.includes(MUSIC) };
}
/** What an admin sees and sets. Every other place hears of it. */
export const allAddons = () => api<{ addons: AddonInfo[] }>("/addons?all=1").then((r) => r.addons);
export async function setAddon(id: AddonInfo["id"], to: { on?: boolean; who?: AddonUsers; people?: string[]; agree?: boolean }): Promise<AddonInfo[]> {
  const { addons: all } = await api<{ addons: AddonInfo[] }>(`/addons/${id}`, { method: "PUT", body: to });
  void addons.load();
  return all;
}

/* ---- a person's servers ---- */

const BASE = `/addons/${SYS_ADMIN}/servers`;
const servers = shared(() => api<{ servers: AddonServer[] }>(BASE, { prompt: true }).then((r) => r.servers));
export function useServers(want = true): { servers: AddonServer[] | null; error: string | null; load: () => Promise<void> } {
  const { data, error } = React.useSyncExternalStore(servers.subscribe, servers.now, () => EMPTY);
  React.useEffect(() => void (want && servers.load()), [want]);
  return { servers: data, error, load: servers.load };
}
/** Ready before the list is opened. */
export const warmServers = () => void (servers.now().data || servers.load());

const put = (server: AddonServer) => {
  const all = servers.now().data ?? [];
  servers.set(all.some((s) => s.id === server.id) ? all.map((s) => (s.id === server.id ? { ...s, ...server } : s)) : [...all, server]);
  return server;
};
const ask = <T,>(at: string, body: object, method: "POST" | "PATCH" = "POST") => api<T>(`${BASE}${at}`, { method, body });

export const addServer = (o: { name: string; key?: string; passphrase?: string }) => ask<{ server: AddonServer }>("", o).then((r) => put(r.server));
export const renameServer = (id: string, name: string) => ask<{ server: AddonServer }>(`/${id}`, { name }, "PATCH").then((r) => put(r.server));
export async function removeServer(id: string): Promise<void> {
  await api(`${BASE}/${id}`, { method: "DELETE" });
  servers.set((servers.now().data ?? []).filter((s) => s.id !== id));
}
/** The server shows who it is; nobody signs in yet. */
export const connectServer = (id: string, o: { host: string; user: string }) => ask<{ fingerprint: string; file: string; known: boolean }>(`/${id}/connect`, o);
export const confirmServer = (id: string, o: { fingerprint: string; password?: string }) => ask<{ server: AddonServer }>(`/${id}/confirm`, o).then((r) => put(r.server));
export const refreshServer = (id: string) => ask<{ server: AddonServer }>(`/${id}/refresh`, {}).then((r) => put(r.server));
const watched = (id: string, watch: AddonWatch | null) => servers.set((servers.now().data ?? []).map((s) => (s.id === id ? { ...s, watch } : s)));
/** Has it looked at on a schedule, or not any more. The first look is made at once. */
export const watchServer = (id: string, every: WatchEvery | null) => api<{ watch: AddonWatch | null }>(`${BASE}/${id}/watch`, { method: "PUT", body: { every } }).then((r) => watched(id, r.watch));
/** Keeps quiet about something the checks found, until it is over or gets worse. */
export const ignoreProblem = (id: string, key: string, on: boolean) => api<{ watch: AddonWatch | null }>(`${BASE}/${id}/watch/ignore`, { method: "PUT", body: { key, on } }).then((r) => watched(id, r.watch));
export const checkServer = (id: string) => ask<{ watch: AddonWatch | null }>(`/${id}/watch/check`, {}).then((r) => watched(id, r.watch));
/** The password for sudo, for the addon alone. It is tried on the server at once. */
export const unlockServer = (id: string, password: string) => ask<{ ok: true }>(`/${id}/unlock`, { password });
export const ranOn = (id: string) => api<{ ran: AddonLogEntry[] }>(`${BASE}/${id}/ran`, { prompt: true }).then((r) => r.ran);

/** What a command wrote so far. Null before it begins and once it is over. */
export const watchCommand = (id: string, ask: string) => api<{ running: AddonRunning | null }>(`${BASE}/${id}/running/${ask}`).then((r) => r.running);

/** What the commands of one call wrote. It does not change any more, so it is fetched once. */
const written = new Map<string, Promise<(AddonOutput & { n: number })[]>>();
export async function outputOf({ id, n }: { id: string; n: number }): Promise<AddonOutput> {
  let one = written.get(id);
  if (!one) {
    if (written.size > 40) written.clear();
    written.set(id, (one = api<{ outputs: (AddonOutput & { n: number })[] }>(`/addons/${SYS_ADMIN}/output/${id}`).then((r) => r.outputs)));
    one.catch(() => written.delete(id));
  }
  const found = (await one).find((o) => o.n === n);
  if (!found) throw new Error("This is not kept any more.");
  return found;
}

/* ---- what can be taken back ---- */

const undos = new Map<string, ReturnType<typeof shared<AddonUndoNow[]>>>();
const undosAt = (server: string) => {
  let one = undos.get(server);
  if (!one) undos.set(server, (one = shared(() => api<{ undos: AddonUndoNow[] }>(`${BASE}/${server}/undos`).then((r) => r.undos))));
  return one;
};
export function useUndos(server: string): { undos: AddonUndoNow[] | null; load: () => Promise<void> } {
  const one = undosAt(server);
  const { data } = React.useSyncExternalStore(one.subscribe, one.now, () => EMPTY);
  React.useEffect(() => void one.load(), [one]);
  return { undos: data, load: one.load };
}
/** Puts the files back, or says which were changed again since. */
export const undoOn = (server: string, undo: string, anyway: boolean) => ask<{ undone: true } | { others: string[] }>(`/${server}/undo`, { undo, anyway });
/** Face ID or the password, unless they did that a moment ago. False when they would rather not. */
export const showItIsYou = async (): Promise<boolean> => {
  try {
    await api("/auth/sure", { method: "POST" });
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 428) return false;
    throw err;
  }
};

/* ---- what it goes by ---- */

const DOCS = `/addons/${SYS_ADMIN}/docs`;
export const docsNow = () => api<DocsChoice>(DOCS);
/** A folder of Drive with documentation, or null for none; and whether saved topics count. */
export const setDocs = (o: { folder?: string | null; topics?: boolean }) => api<DocsChoice>(DOCS, { method: "PUT", body: o });

/* ---- what it has learned ---- */

const SKILLS = `/addons/${SYS_ADMIN}/skills`;
const skills = shared(() => api<{ skills: AddonSkill[] }>(SKILLS).then((r) => r.skills));
/** Skills, with those that are offered and wait for a Keep. */
export function useSkills(): { skills: AddonSkill[] | null; load: () => Promise<void> } {
  const { data } = React.useSyncExternalStore(skills.subscribe, skills.now, () => EMPTY);
  return { skills: data, load: skills.load };
}
const learned = async (path: string, o: { method: "POST" | "PATCH" | "DELETE"; body?: object }) => skills.set((await api<{ skills: AddonSkill[] }>(`${SKILLS}${path}`, o)).skills);
export const keepSkill = (id: string) => learned(`/${id}/keep`, { method: "POST" });
export const changeSkill = (id: string, to: Partial<Pick<AddonSkill, "name" | "when" | "steps" | "finished" | "mind" | "on">> & { server?: string | null }) => learned(`/${id}`, { method: "PATCH", body: to });
export const dropSkill = (id: string) => learned(`/${id}`, { method: "DELETE" });
/** An AI outside the network may read them too. */
export const letSkillsOut = () => learned("/outside", { method: "POST" });

/* ---- in words ---- */

/** Which way there is to a server, by its address. */
export function wayTo(host: string): string {
  const [a, b] = host.split(".").map(Number) as [number, number];
  if (/\.ts\.net$/i.test(host) || (/^\d+\.\d+\.\d+\.\d+$/.test(host) && a === 100 && b >= 64 && b < 128) || /^fd7a:115c:a1e0:/i.test(host)) return "over Tailscale";
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) ? a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) : /^(localhost|[^.:]+|.*\.(local|lan|internal|home\.arpa))$/i.test(host) || /^(::1|f[cd]|fe80:)/i.test(host)) return "on your network";
  return "on the internet";
}
export const placeName = (s: Pick<AddonServer, "host" | "port" | "user">) => `${s.user}@${s.host.includes(":") ? `[${s.host}]` : s.host}${s.port === 22 ? "" : `:${s.port}`}`;
const gb = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString();
export const machine = (about: NonNullable<AddonServer["about"]>) => `${about.cpus} ${about.cpus === 1 ? "processor" : "processors"}, ${gb(about.memoryMb / 1024)} GB memory`;
export const disk = (about: NonNullable<AddonServer["about"]>) => `${gb(about.diskUsedGb)} of ${gb(about.diskGb)} GB used`;

export const ADDON_WHO: Record<AddonUsers, string> = { me: "Only me", admins: "Admins", chosen: "Chosen people" };
/** What is in the way, for an admin. */
export const addonState = ({ id, name, admin }: AddonInfo): string | null => ({
  ready: null,
  missing: `Not installed yet. It runs in a container of its own: the README says how to add it, under “${name}”.`,
  away: "Installed, but its container does not answer. Check that it runs.",
  refused: `Its container answers, but with another ${id === MUSIC ? "MUSIC_SECRET" : "SYSADMIN_SECRET"} than this server. Give both the same.`,
  changed: "It offers other tools than when you switched it on, so it stands still until you agree.",
})[admin!.state];
/** What each person has of it for themselves. */
export const addonOwn = (id: AddonId) => (id === MUSIC ? "Everyone sees the same music. Playlists and what plays are each person's own." : "Everyone has their own servers and keys. Nobody sees those of another, admins included.");
export const addonHome = (id: AddonId) => (id === MUSIC ? "/music" : "/sys-admin");
