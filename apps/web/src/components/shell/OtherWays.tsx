"use client";
import * as React from "react";
import { browserSupportsWebAuthnAutofill } from "@simplewebauthn/browser";
import { Button, Input } from "@gleamsuite/ui";
import { isInstalled } from "@/components/app/install";
import { api, errorMessage } from "@/lib/api";
import { canPasskey, isNo, passkeyHere, stopAsking, useWay, wasDropped, withPasskey, wrongAddress } from "@/lib/passkeys";

const LINK = "font-medium text-accent hover:underline";
const enter = (passkey: object) => api("/auth/passkeys/signin", { body: { passkey, app: isInstalled() } });

/** Signing in without a password: with a passkey, or with a code from a computer that is signed in. */
export function OtherWays({ origin, onIn }: { origin?: string; onIn: () => void }) {
  const way = useWay();
  const [can, setCan] = React.useState(false);
  const [here, setHere] = React.useState(false);
  /** It worked on this device before, and the server has another address since. */
  const [elsewhere, setElsewhere] = React.useState(false);
  const [step, setStep] = React.useState<"none" | "type" | "wait">("none");
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const done = React.useRef(onIn);
  React.useLayoutEffect(() => {
    done.current = onIn;
  });

  // A passkey of this device is offered above the keyboard, like a saved password.
  React.useEffect(() => {
    if (origin && passkeyHere() && window.location.origin !== origin) setElsewhere(true);
    if (!origin || !canPasskey(origin)) return;
    setCan(true);
    setHere(passkeyHere());
    let live = true;
    void browserSupportsWebAuthnAutofill()
      .then(async (yes) => {
        if (!yes || !live) return;
        await withPasskey("signin", enter, { autofill: true });
        done.current();
      })
      .catch((err) => live && !isNo(err) && !wasDropped(err) && setError(errorMessage(err)));
    return () => {
      live = false;
      stopAsking();
    };
  }, [origin]);
  const face = async () => {
    setBusy(true);
    setError(null);
    try {
      await withPasskey("signin", enter);
      done.current();
    } catch (err) {
      if (!isNo(err)) setError(errorMessage(err));
      setBusy(false);
    }
  };

  const use = React.useCallback(async (text: string) => {
    setError(null);
    setBusy(true);
    try {
      const { wait } = await api<{ wait: string }>("/auth/code/use", { body: { code: text } });
      setStep("wait");
      for (;;) {
        // Somebody agrees on the computer meanwhile.
        const { ok } = await api<{ ok: boolean }>("/auth/code/wait", { body: { wait, app: isInstalled() } });
        if (ok) return done.current();
        await new Promise((r) => setTimeout(r, 1_500));
      }
    } catch (err) {
      setError(errorMessage(err));
      setStep("type");
      setBusy(false);
    }
  }, []);
  // The code may come along with the address, behind the #, which no server gets to see.
  React.useEffect(() => {
    const given = /^#code=([\w-]{8,9})$/.exec(window.location.hash)?.[1];
    if (!given) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    void use(given);
  }, [use]);

  const alert = error && (
    <p role="alert" className="text-center text-sm text-danger">
      {error}
    </p>
  );
  if (step === "wait") {
    return (
      <p role="status" className="rounded-lg bg-surface-2 p-3 text-center text-sm">
        Now agree on your computer. This page goes on by itself.
      </p>
    );
  }
  return (
    <div className="space-y-3">
      {can && (
        <Button className="w-full" disabled={busy} onClick={() => void face()}>
          Sign in with {here ? way.name : "a passkey"}
        </Button>
      )}
      {elsewhere && <p className="text-center text-sm break-words text-muted">{wrongAddress(origin!, way.name)}</p>}
      {step === "type" ? (
        <div className="space-y-2">
          <p className="text-sm text-muted">On a computer where you are signed in, open Settings › Phone app. It shows a code for you.</p>
          <div className="flex gap-2">
            <Input
              value={code} aria-label="Code from your computer" placeholder="ABCD-2345" autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9} className="text-center tracking-widest"
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (code.trim()) void use(code);
              }}
            />
            <Button disabled={busy || code.replace(/\W/g, "").length !== 8} onClick={() => void use(code)}>
              Go
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-center text-sm">
          <button type="button" className={LINK} onClick={() => setStep("type")}>
            Use a code from your computer
          </button>
        </p>
      )}
      {alert}
    </div>
  );
}
