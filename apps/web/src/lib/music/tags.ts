"use client";
import * as React from "react";
import type { musicTags as tags } from "@gleamsuite/core";
import { shared } from "@/lib/addons";
import { api } from "@/lib/api";
import { get, stateSoon } from "./library";
import { MUSIC_API } from "./player";

/* Covers and tags that are looked up: what the screens for it ask of the server. Only for admins. */

const TAGS = `${MUSIC_API}/tags`;
const EMPTY = { data: null, error: null };
const state = shared(() => get<tags.TagState>("/tags"));
let filled = 0;
function take(next: tags.TagState): tags.TagState {
  // Some more is shown by now, or less.
  if (filled !== next.filled) stateSoon();
  filled = next.filled;
  state.set(next);
  return next;
}
/** Asked again while it is on, so that one sees it getting on. */
export function useTagState(): { state: tags.TagState | null; error: string | null } {
  const { data, error } = React.useSyncExternalStore(state.subscribe, state.now, () => EMPTY);
  const on = !!data?.on;
  React.useEffect(() => {
    const load = () => !document.hidden && void get<tags.TagState>("/tags").then(take, () => {});
    void state.load();
    if (!on) return;
    const t = setInterval(load, 4_000);
    return () => clearInterval(t);
  }, [on]);
  return { state: data, error };
}
export const switchTags = async (on: boolean) => take(await api<tags.TagState>(TAGS, { method: "PUT", body: { on } }));
export const answer = async (find: string, what: "yes" | "no" | "undo") => {
  const { album, ...next } = await api<tags.TagState & { album?: string }>(`${TAGS}/finds/${find}/${what}`, { method: "POST", body: {} });
  take(next);
  if (what !== "no") stateSoon();
  return album;
};
export const undoAll = async () => take(await api<tags.TagState>(`${TAGS}/undo`, { method: "POST", body: {} }));
export const findsOf = (what: tags.FindState, offset: number) => get<{ total: number; finds: tags.TagFind[] }>(`/tags/finds?state=${what}&offset=${offset}&limit=50`);
export interface Choices {
  title: string;
  artist: string | null;
  asked: { title: string; artist: string } | null;
  /** What was taken for it before. */
  find: string | null;
  choices: tags.TagChoice[];
}
export const choicesFor = (album: string, by?: { title: string; artist: string }) => get<Choices>(`/tags/albums/${album}${by ? `?${new URLSearchParams(by)}` : ""}`);
export const choose = async (album: string, release: string, parts: tags.Part[]) => {
  const { album: now } = await api<{ album: string }>(`${TAGS}/albums/${album}`, { method: "POST", body: { release, parts } });
  await stateSoon();
  return now;
};
export const pictureUrl = (name: string) => `/api${TAGS}/picture?name=${encodeURIComponent(name)}`;
