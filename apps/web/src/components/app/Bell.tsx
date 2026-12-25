"use client";
import * as React from "react";
import { Bell, BellRing, X } from "lucide-react";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { useApp } from "./context";
import { askedOnce, turnOn, useUndecided } from "./push";

/** After so long, someone may want to put the phone away. */
const AFTER_MS = 8_000;

/**
 * While a request takes its time: whether the phone should say when it is done. Asked here once, where it is of use,
 * and never when the app is opened. Afterwards it is in the settings.
 */
export function BellOffer() {
  const { user } = useApp();
  const toast = useToast();
  const open = useUndecided();
  const [late, setLate] = React.useState(false);
  const [state, setState] = React.useState<"ask" | "busy" | "on">("ask");
  React.useEffect(() => {
    const t = setTimeout(() => setLate(true), AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  if (state === "on") {
    return (
      <p className="app-bell" role="status">
        <BellRing size={18} strokeWidth={1.75} className="shrink-0 text-accent" /> <span>You can put the phone away now.</span>
      </p>
    );
  }
  if (!late || (!open && state === "ask")) return null;
  const yes = async () => {
    setState("busy");
    try {
      setState((await turnOn(user.id)) ? "on" : "ask");
    } catch (err) {
      setState("ask");
      toast(`Notifications could not be switched on: ${errorMessage(err)}`, "error");
    }
  };
  return (
    <div className="app-bell" data-ask>
      <button type="button" className="app-chip" disabled={state === "busy"} onClick={() => void yes()}>
        <Bell size={18} strokeWidth={1.75} className="shrink-0" /> Tell me when it is ready
      </button>
      <button type="button" className="app-ic" aria-label="No, thanks" onClick={askedOnce}>
        <X size={18} strokeWidth={1.75} />
      </button>
    </div>
  );
}
