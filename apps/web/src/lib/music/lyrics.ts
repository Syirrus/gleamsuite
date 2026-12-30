"use client";
import * as React from "react";
import type { musicLyrics } from "@gleamsuite/core";
import { api, errorMessage } from "@/lib/api";
import { get } from "./library";
import { MUSIC_API } from "./player";

/* The words of the song that plays. They are asked for when someone wants to see them, and not before. */

const MOST = 40;
const kept = new Map<string, musicLyrics.SongLyrics>();
/** Off or on again: what was not found may be found now. */
const forget = () => [...kept].forEach(([id, l]) => l.lyrics?.kind !== "timed" && kept.delete(id));

export interface Told {
  id: string;
  /** Null while it is on its way. */
  words: musicLyrics.SongLyrics | null;
  error: string | null;
}
export function useLyrics(id: string, on: boolean): Told | null {
  const [told, setTold] = React.useState<Told | null>(null);
  React.useEffect(() => {
    if (!on) return;
    let live = true;
    const say = (o: Omit<Told, "id">) => live && setTold({ id, ...o });
    const had = kept.get(id);
    if (had) return void say({ words: had, error: null });
    get<musicLyrics.SongLyrics>(`/songs/${id}/words`).then(
      (words) => {
        kept.set(id, words);
        if (kept.size > MOST) kept.delete(kept.keys().next().value!);
        say({ words, error: null });
      },
      (err) => say({ words: null, error: errorMessage(err) }),
    );
    return () => {
      live = false;
    };
  }, [id, on]);
  return !on ? null : told?.id === id ? told : { id, words: null, error: null };
}

export const lyricsLookup = () => get<{ on: boolean }>("/lyrics").then((r) => r.on);
export const switchLookup = async (on: boolean) => {
  const { on: now } = await api<{ on: boolean }>(`${MUSIC_API}/lyrics`, { method: "PUT", body: { on } });
  forget();
  return now;
};
