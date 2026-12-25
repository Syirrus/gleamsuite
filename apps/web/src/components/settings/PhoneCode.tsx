"use client";
import * as React from "react";
import { Button, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { isNo } from "@/lib/passkeys";

interface Code {
  id: string;
  code: string;
  until: string;
}
type State = { state: "open" | "asks" | "agreed" | "over" | "done"; device?: string; browser?: string };

/** Signs a phone in without typing the password there. The phone uses the code, and this computer agrees. `draw` makes the picture for its camera, which takes the place of `children` meanwhile: two at once would be mixed up. */
export function PhoneCode({ origin, draw, children }: { origin: string; draw: (text: string) => React.ReactNode; children: React.ReactNode }) {
  const toast = useToast();
  const [code, setCode] = React.useState<Code | null>(null);
  const [now, setNow] = React.useState<State>({ state: "open" });
  const [busy, setBusy] = React.useState(false);
  const id = code?.id;
  React.useEffect(() => {
    if (!id) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      const next = await api<State>(`/auth/code/${id}`).catch(() => null);
      if (!live) return;
      if (next) setNow(next);
      if (next?.state !== "over" && next?.state !== "done") timer = setTimeout(() => void look(), 1_500);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id]);
  const make = async () => {
    setBusy(true);
    try {
      setNow({ state: "open" });
      setCode(await api<Code>("/auth/code", { body: {} }));
    } catch (err) {
      if (!isNo(err)) toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const say = async (agree: boolean) => {
    setBusy(true);
    try {
      await api(`/auth/code/${id}`, { body: { agree } });
      if (!agree) setCode(null);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  if (!code) {
    return (
      <div className="space-y-6">
        {children}
        <div className="space-y-2">
          <Button disabled={busy} onClick={() => void make()}>
            Sign in a phone with a code
          </Button>
          <p className="text-sm text-muted">Saves typing your password on the phone. The code works once, for five minutes.</p>
        </div>
      </div>
    );
  }
  if (now.state === "done" || now.state === "over") {
    return (
      <div className="space-y-2" role="status">
        <p className="text-sm">{now.state === "done" ? "Done. Your phone is signed in." : "That code has run out."}</p>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => void make()}>
            Make a new code
          </Button>
          <Button disabled={busy} onClick={() => setCode(null)}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  if (now.state === "asks" || now.state === "agreed") {
    return (
      <div className="space-y-3 rounded-xl border border-border p-4" role="alertdialog" aria-label="A phone wants to sign in">
        <p className="text-sm">
          <span className="font-medium">
            {now.device}
            {now.browser ? ` with ${now.browser}` : ""}
          </span>{" "}
          wants to sign in as you. Is that the phone in your hand?
        </p>
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy || now.state === "agreed"} onClick={() => void say(true)}>
            {now.state === "agreed" ? "Signing in…" : "Yes, sign it in"}
          </Button>
          <Button disabled={busy || now.state === "agreed"} onClick={() => void say(false)}>
            No
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-6">
      {draw(`${origin}/login?next=/m#code=${code.code}`)}
      <div className="min-w-56 flex-1 space-y-2 text-sm">
        <p>Point the phone’s camera at this code, or type it on the phone’s sign-in page:</p>
        <p className="text-2xl font-semibold tracking-[0.18em] tabular-nums" aria-label={code.code.split("").join(" ")}>
          {code.code.slice(0, 4)}-{code.code.slice(4)}
        </p>
        <p className="text-muted">Then agree here. Show it to nobody: it signs in as you.</p>
      </div>
    </div>
  );
}
