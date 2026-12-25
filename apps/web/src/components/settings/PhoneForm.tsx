"use client";
import * as React from "react";
import { encode } from "uqr";
import { useToast } from "@gleamsuite/ui";
import { phoneOf } from "@/components/app/install";
import { api, errorMessage } from "@/lib/api";
import { PhoneCode } from "./PhoneCode";

const never = () => () => {};
const LINK = "font-medium text-accent hover:underline";

/** Drawn here in the browser: the address goes to no other service. */
function Code({ text }: { text: string }) {
  const { size, data } = React.useMemo(() => encode(text, { ecc: "M", border: 2 }), [text]);
  const path = data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("");
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`QR code for ${text}`} shapeRendering="crispEdges" className="size-48 shrink-0 rounded-xl border border-border">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

/** The app for phones: an admin switches it on, and everyone finds here how to get it on theirs. */
export function PhoneForm({ on: initial, isAdmin, name }: { on: boolean; isAdmin: boolean; name: string }) {
  const toast = useToast();
  const [on, setOn] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const origin = React.useSyncExternalStore(never, () => window.location.origin, () => "");
  const phone = React.useSyncExternalStore(never, () => phoneOf(navigator.userAgent, navigator.maxTouchPoints), () => "computer" as const);
  const { protocol, hostname } = origin ? new URL(origin) : { protocol: "https:", hostname: "x.y" };
  const here = hostname === "localhost" || /^127\./.test(hostname);
  const change = async (next: boolean) => {
    setBusy(true);
    setOn(next);
    try {
      await api("/settings/app", { method: "PUT", body: { on: next } });
      toast(next ? "The phone app is on" : "The phone app is off");
    } catch (err) {
      setOn(!next);
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="max-w-xl space-y-6">
      <p className="text-sm text-muted">
        {name} as an app on the phone: chats with the assistant, Re:Search and Drive, with room to read. It comes straight from this server, not from an app store. Answers go on when you put the phone away, and your chats are not stored on it.
      </p>
      {isAdmin && (
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-1" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
          <span>
            <span className="font-medium">Phone app (preview)</span>
            <span className="block text-muted">For everyone here. It is new: editing on the phone comes later. Switched off, chats are kept and come back with it.</span>
          </span>
        </label>
      )}
      {on && (
        <section className="space-y-4">
          <h2 className="text-base font-semibold">Get it on your phone</h2>
          {phone !== "computer" ? (
            <p className="text-sm">
              <a href="/m" className={LINK}>
                Open the app
              </a>
              , then choose Settings › Add to this phone.
            </p>
          ) : (
            <>
              {here || protocol !== "https:" ? (
                <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
                  {here ? "You opened GleamSuite with an address that only works on this computer. Open it with the one your phone can reach to see the code for it." : "This address is not encrypted (http). The app opens, but a phone installs it properly only from an https address."}
                </p>
              ) : null}
              {origin && !here && (
                <PhoneCode origin={origin} draw={(text) => <Code text={text} />}>
                  <div className="flex flex-wrap items-center gap-6">
                    <Code text={`${origin}/m`} />
                    <ol className="min-w-56 flex-1 list-decimal space-y-2 pl-5 text-sm">
                      <li>Point the phone’s camera at the code. The phone must reach this address, over the same network or Tailscale for example.</li>
                      <li>Sign in.</li>
                      <li>
                        <span className="font-medium">iPhone:</span> in Safari tap Share, then Add to Home Screen. <span className="font-medium">Android:</span> choose Settings › Add to this phone in the app.
                      </li>
                    </ol>
                  </div>
                </PhoneCode>
              )}
            </>
          )}
          <p className="text-sm text-muted">
            It works on a computer too:{" "}
            <a href="/m" className={LINK}>
              open your chats here
            </a>
            .
          </p>
        </section>
      )}
    </div>
  );
}
