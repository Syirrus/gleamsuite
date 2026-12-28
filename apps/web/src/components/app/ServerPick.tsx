"use client";
import * as React from "react";
import { Check, ChevronDown, ListChecks, Plus, Server } from "lucide-react";
import { addonChoiceOf, chosenServers, MAX_SERVERS_AT_ONCE, serverNames, SYS_ADMIN, type AddonChoice, type AddonServer } from "@gleamsuite/core";
import { useServers } from "@/lib/addons";
import { AddServer } from "./AddServer";
import { Sheet } from "./Sheet";

/** Ticks several servers. Nothing is chosen before the button below says so. */
function Several({ ready, chosen, onDone }: { ready: AddonServer[]; chosen: AddonServer[]; onDone: (ids: string[]) => void }) {
  const [ids, setIds] = React.useState(() => chosen.map((s) => s.id));
  const full = ids.length >= MAX_SERVERS_AT_ONCE;
  const every = ready.length <= MAX_SERVERS_AT_ONCE;
  return (
    <>
      <h2>Which servers?</h2>
      <div role="group" aria-label="Servers">
        {ready.map((s) => {
          const on = ids.includes(s.id);
          return (
            <button key={s.id} type="button" role="checkbox" aria-checked={on} disabled={!on && full} className="app-row" onClick={() => setIds(on ? ids.filter((i) => i !== s.id) : [...ids, s.id])}>
              <Server size={22} strokeWidth={1.75} className="shrink-0" />
              <span>
                <b>{s.name}</b>
                <small>{s.about?.os}</small>
              </span>
              <i className="app-tick" data-on={on || undefined}>
                <Check size={15} strokeWidth={2.75} aria-hidden />
              </i>
            </button>
          );
        })}
      </div>
      {!every && <p className="app-hint px-[22px] pt-2">{MAX_SERVERS_AT_ONCE} at most.</p>}
      <div className={every ? "grid grid-cols-2 gap-2.5 px-[18px] pt-3" : "grid px-[18px] pt-3"}>
        {every && (
          <button type="button" className="app-btn" onClick={() => setIds(ids.length === ready.length ? [] : ready.map((s) => s.id))}>
            {ids.length === ready.length ? "None" : "Select all"}
          </button>
        )}
        <button type="button" className="app-btn" data-go disabled={!ids.length} onClick={() => onDone(ready.filter((s) => ids.includes(s.id)).map((s) => s.id))}>
          {ids.length > 1 ? `Use ${ids.length} servers` : "Use this server"}
        </button>
      </div>
    </>
  );
}

/**
 * The server that a question is about, or several: `chip` for the box it is written in, where a tap chooses, and the
 * `sheet` for that. With no `choice` there is nothing to choose.
 * It stands beside the box, which folds up and takes its chips along once something else has the focus.
 */
export function useServerPick(choice: AddonChoice | undefined, onPick: (choice: AddonChoice) => void): { chip: React.ReactNode; sheet: React.ReactNode } {
  const { servers } = useServers(!!choice);
  const [open, setOpen] = React.useState<"pick" | "several" | "add" | null>(null);
  const ready = servers?.filter((s) => s.ready) ?? [];
  const chosen = choice ? chosenServers(ready, choice) : [];
  const one = chosen.length === 1 ? chosen[0]!.id : null;
  const take = (ids: string[]) => onPick(addonChoiceOf(SYS_ADMIN, ids));
  const row = (s: AddonServer | null, close: () => void) => {
    const on = s ? one === s.id : !chosen.length;
    return (
      <button key={s?.id ?? ""} type="button" role="radio" aria-checked={on} className="app-row" onClick={() => (take(s ? [s.id] : []), close())}>
        <Server size={22} strokeWidth={1.75} className="shrink-0" />
        <span>
          <b>{s?.name ?? "Any server"}</b>
          <small>{s ? s.about?.os : "The AI works out which one you mean"}</small>
        </span>
        {on && <Check size={20} strokeWidth={2} className="shrink-0 text-accent" />}
      </button>
    );
  };
  if (!servers || !choice) return { chip: null, sheet: null };
  const name = chosen.length === 1 ? chosen[0]!.name : chosen.length ? (chosen.length === ready.length ? `All ${ready.length} servers` : `${chosen.length} servers`) : "Any server";
  return {
    chip: (
      // The box keeps the focus until the tap is done: without it, it folds up under the finger.
      <button type="button" className="app-tag" onPointerDown={(e) => e.preventDefault()} aria-label={`About ${chosen.length > 1 ? serverNames(chosen.map((s) => s.name)) : name}. Choose another server`} onClick={() => setOpen(!ready.length ? "add" : chosen.length > 1 ? "several" : "pick")}>
        {ready.length ? name : "Add a server"} <ChevronDown size={14} aria-hidden />
      </button>
    ),
    sheet:
      open === "pick" || open === "several" ? (
        <Sheet label="Which server" onClose={() => setOpen((o) => (o === "add" ? o : null))}>
          {(close) =>
            open === "several" ? (
              <Several ready={ready} chosen={chosen} onDone={(ids) => (take(ids), close())} />
            ) : (
              <>
                <h2>Which server?</h2>
                <div role="radiogroup" aria-label="Servers">
                  {ready.length > 1 && row(null, close)}
                  {ready.map((s) => row(s, close))}
                </div>
                {ready.length > 1 && (
                  <button type="button" className="app-row text-accent" onClick={() => setOpen("several")}>
                    <ListChecks size={22} strokeWidth={1.75} className="shrink-0" /> <span>Choose several</span>
                  </button>
                )}
                <button type="button" className="app-row text-accent" onClick={() => setOpen("add")}>
                  <Plus size={22} strokeWidth={1.75} className="shrink-0" /> <span>Add a server</span>
                </button>
              </>
            )
          }
        </Sheet>
      ) : open === "add" ? (
        <AddServer onClose={() => setOpen(null)} onAsk={(s) => take([s.id])} />
      ) : null,
  };
}
