"use client";
import * as React from "react";
import { BellRing, Mail, MessageSquareText, Send } from "lucide-react";
import { PLAIN_NEWS, deviceOf, newsWords, type Device } from "@gleamsuite/core";
import { WorkspaceLogo, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { useApp } from "./context";
import { ownSignIn, useInstalled } from "./install";
import { HOME, nav } from "./nav";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { Switch } from "./PlusSheet";
import { hurdle, pushNow, showDetail, turnOff, turnOn, type PushHere, type PushHurdle } from "./push";

const icon = { size: 23, strokeWidth: 1.75, className: "shrink-0" } as const;
const EXAMPLE = { title: "Weekend in Lisbon", answer: "Start with the tram to Belém, before the queues get long." };

/** Shows the wording before anybody else can read it on the lock screen. */
function Example({ detail }: { detail: boolean }) {
  const { branding } = useApp();
  const { title, body } = newsWords("done", detail ? EXAMPLE : null);
  return (
    <div className="app-lockscreen" aria-label="How it looks on the lock screen" role="img">
      <div className="app-news" data-still key={title}>
        <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} size={38} showName={false} />
        <span>
          <b>{title}</b>
          {body && <small>{body}</small>}
        </span>
      </div>
    </div>
  );
}

/** What is in the way, and what to do about it. */
function Hurdle({ what, phone }: { what: Exclude<PushHurdle, null>; phone: string }) {
  if (what === "install") {
    return (
      <div className="px-[22px]">
        <p className="mb-5">An iPhone shows notifications of apps only. Add GleamSuite to your home screen, open it from there, and switch them on here.</p>
        <button type="button" className="app-btn" data-go data-wide onClick={() => nav.open(`${HOME}/settings/install`)}>
          Show me how
        </button>
      </div>
    );
  }
  return (
    <p className="px-[22px]">
      {what === "denied"
        ? phone === "iPhone" || phone === "iPad"
          ? `Your ${phone} does not let this app show notifications. You can allow it in the ${phone}’s own Settings, under Notifications, where the app has a line of its own.`
          : "This browser is not allowed to show notifications from here. You can change that in its settings for this address."
        : what === "address"
          ? `Notifications need an encrypted address: one that starts with https:// and has a name, not only numbers. You are on ${window.location.origin}. The guide in the README shows how to get one, for example with Tailscale.`
          : "This browser cannot show notifications. Try the one that came with the device."}
    </p>
  );
}

export function NotifyScreen() {
  const { user } = useApp();
  const toast = useToast();
  const installed = useInstalled();
  const [now, setNow] = React.useState<PushHere | null>(null);
  const [others, setOthers] = React.useState<Device[]>([]);
  const [wall, setWall] = React.useState<PushHurdle>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [phone, setPhone] = React.useState("phone");
  const load = React.useCallback(() => {
    setFailed(false);
    setPhone(deviceOf(navigator.userAgent).name);
    setWall(hurdle(installed));
    void ownSignIn()
      .then(() => pushNow(user.id))
      .then((state) => {
        setNow(state);
        return api<{ devices: Device[] }>("/auth/devices").then(({ devices }) => setOthers(devices.filter((d) => !d.current && d.push)));
      })
      .catch(() => setFailed(true));
  }, [user.id, installed]);
  React.useEffect(load, [load]);
  // The person may come back from the phone's own settings, where they allowed it.
  React.useEffect(() => {
    const look = () => !document.hidden && setWall(hurdle(installed));
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [installed]);

  /** Shown at once; back to how it was when the server does not agree. */
  const change = async (next: PushHere, what: () => Promise<unknown>) => {
    const before = now;
    setNow(next);
    try {
      await what();
    } catch (err) {
      setNow(before);
      toast(errorMessage(err), "error");
    }
  };
  const onOff = async (on: boolean) => {
    if (!now || busy) return;
    setBusy(true);
    try {
      await change({ ...now, here: on ? { detail: false } : null }, async () => {
        if (!on) return turnOff();
        if (!(await turnOn(user.id))) {
          setNow({ ...now, here: null });
          setWall(hurdle(installed));
        }
      });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    try {
      await api("/push/test", { body: {} });
      toast("Sent. It should be here in a moment.");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      load();
      setBusy(false);
    }
  };
  const mute = async (d: Device) => {
    setOthers((l) => l.filter((o) => o.id !== d.id));
    await api(`/push/${d.id}`, { method: "DELETE" }).catch((err) => (toast(errorMessage(err), "error"), load()));
  };
  const on = !!now?.here;
  return (
    <>
      <ScreenBar big="Notifications" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Notifications</h1>
        {failed ? (
          <Failed what="Your notifications" again={load} />
        ) : !now ? (
          <ListGhost />
        ) : (
          <>
            {wall ? (
              <Hurdle what={wall} phone={phone} />
            ) : (
              <>
                <div className="app-group">
                  <Switch on={on} disabled={busy} onChange={(v) => void onOff(v)} icon={<BellRing {...icon} />} label={`On this ${phone}`} about="When an answer is ready, or something needs you" />
                  {on && (
                    <Switch
                      on={now.here!.detail} onChange={(detail) => void change({ ...now, here: { detail } }, () => showDetail(user.id, detail))}
                      icon={<MessageSquareText {...icon} />} label="Show what it is about" about="The chat’s name and how the answer begins, or which server has what"
                    />
                  )}
                  {on && (
                    <button type="button" className="app-row" disabled={busy} onClick={() => void test()}>
                      <Send {...icon} />
                      <span>Send a test</span>
                    </button>
                  )}
                </div>
                {now.here?.problem && (
                  <p role="alert" className="app-hint px-[22px] pt-3" style={{ color: "var(--danger)" }}>
                    The last notification did not get through. {now.here.problem}
                  </p>
                )}
                {on && (
                  <>
                    <Example detail={now.here!.detail} />
                    <p className="app-hint px-[22px] pt-3">
                      {now.here!.detail
                        ? "Whoever sees the lock screen can read this, without unlocking. It is on for this device only."
                        : "It never says what a chat is about. Your phone’s maker passes it on, encrypted, and learns only that something was sent."}
                    </p>
                  </>
                )}
              </>
            )}
            {others.length > 0 && (
              <>
                <h2 className="app-sec">Your other devices</h2>
                <div className="app-group">
                  {others.map((d) => (
                    <div key={d.id} className="app-row" style={{ background: "none" }}>
                      <span>
                        <b>{d.name}</b>
                        <small>{[d.app ? "App" : d.browser, d.push!.detail ? "Shows what it is about" : `“${PLAIN_NEWS.done}”`].filter(Boolean).join(" · ")}</small>
                      </span>
                      <button type="button" className="app-chip" aria-label={`No notifications on ${d.name} any more`} onClick={() => void mute(d)}>
                        Switch off
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
            {now.mail.ready && (
              <>
                <h2 className="app-sec">Email</h2>
                <div className="app-group">
                  <Switch
                    on={now.mail.on} onChange={(v) => void change({ ...now, mail: { ...now.mail, on: v } }, () => api("/auth/me", { method: "PATCH", body: { prefs: { mailTasks: v } } }))}
                    icon={<Mail {...icon} />} label="Email about long tasks" about="Only while none of your devices gets notifications, and only for tasks of more than two minutes that you have not looked at ten minutes later. It never says what they are about."
                  />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
