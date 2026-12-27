"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Fingerprint, LogOut, ScanFace } from "lucide-react";
import type { Branding } from "@gleamsuite/core";
import { WorkspaceLogo } from "@gleamsuite/ui";
import { ApiError, api, errorMessage, patience } from "./api";
import { canPasskey, isNo, passkeyHere, stopAsking, useWay, wasDropped, withPasskey, wrongAddress } from "./passkeys";
import { signOutHere } from "./signOut";

/*
 * The lock, as the person sees it. The server is what locks: from then on it answers "locked" to whatever this device
 * asks, and every request made here waits until it is open again. The cover hides what was on the screen meanwhile. It
 * comes down as soon as the app is left, so that there is little to see where a phone lists its open apps.
 */

type Phase = "open" | "covered" | "locked" | "confirm";
/** The server's own least, in seconds. See LEAST_LOCK there. */
const LEAST_S = 10;

let phase: Phase = "open";
/** Seconds away after which this device locks; null when it does not. */
let after: number | null = null;
let left = 0;
const listeners = new Set<() => void>();
const waiting = new Set<(yes: boolean) => void>();
/** The requests that wait for the lock, by what cancels them. */
const held = new Set<AbortSignal>();
const go = (to: Phase) => {
  if (phase === to) return;
  phase = to;
  listeners.forEach((fn) => fn());
};
const settle = (yes: boolean) => {
  const all = [...waiting];
  waiting.clear();
  all.forEach((fn) => fn(yes));
};
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

/** Resolves when the lock is open again. */
export const opened = (signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      waiting.delete(done);
      reject(new DOMException("Cancelled", "AbortError"));
    };
    const done = () => {
      signal?.removeEventListener("abort", stop);
      resolve();
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener("abort", stop);
    waiting.add(done);
    go("locked");
  });
/** What they are asked for. */
let about: "account" | "server" = "account";
/** Asks the person to show that it is them, before a change to how they sign in. False when they would rather not. */
const confirmed = (line: string) =>
  new Promise<boolean>((resolve) => {
    waiting.add(resolve);
    about = /^\/api\/(?:auth\/sure|addons\/)/.test(line) ? "server" : "account";
    if (phase !== "locked") go("confirm");
  });

/** This device has a lock from now on, or none any more. */
export const lockIs = (seconds: number | null) => void (after = seconds);

/** Presence says when the app is left and when it is back. */
export const lockCover = {
  left: () => {
    left = Date.now();
    if (after !== null && phase === "open") go("covered");
  },
  /** Back so soon that it cannot have locked, it opens at once. Otherwise once the server has said so. */
  back: () => void (phase === "covered" && Date.now() - left < Math.max(after ?? 0, LEAST_S) * 1000 - 3_000 && go("open")),
  fine: () => void (phase === "covered" && !document.hidden && go("open")),
  /** The server cannot be asked. What it may have locked meanwhile stays covered until it can. */
  unsure: () => void (phase === "covered" && !document.hidden && go("locked")),
};

if (typeof window !== "undefined" && !("gsLock" in window)) {
  Object.assign(window, { gsLock: true });
  patience.held = (line) => held.has(line);
  // One place for every request there is: what is refused because of the lock is asked again when it is open.
  const plain = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return plain(input, init);
    for (;;) {
      const res = await plain(input, init);
      if (res.status === 423) {
        const line = init?.signal;
        if (line) held.add(line);
        await opened(line).finally(() => line && held.delete(line));
      }
      else if (res.status !== 428 || !(await confirmed(input))) return res;
    }
  };
}

/** As large as in the app, wherever the lock shows. */
const BUTTON = "flex h-13 w-full items-center justify-center gap-2.5 rounded-full bg-accent px-5 text-[1.0625rem] font-semibold text-accent-fg transition-transform active:scale-[0.98] disabled:opacity-60";
const FIELD = "h-13 w-full rounded-full border border-border bg-surface px-5 text-center text-[1.0625rem] text-text outline-none placeholder:text-muted focus:border-accent";

interface Ways {
  locked: boolean;
  passkeys: boolean;
  origin: string;
}
/** There are passkeys, but they belong to another address. */
interface Known extends Ways {
  elsewhere: boolean;
}

