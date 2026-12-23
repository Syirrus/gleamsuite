"use client";
import * as React from "react";
import { milesIn, type MapView, type Point } from "@gleamsuite/core";
import { api } from "./api";

/*
 * Where the person is, for "near me" and for routes. Nothing is looked up from their network address: they either let
 * the browser say it, which asks them itself, or type a town. Only the choice is kept, and only in this browser; the
 * position itself stays in this page's memory and is gone when it closes.
 */

/** `device`: the browser may be asked each time. `town`: always this one. */
export type Whereabouts = { way: "device" } | { way: "town"; name: string };

const KEY = "gleamsuite.whereabouts";
const EVENT = "gs:whereabouts";

const raw = () => {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
};

function read(kept: string): Whereabouts | null {
  try {
    const v = JSON.parse(kept) as { way?: unknown; name?: unknown };
    if (v.way === "device") return { way: "device" };
    return v.way === "town" && typeof v.name === "string" && v.name.trim() ? { way: "town", name: v.name.trim().slice(0, 120) } : null;
  } catch {
    return null;
  }
}

export const whereabouts = () => read(raw());

export function keepWhereabouts(next: Whereabouts | null) {
  if (next?.way !== "device") position = null;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: asked again next time */
  }
  window.dispatchEvent(new Event(EVENT));
}

const onChange = (changed: () => void) => {
  window.addEventListener(EVENT, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener("storage", changed);
  };
};
export function useWhereabouts(): Whereabouts | null {
  const kept = React.useSyncExternalStore(onChange, raw, () => "");
  return React.useMemo(() => read(kept), [kept]);
}

/** Browsers give a position only to pages opened over https, or on this computer itself. */
export const canLocate = () => typeof window !== "undefined" && window.isSecureContext && "geolocation" in navigator;

let position: { at: number; point: Point } | null = null;

/** The position the browser gives, after asking the person. Rejects with words for them when there is none. */
export function locate(): Promise<Point> {
  if (position && Date.now() - position.at < 5 * 60_000) return Promise.resolve(position.point);
  if (!canLocate()) return Promise.reject(new Error("This browser gives a location only over a secure address (https). Type a town instead."));
  return new Promise((resolve, reject) =>
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        position = { at: Date.now(), point: { lat: coords.latitude, lon: coords.longitude } };
        resolve(position.point);
      },
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? "The browser did not share your location. Allow it for this site, or type a town."
              : "Your location could not be found just now. Type a town instead.",
          ),
        ),
      { enableHighAccuracy: false, timeout: 12_000, maximumAge: 5 * 60_000 },
    ),
  );
}

/** The start for a map, from what the person chose: the browser's position, or the town they typed, looked up. */
export async function startOf(kept: Whereabouts): Promise<NonNullable<MapView["from"]>> {
  if (kept.way === "device") return { ...(await locate()), label: "", me: true };
  const { map } = await api<{ map: MapView | null }>("/ai/places", { body: { of: kept.name, one: true, lang: pageLanguage() } });
  const at = map?.places[0];
  if (!at) throw new Error(`"${kept.name}" was not found on the map. Try it with the country, or a larger town nearby.`);
  return { lat: at.lat, lon: at.lon, label: kept.name, me: true };
}

/** A position good to about a kilometre: enough to find what is near, too little to point at a home. */
export const rough = (p: Point): Point => ({ lat: Number(p.lat.toFixed(2)), lon: Number(p.lon.toFixed(2)) });

/** Whether distances read best in miles here. */
export const usesMiles = () => milesIn(Intl.DateTimeFormat().resolvedOptions().timeZone ?? "");
export const pageLanguage = () => /^[a-z]{2,3}/.exec(typeof navigator === "undefined" ? "" : navigator.language.toLowerCase())?.[0] ?? "en";
