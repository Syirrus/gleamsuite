"use client";
import * as React from "react";
import { ownSignIn } from "@/components/app/install";
import { api } from "./api";
import { lockCover } from "./lock";

/*
 * Tells the server whether GleamSuite is in front here. While it is, this device needs no notification about what is on
 * its screen; and a device that locks counts the time from when it was left.
 */

const EVERY_MS = 60_000;
/** One that gets no answer, on a connection that died while the phone slept, does not hold up the next for longer. */
const SAY_MS = 8_000;
/** A tap on a notification leads here, whatever is open. The app on the phone goes there itself. */
export const GO = "gs:go";
/** This window, by a name of its own: another one may be in front while this one goes out of sight. */
const page = typeof crypto === "undefined" ? "" : Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36)).join("");

/** When this window was last touched. After a few minutes without, nobody may be there to see what is on it. */
let touchedAt = Date.now();
const NOBODY_MS = 3 * 60_000;
const later = new Set<string>();

let line: Promise<unknown> | null = null;
/** One after another: "away" must not overtake "here". And first of all, the app gets a sign-in of its own to say it with. */
const say = (what: "use" | "away", body: object) =>
  (line = (line ?? ownSignIn()).then(() => fetch(`/api/auth/${what}`, { method: "POST", credentials: "same-origin", keepalive: true, signal: AbortSignal.timeout(SAY_MS), headers: { "content-type": "application/json" }, body: JSON.stringify({ page, ...body }) })).then(
    (res) => what === "use" && (res.ok ? lockCover.fine() : res.status >= 500 && lockCover.unsure()),
    () => what === "use" && lockCover.unsure(),
  ));

export function Presence() {
  React.useEffect(() => {
    let touched = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const touch = () => {
      touched = true;
      touchedAt = Date.now();
      if (!later.size) return;
      const runs = [...later];
      later.clear();
      runs.forEach((run) => sawRun(run));
    };
    const here = () => {
      void say("use", { touched });
      touched = false;
    };
    const look = () => {
      clearInterval(timer);
      if (document.hidden) {
        lockCover.left();
        return void say("away", {});
      }
      lockCover.back();
      // Coming back is a use of its own.
      touch();
      here();
      timer = setInterval(here, EVERY_MS);
      void navigator.clearAppBadge?.().catch(() => {});
      // A tap on a notification may have brought them here, and not have got through.
      navigator.serviceWorker?.controller?.postMessage({ here: true });
    };
    const go = (e: MessageEvent<{ go?: string }>) => {
      const to = e.data?.go;
      // Only to a page of its own.
      if (typeof to !== "string" || !/^\/(?!\/)/.test(to)) return;
      navigator.serviceWorker.controller?.postMessage({ went: to });
      const here = window.location.pathname + window.location.search === to;
      if (window.dispatchEvent(new CustomEvent(GO, { detail: to, cancelable: true })) && !here) window.location.assign(to);
    };
    navigator.serviceWorker?.addEventListener("message", go);
    navigator.serviceWorker?.startMessages();
    look();
    document.addEventListener("visibilitychange", look);
    for (const e of ["pointerdown", "pointermove", "keydown", "wheel"]) window.addEventListener(e, touch, { passive: true, capture: true });
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
      for (const e of ["pointerdown", "pointermove", "keydown", "wheel"]) window.removeEventListener(e, touch, { capture: true });
      navigator.serviceWorker?.removeEventListener("message", go);
    };
  }, []);
  return null;
}

const seen = new Set<string>();
/**
 * The end of a run, or what it waits for, is on the screen: no device needs to tell of it. `told` in passing, it may
 * still be looked at. On a screen that was left on, it is seen once somebody is back at it.
 */
export function sawRun(run: string, told = false) {
  const key = `${run} ${told}`;
  if (seen.has(key) || document.hidden) return;
  if (Date.now() - touchedAt > NOBODY_MS) return void (!told && later.add(run));
  seen.add(key);
  api(`/ai/runs/${run}/seen`, { body: told ? { told } : {} }).catch(() => seen.delete(key));
}
