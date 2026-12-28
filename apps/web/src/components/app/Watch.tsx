"use client";
import * as React from "react";
import { BellOff, CircleAlert, CircleCheck, Radar, RefreshCw } from "lucide-react";
import { shortWhen, WATCH_EVERY, type AddonServer, type WatchEvery } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { checkServer, ignoreProblem, watchServer } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { Switch } from "./PlusSheet";

const EVERY: Record<WatchEvery, string> = { 60: "Hourly", 360: "6 hours", 1440: "Daily" };

const ABOUT: Record<string, string> = { answers: "whether it answers reliably", disk: "how full the disks are", pool: "the storage pools and arrays", service: "the services that failed", container: "the containers that stopped or start over and over", restart: "whether it needs a restart" };
/** Asked in the app's own words: what a server calls things must not become something the person said. */
const asking = (problems: { kind: string }[]) => {
  const what = [...new Set(problems.map((p) => ABOUT[p.kind] ?? "how it is doing"))];
  return `The checks found something wrong on this server. Look at ${what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what.at(-1)}` : what[0]}. Why is that, and what can I do about it?`;
};

/** Looks at a server on a schedule, and what the last look found. */
export function Watch({ server, onAsk }: { server: AddonServer; onAsk?: (text: string) => void }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<"set" | "check" | "ignore" | null>(null);
  // The switch moves at once; the first look takes a few seconds.
  const [wanted, setWanted] = React.useState<WatchEvery | null | undefined>(undefined);
  const watch = server.watch ?? null;
  const every = wanted === undefined ? (watch?.every ?? null) : wanted;
  const attempt = async (as: "set" | "check" | "ignore", what: () => Promise<unknown>) => {
    setBusy(as);
    try {
      await what();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
      setWanted(undefined);
    }
  };
  const set = (to: WatchEvery | null) => {
    if (busy || to === every) return;
    setWanted(to);
    void attempt("set", () => watchServer(server.id, to));
  };
  const looking = busy === "check" || (busy === "set" && !watch);
  const bad = watch?.problems.filter((p) => !p.ignored) ?? [];
  const quiet = watch?.problems.filter((p) => p.ignored) ?? [];
  const Mark = bad.length ? CircleAlert : CircleCheck;
  const ignore = (key: string, on: boolean) => busy || void attempt("ignore", () => ignoreProblem(server.id, key, on));
  return (
    <>
      <h2 className="app-sec">Checks</h2>
      <div className="app-group">
        <Switch
          on={!!every} onChange={(on) => set(on ? 60 : null)} label="Watch this server"
          about="Tells you when it does not answer, a disk is nearly full, or a pool, service or container has a problem"
          icon={
            <i className="app-kind">
              <Radar size={21} strokeWidth={1.75} />
            </i>
          }
        />
        {every && (
          <div className="app-seg" role="radiogroup" aria-label="How often">
            {WATCH_EVERY.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={every === n} onClick={() => set(n)}>
                {EVERY[n]}
              </button>
            ))}
          </div>
        )}
        {every && watch?.checkedAt && (
          <div className="app-found" data-bad={bad.length ? "" : undefined} aria-live="polite">
            {bad.length ? (
              bad.map((p) => (
                <p key={p.key}>
                  <Mark size={18} strokeWidth={1.9} aria-hidden />
                  <span>
                    {p.text}. <small>Since {shortWhen(p.since).replace("Yesterday", "yesterday")}</small>
                  </span>
                  {p.can && (
                    <button type="button" className="app-link" aria-label={`Ignore: ${p.text}`} disabled={!!busy} onClick={() => ignore(p.key, true)}>
                      Ignore this
                    </button>
                  )}
                </p>
              ))
            ) : (
              <p>
                <Mark size={18} strokeWidth={1.9} aria-hidden /> <span>{watch.missed ? "It did not answer just now. Sys:Admin tries again in a few minutes." : quiet.length ? "Nothing else wrong" : "Nothing wrong"}</span>
              </p>
            )}
            {watch.refused && <p className="app-hint">{watch.refused}</p>}
            {watch.unseen.length > 0 && <p className="app-hint">Could not be looked at: {watch.unseen.join(", ")}.</p>}
            {!looking && onAsk && !!bad.length && !watch.refused && (
              <button type="button" className="app-chip" onClick={() => onAsk(asking(bad))}>
                Ask about this
              </button>
            )}
            {quiet.length > 0 && (
              <div className="app-quiet">
                {quiet.map((p) => (
                  <p key={p.key}>
                    <BellOff size={17} strokeWidth={1.75} aria-hidden />
                    <span>{p.text}</span>
                    <button type="button" className="app-link" aria-label={`Watch again: ${p.text}`} disabled={!!busy} onClick={() => ignore(p.key, false)}>
                      Watch again
                    </button>
                  </p>
                ))}
                <small>You hear nothing of {quiet.length > 1 ? "these until one gets worse, or is over and comes back" : "this until it gets worse, or is over and comes back"}.</small>
              </div>
            )}
          </div>
        )}
        {every && (
          <button type="button" className="app-row" style={{ minHeight: 52 }} disabled={!!busy} onClick={() => void attempt("check", () => checkServer(server.id))}>
            <RefreshCw size={20} strokeWidth={1.75} className={`shrink-0 text-muted ${looking ? "animate-spin" : ""}`} />
            <span>{looking ? "Checking" : watch?.refused ? "Try again" : "Check now"}</span>
            {watch?.checkedAt && !looking && <small className="!mt-0 shrink-0">{shortWhen(watch.checkedAt)}</small>}
          </button>
        )}
      </div>
      {every && watch && !watch.devices && <p className="app-hint px-[22px] pb-2">None of your devices gets notifications yet. Switch them on in the app’s settings; until then, what is wrong only shows here.</p>}
    </>
  );
}
