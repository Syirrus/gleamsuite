"use client";
import * as React from "react";
import { Fingerprint, KeyRound, Lock, ScanFace, Trash2 } from "lucide-react";
import type { Passkey } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { lockIs } from "@/lib/lock";
import { canPasskey, isNo, keepPasskeyHere, makePasskey, passkeyHere, useWay } from "@/lib/passkeys";
import { LOCK_TIMES, aboutPasskey, placeOf, removePasskey, signOutDevice, useSignIns } from "@/lib/signIns";
import { ownSignIn } from "./install";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { Switch } from "./PlusSheet";
import { Sheet } from "./Sheet";

const icon = { size: 23, strokeWidth: 1.75, className: "shrink-0" } as const;
const FIRST = 300;

/** Face ID, when it asks, and the passkeys behind it. */
export function LockScreen() {
  const toast = useToast();
  const way = useWay();
  const { all, failed, load } = useSignIns();
  const [busy, setBusy] = React.useState(false);
  const [gone, setGone] = React.useState<Passkey | null>(null);
  /** What was just chosen, until the server has said so. */
  const [wish, setWish] = React.useState<{ after: number | null } | null>(null);
  React.useEffect(() => void ownSignIn().then(load), [load]);
  if (!all) {
    return (
      <>
        <ScreenBar big="Lock" />
        <div className="app-scroll pb-10">
          <h1 className="app-big">Lock</h1>
          {failed ? <Failed what="Your settings" again={() => void load()} /> : <ListGhost />}
        </div>
      </>
    );
  }
  const mine = all.devices.find((d) => d.current);
  const after = wish ? wish.after : (mine?.lock ?? null);
  const can = canPasskey(all.origin);
  const source = all.devices.find((d) => d.source);
  const Icon = !can ? Lock : way.by === "face" ? ScanFace : Fingerprint;

  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await what();
      await load();
    } catch (err) {
      if (!isNo(err)) toast(errorMessage(err), "error");
    } finally {
      setWish(null);
      setBusy(false);
    }
  };
  const change = (next: number | null) => {
    setWish({ after: next });
    void run(async () => {
      // The first time, the phone makes the key that its lock is opened with.
      if (next !== null && after === null && can && !(passkeyHere() && all.passkeys.length)) {
        try {
          await makePasskey();
        } catch (err) {
          if (isNo(err)) toast(`${way.name === "a passkey" ? "The passkey" : way.name} was not set up. Tap again to try once more.`);
          throw err;
        }
      }
      await api("/auth/lock", { method: "PUT", body: { after: next } });
      lockIs(next);
    });
  };
  return (
    <>
      <ScreenBar big="Lock" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Lock</h1>
        <div className="app-group">
          <Switch
            on={after !== null} disabled={busy} onChange={(on) => change(on ? FIRST : null)} icon={<Icon {...icon} />} label={can ? `Lock with ${way.name}` : "Lock with your password"}
            about="Asked for when you come back. Until then your server gives this app nothing, not even with the phone in someone else’s hands."
          />
          {after !== null && (
            <button type="button" className="app-row" disabled={busy} onClick={() => void run(() => api("/auth/lock", { body: {} }))}>
              <Lock {...icon} />
              <span>Lock now</span>
            </button>
          )}
        </div>
        {after !== null && (
          <>
            <h2 className="app-sec">Lock when I am away for</h2>
            <div className="app-seg" role="radiogroup" aria-label="Lock when I am away for">
              {LOCK_TIMES.map((t) => (
                <button key={t.s} type="button" role="radio" aria-checked={after === t.s} disabled={busy} onClick={() => after !== t.s && change(t.s)}>
                  {t.label}
                </button>
              ))}
            </div>
            <p className="app-hint px-[22px] pt-3">
              {after === 0 ? "You have ten seconds to come back, for example after taking a photo. " : ""}Requests go on while it is locked. Your password opens it too.
            </p>
          </>
        )}
        {!can && (
          <p className="app-hint px-[22px] pt-3">
            {window.location.origin === all.origin && window.isSecureContext
              ? "This browser knows no passkeys, so the lock opens with your password."
              : `${way.name === "a passkey" ? "A passkey" : way.name} works only at ${all.origin}, the address your server has in PUBLIC_WEB_URL${all.origin.startsWith("https:") ? "" : ", and that must start with https://"}. You are on ${window.location.origin}. Until then the lock opens with your password.`}
          </p>
        )}
        {after !== null && source && (
          <>
            <h2 className="app-sec">{placeOf(source)} on this phone</h2>
            <p className="app-hint px-[22px] pb-3">You are still signed in there too, from when you added the app. That sign-in has no lock.</p>
            <div className="px-[22px]">
              <button type="button" className="app-btn" data-wide disabled={busy} onClick={() => void run(async () => (await signOutDevice(source.id), toast(`${placeOf(source)} is signed out. The app stays signed in.`)))}>
                Sign {placeOf(source)} out
              </button>
            </div>
          </>
        )}
        {(all.passkeys.length > 0 || (can && after === null)) && (
          <>
            <h2 className="app-sec">Your passkeys</h2>
            {all.passkeys.length > 0 && (
              <div className="app-group">
                {all.passkeys.map((p) => (
                  <button key={p.id} type="button" className="app-row" onClick={() => setGone(p)}>
                    <KeyRound {...icon} />
                    <span>
                      <b>{p.name}</b>
                      <small>{aboutPasskey(p)}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <p className="app-hint px-[22px]">You sign in with these as well, without a password. Your face or finger stays on the phone: the server only learns that it was you.</p>
          </>
        )}
      </div>
      {gone && (
        <Sheet label={`Passkey ${gone.name}`} onClose={() => setGone(null)}>
          {(close) => (
            <>
              <h2>{gone.name}</h2>
              <p className="app-hint px-1.5 pb-4">
                {aboutPasskey(gone)}. Removed here, it opens nothing any more. Your phone may still list it among its passwords, where you can delete it too.
              </p>
              <button
                type="button" className="app-btn" data-bad data-wide
                onClick={() => {
                  close();
                  void run(async () => {
                    await removePasskey(gone.id);
                    if (all.passkeys.length === 1) keepPasskeyHere(false);
                  });
                }}
              >
                <Trash2 size={20} strokeWidth={1.75} /> Remove this passkey
              </button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