function Ask({ to, name, onDone, onCancel }: { to: "unlock" | "confirm"; name: string; onDone: () => void; onCancel: () => void }) {
  const way = useWay();
  const [ways, setWays] = React.useState<Known | null>(null);
  const [typing, setTyping] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const running = React.useRef(false);
  const done = React.useRef(onDone);
  React.useLayoutEffect(() => {
    done.current = onDone;
  });
  const look = React.useCallback(async () => {
    const now = await api<Ways>("/auth/lock", { prompt: true });
    // It could not be asked before, and turns out not to be locked at all.
    if (to === "unlock" && !now.locked) return void done.current();
    const passkeys = now.passkeys && canPasskey(now.origin);
    setWays({ ...now, passkeys, elsewhere: now.passkeys && window.location.origin !== now.origin });
    setError(null);
    return passkeys;
  }, [to]);
  const face = React.useCallback(
    async (alone: boolean) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setError(null);
      const from = Date.now();
      let again = false;
      try {
        await withPasskey(to, (passkey) => api(`/auth/${to}`, { body: { passkey } }));
        done.current();
      } catch (err) {
        // Some phones refuse in the first moment after coming back.
        again = alone && isNo(err) && Date.now() - from < 700;
        if (!again && !isNo(err) && !wasDropped(err)) setError(errorMessage(err));
      } finally {
        running.current = false;
        setBusy(false);
      }
      return again;
    },
    [to],
  );
  React.useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      if (document.hidden) return;
      try {
        // Asked without a tap only where a passkey is known to be. Elsewhere the phone would offer to fetch one from another device.
        if (!(await look()) || !live || !passkeyHere()) return;
        if ((await face(true)) && live) timer = setTimeout(() => live && !document.hidden && void face(true), 500);
      } catch (err) {
        if (!live) return;
        if (err instanceof ApiError && err.status === 401) return void window.location.reload();
        setError("Your GleamSuite does not answer. Check the connection, and that you can reach it from here.");
        timer = setTimeout(() => void start(), 3_000);
      }
    };
    // Face ID does not go on in an app that is out of sight.
    const see = () => {
      clearTimeout(timer);
      if (document.hidden) stopAsking();
      else void start();
    };
    void start();
    document.addEventListener("visibilitychange", see);
    window.addEventListener("online", see);
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", see);
      window.removeEventListener("online", see);
      stopAsking();
    };
  }, [look, face]);
  const password = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${to}`, { body: { password: new FormData(form).get("password") } });
      done.current();
    } catch (err) {
      setError(errorMessage(err));
      form.reset();
    } finally {
      setBusy(false);
    }
  };
  const Icon = way.by === "face" ? ScanFace : Fingerprint;
  const byHand = typing || (ways && !ways.passkeys);
  const text = "min-h-11 px-4 text-[0.9375rem] font-medium";
  return (
    <div className="flex w-full max-w-xs flex-col items-center gap-3" data-lock-ask>
      <p className="mb-3 text-center text-[1.0625rem] text-muted">{to === "unlock" ? `${name} is locked` : about === "server" ? "This can delete something, or change who gets in to your server. Please show that it is you." : "This changes how an account can be used. Please show that it is you."}</p>
      {ways?.passkeys && !typing && (
        <button type="button" className={BUTTON} disabled={busy} onClick={() => void face(false)}>
          <Icon size={22} strokeWidth={1.75} /> {to === "unlock" ? "Unlock with" : "Use"} {way.name}
        </button>
      )}
      {byHand && (
        <form method="post" onSubmit={(e) => void password(e)} className="flex w-full flex-col gap-3">
          <input name="password" type="password" required autoComplete="current-password" placeholder="Your password" aria-label="Your password" autoFocus={typing} className={FIELD} />
          <button type="submit" className={BUTTON} disabled={busy}>
            {to === "unlock" ? "Unlock" : "Continue"}
          </button>
        </form>
      )}
      {ways?.elsewhere && <p className="text-center text-sm break-words text-muted">{wrongAddress(ways.origin, way.name)}</p>}
      {error && (
        <p role="alert" className="text-center text-sm text-danger">
          {error}
        </p>
      )}
      {ways?.passkeys && (
        <button type="button" className={`${text} text-accent`} onClick={() => (stopAsking(), setError(null), setTyping(!typing))}>
          {typing ? `Use ${way.name}` : "Use your password"}
        </button>
      )}
      {to === "confirm" ? (
        <button type="button" className={`${text} text-muted`} onClick={onCancel}>
          Cancel
        </button>
      ) : (
        ways && (
          <button type="button" className={`${text} mt-6 flex items-center gap-2 text-muted`} onClick={() => void signOutHere(null, window.location.pathname)}>
            <LogOut size={16} strokeWidth={1.75} /> Sign out
          </button>
        )
      )}
    </div>
  );
}

/**
 * Takes the text cursor out of a document before the cover comes, and returns what puts it back. Left to the browser,
 * only the focus comes back, and the editor takes no more typing. Ordinary fields need no help.
 */
function setAside(): () => void {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.isContentEditable) return () => {};
  const { anchorNode: a, anchorOffset: x, focusNode: b, focusOffset: y } = document.getSelection()!;
  el.blur();
  return () => {
    if (!el.isConnected) return;
    el.focus({ preventScroll: true });
    if (a && b && el.contains(a) && el.contains(b) && x <= (a.nodeValue ?? a.childNodes).length && y <= (b.nodeValue ?? b.childNodes).length) document.getSelection()!.setBaseAndExtent(a, x, b, y);
  };
}

/** Lies over everything, also over open dialogs. `locked` is how the server had it when it made this page. */
export function LockHost({ locked, seconds, branding }: { locked: boolean; seconds: number | null; branding: Pick<Branding, "workspaceName" | "logoUrl" | "logoDarkUrl"> }) {
  const router = useRouter();
  const now = React.useSyncExternalStore(subscribe, () => phase, () => (locked ? "locked" : "open") as Phase);
  const box = React.useRef<HTMLDialogElement>(null);
  const putBack = React.useRef(() => {});
  React.useLayoutEffect(() => {
    if (!locked) lockIs(seconds);
    if (locked) go("locked");
    // The page has come again, this time with everything in it.
    else if (phase === "locked" && !waiting.size) go("open");
  }, [locked, seconds]);
  const up = now !== "open";
  React.useLayoutEffect(() => {
    const el = box.current!;
    if (up) {
      el.getAnimations().forEach((a) => a.cancel());
      if (!el.open) {
        putBack.current = setAside();
        el.showModal();
      }
      return;
    }
    if (!el.open) return;
    const fade = el.animate({ opacity: [1, 0] }, { duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200, easing: "ease-out", fill: "forwards" });
    fade.onfinish = () => {
      if (phase === "open") {
        el.close();
        putBack.current();
      }
      fade.cancel();
    };
  }, [up]);
  const open = () => {
    settle(true);
    // Made while it was locked, the page has nothing in it yet.
    if (locked) router.refresh();
    else go("open");
  };
  const icon = { name: branding.workspaceName, logoUrl: branding.logoUrl, logoDarkUrl: branding.logoDarkUrl, showName: false };
  return (
    <dialog
      ref={box} aria-label={now === "confirm" ? "Confirm that it is you" : `${branding.workspaceName} is locked`} onCancel={(e) => (e.preventDefault(), phase === "confirm" && (settle(false), go("open")))}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col items-center justify-center gap-7 border-0 bg-bg px-8 text-text outline-none open:flex backdrop:bg-bg" data-lock={now}
    >
      <WorkspaceLogo {...icon} size={68} />
      {(now === "locked" || now === "confirm") && (
        <Ask key={now} to={now === "locked" ? "unlock" : "confirm"} name={branding.workspaceName} onDone={now === "locked" ? open : () => (settle(true), go("open"))} onCancel={() => (settle(false), go("open"))} />
      )}
    </dialog>
  );
}

/** Where a page of the web version leads while it is locked: back to it, once it is open. */
export function UnlockPage({ next }: { next: string }) {
  React.useEffect(() => {
    let live = true;
    void api("/auth/me").then(
      () => live && window.location.replace(next),
      () => live && window.location.replace(`/login?next=${encodeURIComponent(next)}`),
    );
    return () => {
      live = false;
    };
  }, [next]);
  return null;
}
