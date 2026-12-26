"use client";
import * as React from "react";
import { Check, ChevronDown, Plus, Server } from "lucide-react";
import type { AddonServer } from "@gleamsuite/core";
import { useServers } from "@/lib/addons";
import { AddServer } from "./AddServer";
import { Sheet } from "./Sheet";

/**
 * The server that a question is about: `chip` for the box it is written in, where a tap chooses another or all of them,
 * and the `sheet` for that. With `on` undefined there is nothing to choose.
 * It stands beside the box, which folds up and takes its chips along once something else has the focus.
 */
export function useServerPick(on: string | null | undefined, onPick: (id: string | null) => void): { chip: React.ReactNode; sheet: React.ReactNode } {
  const { servers } = useServers(on !== undefined);
  const [open, setOpen] = React.useState<"pick" | "add" | null>(null);
  const ready = servers?.filter((s) => s.ready) ?? [];
  const chosen = ready.find((s) => s.id === on);
  const row = (s: AddonServer | null, close: () => void) => (
    <button key={s?.id ?? ""} type="button" role="radio" aria-checked={(chosen?.id ?? null) === (s?.id ?? null)} className="app-row" onClick={() => (onPick(s?.id ?? null), close())}>
      <Server size={22} strokeWidth={1.75} className="shrink-0" />
      <span>
        <b>{s?.name ?? "All servers"}</b>
        <small>{s ? s.about?.os : "It works out which one you mean"}</small>
      </span>
      {(chosen?.id ?? null) === (s?.id ?? null) && <Check size={20} strokeWidth={2} className="shrink-0 text-accent" />}
    </button>
  );
  if (!servers || on === undefined) return { chip: null, sheet: null };
  return {
    chip: (
      // The box keeps the focus until the tap is done: without it, it folds up under the finger.
      <button type="button" className="app-tag" onPointerDown={(e) => e.preventDefault()} aria-label={`About ${chosen?.name ?? "all servers"}. Choose another server`} onClick={() => setOpen(ready.length ? "pick" : "add")}>
        {ready.length ? (chosen?.name ?? "All servers") : "Add a server"} <ChevronDown size={14} aria-hidden />
      </button>
    ),
    sheet:
      open === "pick" ? (
        <Sheet label="Which server" onClose={() => setOpen((o) => (o === "pick" ? null : o))}>
          {(close) => (
            <>
              <h2>Which server?</h2>
              <div role="radiogroup" aria-label="Servers">
                {ready.length > 1 && row(null, close)}
                {ready.map((s) => row(s, close))}
              </div>
              <button type="button" className="app-row text-accent" onClick={() => setOpen("add")}>
                <Plus size={22} strokeWidth={1.75} className="shrink-0" /> <span>Add a server</span>
              </button>
            </>
          )}
        </Sheet>
      ) : open === "add" ? (
        <AddServer onClose={() => setOpen(null)} onAsk={(s) => onPick(s.id)} />
      ) : null,
  };
}
