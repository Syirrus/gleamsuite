"use client";
import * as React from "react";
import { api } from "@/lib/api";
import { phoneOf } from "./install";

/*
 * Notifications on this device. The browser gives an address, the server sends to it. What the person chose is kept by
 * the server; a note here says for whom this device signed up, so that it can sign up again by itself when its address
 * or the server's key has changed.
 */

export interface PushHere {
  key: string;
  device: string;
  /** `problem`: why the last notification could not be sent, in words. */
  here: { detail: boolean; problem?: string } | null;
  mail: { ready: boolean; on: boolean };
}
/** What stands in the way, if anything: no secure address, not on the home screen yet, a browser without it, or the person said no. */
export type PushHurdle = "address" | "install" | "browser" | "denied" | null;

const NOTE = "gleamsuite.push";
const ASKED = "gleamsuite.push.asked";
interface Note {
  user: string;
  device: string;
  detail: boolean;
}
const note = (): Note | null => {
  try {
    return JSON.parse(localStorage.getItem(NOTE) ?? "null") as Note | null;
  } catch {
    return null;
  }
};
const keep = (key: string, value: unknown) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
};

export function hurdle(installed: boolean): PushHurdle {
  if (!window.isSecureContext) return "address";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return phoneOf(navigator.userAgent, navigator.maxTouchPoints) === "iphone" && !installed ? "install" : "browser";
  return Notification.permission === "denied" ? "denied" : null;
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
const undecided = () => {
  try {
    return window.isSecureContext && "PushManager" in window && "Notification" in window && Notification.permission === "default" && !localStorage.getItem(ASKED);
  } catch {
    return false;
  }
};
/** Whether this device could tell the person and they have not said yet whether it should. */
export const useUndecided = () => React.useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), undecided, () => false);
export const askedOnce = () => {
  keep(ASKED, true);
  changed();
};

const sameKey = (s: PushSubscription, key: string) => {
  const has = s.options.applicationServerKey;
  return !!has && btoa(String.fromCharCode(...new Uint8Array(has))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") === key;
};

async function signUp(user: string, now: PushHere, detail?: boolean): Promise<{ detail: boolean } | null> {
  const worker = await navigator.serviceWorker.ready;
  let address = await worker.pushManager.getSubscription();
  if (address && !sameKey(address, now.key)) {
    await address.unsubscribe();
    address = null;
  }
  address ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: now.key });
  const { endpoint, keys } = address.toJSON();
  const { here } = await api<{ here: { detail: boolean } | null }>("/push", { method: "PUT", body: { address: { endpoint, keys: { p256dh: keys!.p256dh, auth: keys!.auth } }, detail } });
  keep(NOTE, { user, device: now.device, detail: here!.detail } satisfies Note);
  return here;
}

/** Signs this device up. Must be called with a tap: only then does a phone ask the person. False when they said no. */
export async function turnOn(user: string, detail?: boolean): Promise<boolean> {
  const says = await Notification.requestPermission();
  askedOnce();
  if (says !== "granted") return false;
  await signUp(user, await api<PushHere>("/push"), detail);
  changed();
  return true;
}

/** On this device only: the server forgets it with the sign-in. */
export const dropPush = async () => {
  keep(NOTE, null);
  if (!("serviceWorker" in navigator)) return;
  const worker = await navigator.serviceWorker.getRegistration("/m");
  await (await worker?.pushManager?.getSubscription())?.unsubscribe();
};
export async function turnOff(): Promise<void> {
  await api("/push", { method: "DELETE" });
  await dropPush().catch(() => {});
  changed();
}
export async function showDetail(user: string, detail: boolean): Promise<void> {
  const { here } = await api<{ here: { detail: boolean } | null }>("/push", { method: "PUT", body: { detail } });
  const was = note();
  if (here && was) keep(NOTE, { ...was, user, detail: here.detail });
}

/** At each opening: puts right what has changed meanwhile, and says how it stands. */
export async function pushNow(user: string): Promise<PushHere> {
  const now = await api<PushHere>("/push");
  const was = note();
  if (!was || !("PushManager" in window)) return now;
  if (was.user !== user || Notification.permission !== "granted") {
    if (now.here) await api("/push", { method: "DELETE" }).catch(() => {});
    await dropPush().catch(() => {});
    return { ...now, here: null };
  }
  const worker = await navigator.serviceWorker.ready;
  const address = await worker.pushManager.getSubscription();
  const good = !!address && sameKey(address, now.key);
  // Same sign-in and same address, but the server has none: it was switched off for this device from another one.
  if (!now.here && good && was.device === now.device) {
    await dropPush().catch(() => {});
    return now;
  }
  return { ...now, here: now.here && good && was.device === now.device ? now.here : await signUp(user, now, now.here?.detail ?? was.detail) };
}

/** This chat is open: what was told of it has been seen. */
export async function clearTold(chat: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  const worker = await navigator.serviceWorker.getRegistration("/m");
  for (const n of (await worker?.getNotifications?.({ tag: chat })) ?? []) n.close();
}
