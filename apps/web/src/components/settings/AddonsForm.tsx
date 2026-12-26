"use client";
import * as React from "react";
import Link from "next/link";
import { Check, CircleAlert, Minus, Server } from "lucide-react";
import { ADDON_USERS, type AddonInfo } from "@gleamsuite/core";
import { Button, useToast } from "@gleamsuite/ui";
import { ADDON_STATE, ADDON_WHO, setAddon } from "@/lib/addons";
import { errorMessage } from "@/lib/api";

type Change = Parameters<typeof setAddon>[1];

function Addon({ a, people, busy, set }: { a: AddonInfo; people: { id: string; name: string; email: string }[]; busy: boolean; set: (to: Change) => void }) {
  const s = a.admin!;
  const wrong = ADDON_STATE[s.state];
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="rounded-xl border border-border bg-surface">
      <div className="flex items-start gap-3.5 p-4">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
          <Server size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={id} className="flex flex-wrap items-center gap-2 text-base font-semibold">
            {a.name}
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">Official{s.version ? `, ${s.version}` : ""}</span>
          </h2>
          <p className="mt-0.5 text-sm text-muted">{a.about}</p>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 py-1 text-sm font-medium">
          <input type="checkbox" role="switch" checked={s.on} disabled={busy || (!s.on && s.state !== "ready")} onChange={(e) => set({ on: e.target.checked })} />
          {s.on ? "On" : "Off"}
        </label>
      </div>
      {wrong && (
        <div role="status" className="mx-4 mb-4 flex gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <CircleAlert size={17} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0">
            {wrong}
            {s.state === "changed" && (
              <>
                <ul className="my-2 space-y-1">
                  {s.tools.filter((t) => t.fresh).map((t) => (
                    <li key={t.title}>
                      New or changed: <b className="font-medium">{t.title}</b>, {t.reads ? "which only reads" : "which changes something"}
                    </li>
                  ))}
                </ul>
                <Button variant="primary" disabled={busy} onClick={() => set({ agree: true })}>
                  Allow these
                </Button>
              </>
            )}
          </div>
        </div>
      )}
      {(s.on || s.can.length > 0) && (
        <div className="grid gap-5 border-t border-border p-4 sm:grid-cols-2">
          {s.on && (
            <fieldset disabled={busy}>
              <legend className="mb-2 text-sm font-medium">Who may use it</legend>
              <div className="space-y-1.5">
                {ADDON_USERS.map((w) => (
                  <label key={w} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}who`} checked={s.who === w} onChange={() => set({ who: w })} /> {ADDON_WHO[w]}
                  </label>
                ))}
              </div>
              {s.who === "chosen" && (
                <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto border-l border-border pl-3">
                  {people.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={s.people.includes(p.id)} onChange={(e) => set({ people: e.target.checked ? [...s.people, p.id] : s.people.filter((o) => o !== p.id) })} />
                      <span className="min-w-0 truncate" title={p.email}>
                        {p.name}
                      </span>
                    </label>
                  ))}
                  {!people.length && <p className="text-sm text-muted">There is nobody else here yet.</p>}
                </div>
              )}
              <p className="mt-2 text-xs text-muted">Everyone has their own servers and keys. Nobody sees those of another, admins included.</p>
            </fieldset>
          )}
          {s.can.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-medium">What it can do</h3>
              <ul className="space-y-2 text-sm">
                {s.can.map((c) => (
                  <li key={c.what} className="flex gap-2">
                    <Check size={15} className="mt-0.5 shrink-0 text-accent" />
                    <span>
                      <b className="font-medium">{c.what}</b>. <span className="text-muted">{c.about}</span>
                    </span>
                  </li>
                ))}
                {s.cannot && (
                  <li className="flex gap-2 text-muted">
                    <Minus size={15} className="mt-0.5 shrink-0" /> {s.cannot}
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
      {a.mine && s.state === "ready" && (
        <p className="border-t border-border px-4 py-3 text-sm">
          <Link href="/sys-admin" className="font-medium text-accent hover:underline">
            Open {a.name}
          </Link>
        </p>
      )}
    </section>
  );
}

/** More that the assistant can do: an admin switches it on and says who may use it. */
export function AddonsForm({ initial, people }: { initial: AddonInfo[]; people: { id: string; name: string; email: string }[] }) {
  const toast = useToast();
  const [all, setAll] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const set = async (a: AddonInfo, to: Change) => {
    setBusy(true);
    try {
      setAll(await setAddon(a.id, to));
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">More that the assistant can do. Each addon runs in a container of its own and is off until you switch it on.</p>
      {all.map((a) => (
        <Addon key={a.id} a={a} people={people} busy={busy} set={(to) => void set(a, to)} />
      ))}
    </div>
  );
}
