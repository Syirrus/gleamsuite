"use client";
import * as React from "react";
import { ShieldCheck, TerminalSquare, TriangleAlert, Undo2 } from "lucide-react";
import { askGroups, askTitle, pageKind, serverNames, type AddonAsk } from "@gleamsuite/core";
import { errorMessage } from "@/lib/api";
import { showItIsYou, unlockServer } from "@/lib/addons";
import { useApp } from "./context";
import { docPlace, useOpenDoc } from "./DocFrom";

const asWho = (a: AddonAsk) => (a.admin ? `As administrator, with sudo of “${a.user}”` : `As “${a.user}”`);
/** What is said of a command on several servers: once when it is the same for all, else with the servers it is for. */
function where(group: AddonAsk[], of: (a: AddonAsk) => string[]): { what: string; on: string | null }[] {
  const all = new Map<string, string[]>();
  for (const a of group) for (const what of new Set(of(a))) all.set(what, [...(all.get(what) ?? []), a.server]);
  return [...all].map(([what, on]) => ({ what, on: on.length === group.length ? null : on.join(", ") }));
}

/**
 * Before a command runs on a server: exactly what would run, where, and as whom. The password for sudo goes from here
 * to Sys:Admin alone; the chat and the AI never have it.
 */
export function AskToRun({ asks, onPick }: { asks: AddonAsk[]; onPick: (yes: boolean, ids: string[]) => void }) {
  const { status } = useApp();
  const openDoc = useOpenDoc();
  const [busy, setBusy] = React.useState(false);
  const [trouble, setTrouble] = React.useState<string | null>(null);
  const locked = asks.filter((a, i) => a.password && asks.findIndex((x) => x.password && x.serverId === a.serverId) === i);
  const [words, setWords] = React.useState<Record<string, string>>({});
  // Tried and right: not sent again when another one was wrong.
  const open = React.useRef(new Set<string>());
  const id = React.useId();
  // Still there after a while, the answer did not arrive, and can be given again.
  const [picked, setPicked] = React.useState(false);
  React.useEffect(() => {
    const again = picked ? setTimeout(() => (setPicked(false), setBusy(false)), 5_000) : undefined;
    return () => clearTimeout(again);
  }, [picked]);
  // Showing who it is takes a while. When this card is gone by then, so is the yes.
  const there = React.useRef(false);
  React.useEffect(() => {
    there.current = true;
    return () => void (there.current = false);
  }, []);
  const pick = (yes: boolean) => {
    if (!there.current) return;
    setBusy(true);
    setPicked(true);
    onPick(yes, asks.map((a) => a.id));
  };
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setTrouble(null);
    try {
      // First who it is, then the password for the server: nothing is sent there for somebody else.
      if (sure && !(await showItIsYou())) {
        setTrouble("Not confirmed, so nothing ran.");
        return setBusy(false);
      }
      if (!there.current) return;
      for (const a of locked) {
        if (open.current.has(a.serverId)) continue;
        await unlockServer(a.serverId, words[a.serverId] ?? "");
        open.current.add(a.serverId);
      }
      setWords({});
      pick(true);
    } catch (err) {
      setTrouble(errorMessage(err));
      setBusy(false);
    }
  };
  const sure = asks.some((a) => a.sure);
  const groups = askGroups(asks);
  const missing = locked.some((a) => !open.current.has(a.serverId) && !words[a.serverId]);
  return (
    <form aria-label="A command waits for your yes" className="app-card app-run" data-in onSubmit={(e) => void go(e)}>
      {/* One that is higher than the screen is read from its top: the feed stops here, and Run comes into view after the commands. */}
      <i data-rest aria-hidden className="absolute top-0 h-28" />
      <p className="app-card-head flex gap-2.5">
        <TerminalSquare size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" /> <span className="min-w-0 break-words">{askTitle(asks)}</span>
      </p>
      <ol className="app-card-body grid gap-4">
        {groups.map((group, i) => {
          const a = group[0]!;
          return (
          <li key={a.id} className="grid min-w-0 gap-2.5">
            {groups.length > 1 && <b>Command {i + 1}</b>}
            <pre className="app-run-line">{a.command}</pre>
            {group.length === 1 ? (
              <p className="app-hint">
                {asks.some((x) => x.serverId !== a.serverId) && `On ${a.server}. `}
                {asWho(a)}
              </p>
            ) : (
              <ol className="app-run-on" aria-label="Where it runs, in this order">
                {group.map((x) => (
                  <li key={x.id}>
                    <b>{x.server}</b> <small>{asWho(x)}</small>
                  </li>
                ))}
              </ol>
            )}
            {a.from && (
              <p className="app-hint min-w-0 break-words">
                From{" "}
                <button type="button" className="font-semibold text-accent" onClick={() => openDoc(a.from!)}>
                  {a.from.title}
                </button>
                , {docPlace(a.from)}
                {a.from.url && pageKind(a.from.url) === "talk" && ". People wrote this in a forum, so look twice"}.
              </p>
            )}
            {/* After what the app knows of it, and as somebody's words: these are the model's, who may have been talked into them. */}
            {a.why && (
              <p className="break-words">
                <span className="text-muted">The AI says:</span> {a.why}
              </p>
            )}
            {where(group, (x) => x.warnings).map(({ what, on }) => (
              <p key={what} className="app-run-warn">
                <TriangleAlert size={16} strokeWidth={2} aria-hidden />{" "}
                <span>
                  {on && <b>On {on}: </b>}
                  {what}
                </span>
              </p>
            ))}
            {group.some((x) => x.guarded) && (
              <p className="app-run-safe">
                <ShieldCheck size={16} strokeWidth={2} aria-hidden /> <span>Sys:Admin then checks that it can still sign in. If not, {serverNames(group.filter((x) => x.guarded).map((x) => x.server))} {group.length > 1 ? "will take" : "takes"} the change back by itself.</span>
              </p>
            )}
            {where(group, (x) => (x.copies?.length ? [`${x.copies.slice(0, 3).join(", ")}${x.copies.length > 3 ? ` and ${x.copies.length - 3} more` : ""}`] : [])).map(({ what, on }) => (
              <p key={what} className="app-run-safe">
                <Undo2 size={16} strokeWidth={2} aria-hidden />{" "}
                <span>
                  {on && <b>On {on}: </b>}A copy is made first, so you can undo what it does to {what}.
                </span>
              </p>
            ))}
          </li>
          );
        })}
      </ol>
      {locked.map((a) => (
        <label key={a.serverId} className="app-run-pass">
          <span>
            Password of “{a.user}” on {a.server}
          </span>
          <input
            className="app-field" type="password" autoComplete="off" value={words[a.serverId] ?? ""} disabled={busy} aria-describedby={`${id}-p`} aria-invalid={!!trouble}
            onChange={(e) => setWords({ ...words, [a.serverId]: e.target.value })}
          />
        </label>
      ))}
      <div className="grid gap-1.5 px-[18px] pb-3.5">
        {locked.length > 0 && (
          <p id={`${id}-p`} className="app-hint">
            For sudo. It goes to Sys:Admin, never to the AI, and is forgotten 15 minutes after its last use.
          </p>
        )}
        {status && !status.local && <p className="app-hint">What {asks.length === 1 ? "it writes" : "they write"} goes to your AI service, which is outside your network.</p>}
        {sure && <p className="app-hint">You confirm this with Face ID, a fingerprint or your password.</p>}
        {asks.length > 1 && <p className="app-hint">{groups.length === 1 ? "It runs on one after the other and stops at the first where it fails." : "They run in this order and stop at the first that fails."}</p>}
        {trouble && (
          <p role="alert" className="text-danger">
            {trouble}
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5 px-[18px] pb-[18px]">
        <button type="button" className="app-btn" disabled={busy} onClick={() => pick(false)}>
          Don’t run
        </button>
        <button type="submit" className="app-btn" data-go disabled={busy || missing}>
          {busy && !picked ? "Checking" : "Run"}
        </button>
      </div>
    </form>
  );
}
