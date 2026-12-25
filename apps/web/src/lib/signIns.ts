"use client";
import * as React from "react";
import { shortWhen, type Device, type Passkey } from "@gleamsuite/core";
import { api } from "./api";

/* What the settings show of how someone signs in: their passkeys and their devices. */

export interface SignIns {
  devices: Device[];
  passkeys: Passkey[];
  /** The address that passkeys belong to. */
  origin: string;
}

export function useSignIns(): { all: SignIns | null; failed: boolean; load: () => Promise<void> } {
  const [all, setAll] = React.useState<SignIns | null>(null);
  const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(async () => {
    try {
      const [{ devices }, { passkeys, origin }] = await Promise.all([api<Pick<SignIns, "devices">>("/auth/devices"), api<Pick<SignIns, "passkeys" | "origin">>("/auth/passkeys")]);
      setAll({ devices, passkeys, origin });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  React.useEffect(() => void load(), [load]);
  return { all, failed, load };
}

export const signOutDevice = (id: string) => api(`/auth/devices/${id}`, { method: "DELETE" });
export const removePasskey = (id: string) => api(`/auth/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });

export const LOCK_TIMES = [
  { s: 0, label: "At once", words: "as soon as you leave" },
  { s: 60, label: "1 min", words: "after 1 minute" },
  { s: 300, label: "5 min", words: "after 5 minutes" },
  { s: 900, label: "15 min", words: "after 15 minutes" },
  { s: 3600, label: "1 hour", words: "after 1 hour" },
] as const;
const when = (at: string) => shortWhen(at).replace(/^Yesterday$/, "yesterday");
const lockWords = (s: number) => LOCK_TIMES.find((t) => t.s === s)?.words ?? `after ${Math.round(s / 60)} minutes`;

export const placeOf = (d: Device) => (d.app ? "App" : d.browser || "Browser");
/** "App · last used Tue · locks after 5 minutes" */
export const aboutDevice = (d: Device) => [placeOf(d), d.current ? "in use now" : `last used ${when(d.seenAt)}`, d.lock === null ? "" : `locks ${lockWords(d.lock)}`].filter(Boolean).join(" · ");
export const aboutPasskey = (p: Passkey) => [p.usedAt ? `last used ${when(p.usedAt)}` : `made ${when(p.createdAt)}`, p.synced ? "on your other devices too" : "on that device only"].join(" · ");
