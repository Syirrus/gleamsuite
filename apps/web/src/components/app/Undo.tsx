"use client";
import * as React from "react";
import { Check, FileText, ShieldAlert, Undo2 } from "lucide-react";
import type { AddonLook, AddonUndo } from "@gleamsuite/core";
import { undoOn, unlockServer, useUndos } from "@/lib/addons";
import { errorMessage } from "@/lib/api";

/* What a command changed on a server, and the way back. The copies are on that server, never here. */

const HOW = { changed: "Changed", removed: "Deleted", made: "New" } as const;
const SHOWN = 4;

function Card({ undo, server }: { undo: AddonUndo; server: string }) {
  const { undos, load } = useUndos(undo.on);
  const [all, setAll] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [trouble, setTrouble] = React.useState<string | null>(null);
  const [others, setOthers] = React.useState<string[] | null>(null);
  const [password, setPassword] = React.useState("");
  const [typing, setTyping] = React.useState(false);
  const field = React.useId();
  const now = undos?.find((u) => u.id === undo.id);
  const gone = !!undos && !now;
  const files = all ? undo.files : undo.files.slice(0, SHOWN);
  const go = async (anyway: boolean) => {
    if (now?.password && !password) return setTyping(true);
    setBusy(true);
    setTrouble(null);
    try {
      if (now?.password) await unlockServer(undo.on, password);
      setPassword("");
      setTyping(false);
      const said = await undoOn(undo.on, undo.id, anyway);
      setOthers("others" in said ? said.others : null);
    } catch (err) {
      setTrouble(errorMessage(err));
    } finally {
      await load();
      setBusy(false);
    }
  };
  return (
    <section aria-label={`Changed on ${server}`} className="app-card">
      <p className="app-card-head">{now?.undone ? `Put back on ${server}` : `Changed on ${server}`}</p>
      <ul className="app-undo">
        {files.map((f) => (
          <li key={f.path}>
            <FileText size={18} strokeWidth={1.75} aria-hidden />
            <span>{f.path}</span>
            <small>{HOW[f.how]}</small>
          </li>
        ))}
      </ul>
      {files.length < undo.files.length && (
        <button type="button" className="app-row text-accent" style={{ minHeight: 48 }} onClick={() => setAll(true)}>
          <span>{undo.files.length - files.length} more</span>
        </button>
      )}
      <div className="grid gap-2.5 px-[18px] pt-1 pb-[18px]">
        {others && !now?.undone && (
          <p role="alert">
            {others.length === 1 ? "This file was" : "These files were"} changed again since: <b className="font-semibold [overflow-wrap:anywhere]">{others.join(", ")}</b>. Undo would take that away too.
          </p>
        )}
        {typing && now?.password && (
          <form id={field} className="grid gap-2" onSubmit={(e) => (e.preventDefault(), void go(!!others))}>
            <label className="text-[0.9375rem] font-semibold" htmlFor={`${field}-p`}>
              Password for sudo on {server}
            </label>
            <input id={`${field}-p`} className="app-field" type="password" autoComplete="off" autoFocus value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
          </form>
        )}
        {trouble && (
          <p role="alert" className="text-danger [overflow-wrap:anywhere]">
            {trouble}
          </p>
        )}
        {now?.undone ? (
          <p role="status" className="app-undone">
            <Check size={18} strokeWidth={2} aria-hidden /> Everything is as it was before.
          </p>
        ) : gone ? (
          <p className="app-hint">This cannot be undone any more.</p>
        ) : others && !typing ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button type="button" className="app-btn" disabled={busy} onClick={() => setOthers(null)}>
              Leave it
            </button>
            <button type="button" className="app-btn" data-bad disabled={busy} onClick={() => void go(true)}>
              {busy ? "Putting it back" : "Undo anyway"}
            </button>
          </div>
        ) : (
          <button type={typing ? "submit" : "button"} form={typing ? field : undefined} className="app-btn" data-wide disabled={!now || busy || (typing && !password)} onClick={typing ? undefined : () => void go(false)}>
            <Undo2 size={18} strokeWidth={1.9} aria-hidden /> {busy ? "Putting it back" : "Undo"}
          </button>
        )}
      </div>
    </section>
  );
}

/** One that was stopped, or never heard of again. What it changed is known on the server a little later. */
function Unheard({ open, server }: { open: { ask: string; on: string }; server: string }) {
  const { undos, load } = useUndos(open.on);
  const undo = undos?.find((u) => u.ask === open.ask);
  const found = !!undo;
  React.useEffect(() => {
    if (found) return;
    const again = [3_000, 10_000, 30_000].map((ms) => setTimeout(() => void load(), ms));
    return () => again.forEach(clearTimeout);
  }, [found, load]);
  return (
    <>
      <div className="app-note" role="note">
        This was cut off while it ran on {server}, so a part of it may be done.
      </div>
      {undo && <Card undo={{ id: undo.id, on: open.on, files: undo.files }} server={server} />}
    </>
  );
}

/** Under an answer, and with what ran on a server: each change there, with its way back. */
export function Undos({ looks }: { looks: AddonLook[] }) {
  return (
    <>
      {looks.map((l) => (l.undo ? <Card key={l.undo.id} undo={l.undo} server={l.server} /> : l.open ? <Unheard key={l.open.ask} open={l.open} server={l.server} /> : null))}
    </>
  );
}

/** The app says this itself, whatever the answer says: a change shut everybody out. */
export function ShutOut({ looks }: { looks: AddonLook[] }) {
  return looks.map(
    (l, i) =>
      l.shut && (
        <div key={i} className="app-note app-unseen" data-bad role="note">
          <ShieldAlert size={17} strokeWidth={1.9} aria-hidden />
          <div>
            <p>
              <b>Nobody could sign in to {l.server} after this.</b>{" "}
              {l.shut.back ? `So ${l.server} took the change back by itself. The way in is as it was.` : `${l.server} should take the change back by itself within a few minutes. That could not be seen yet.`}
            </p>
            <p className="app-hint">{l.shut.why}</p>
          </div>
        </div>
      ),
  );
}
