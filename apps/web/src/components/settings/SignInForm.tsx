"use client";
import * as React from "react";
import type { Passkey } from "@gleamsuite/core";
import { Button, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { canPasskey, isNo, keepPasskeyHere, makePasskey, useWay } from "@/lib/passkeys";
import { aboutDevice, aboutPasskey, removePasskey, signOutDevice, useSignIns } from "@/lib/signIns";

const LIST = "divide-y divide-border rounded-xl border border-border";
const ITEM = "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3";

/** Where the person is signed in, and the passkeys they sign in with. */
export function SignInForm() {
  const toast = useToast();
  const way = useWay();
  const { all, failed, load } = useSignIns();
  const [busy, setBusy] = React.useState(false);
  const run = async (what: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await what();
      if (done) toast(done);
      await load();
    } catch (err) {
      if (!isNo(err)) toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  if (!all) return failed ? <Button onClick={() => void load()}>Could not be loaded. Try again</Button> : <p className="text-sm text-muted">Loading…</p>;
  const can = canPasskey(all.origin);
  const rename = (p: Passkey) => {
    const name = window.prompt("What should this passkey be called?", p.name)?.trim();
    if (name && name !== p.name) void run(() => api(`/auth/passkeys/${encodeURIComponent(p.id)}`, { method: "PATCH", body: { name } }));
  };
  return (
    <div className="max-w-xl space-y-8">
      <section className="space-y-3">
        <h2 className="text-base font-semibold">Passkeys</h2>
        <p className="text-sm text-muted">Sign in with your face, your finger or your device’s code instead of a password. They stay on your device: this server keeps only what it needs to recognise them.</p>
        {all.passkeys.length > 0 && (
          <ul className={LIST}>
            {all.passkeys.map((p) => (
              <li key={p.id} className={ITEM}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{p.name}</span>
                  <span className="block text-sm text-muted">{aboutPasskey(p)}</span>
                </span>
                <Button size="sm" disabled={busy} onClick={() => rename(p)}>
                  Rename
                </Button>
                <Button size="sm" disabled={busy} onClick={() => window.confirm(`Remove the passkey “${p.name}”? It can no longer be used to sign in or unlock.`) && void run(async () => (await removePasskey(p.id), all.passkeys.length === 1 && keepPasskeyHere(false)), "Passkey removed")}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {can ? (
          <Button disabled={busy} onClick={() => void run(makePasskey, "This device has a passkey now")}>
            Add {way.name === "a passkey" ? "a passkey" : way.name} on this device
          </Button>
        ) : (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
            Passkeys belong to one address, and this server says its own is <span className="font-medium">{all.origin}</span>. You are on {window.location.origin}.{" "}
            {all.origin.startsWith("https:") ? "Open GleamSuite there to add one, or have an admin correct PUBLIC_WEB_URL." : "An admin can set the right one as PUBLIC_WEB_URL. It must start with https:// and have a name."}
          </p>
        )}
      </section>
      <section className="space-y-3">
        <h2 className="text-base font-semibold">Devices</h2>
        <p className="text-sm text-muted">Where you are signed in. Lost one? Sign it out here: what it has open closes, and it gets no more notifications.</p>
        <ul className={LIST}>
          {all.devices.map((d) => (
            <li key={d.id} className={ITEM}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {d.name}
                  {d.current && <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-normal text-muted">This one</span>}
                </span>
                <span className="block text-sm text-muted">{aboutDevice(d)}</span>
              </span>
              {!d.current && (
                <Button size="sm" disabled={busy} onClick={() => void run(() => signOutDevice(d.id), `${d.name} is signed out`)}>
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
