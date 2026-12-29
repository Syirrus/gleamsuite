"use client";
import * as React from "react";
import { BellRing, Blocks, ChevronRight, Fingerprint, Globe, LogOut, MonitorSmartphone, Music, Palette, ScanFace, Server, Smartphone, type LucideIcon } from "lucide-react";
import { Builds } from "@/components/Builds";
import { useWay } from "@/lib/passkeys";
import { signOutHere } from "@/lib/signOut";
import { useApp } from "./context";
import { useInstalled } from "./install";
import { HOME, nav } from "./nav";
import { ScreenBar } from "./parts";

const host = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};

const MORE = <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />;

function Row({ to, icon: Icon, label, about }: { to: string; icon: LucideIcon; label: string; about: string }) {
  return (
    <button type="button" className="app-row" onClick={() => nav.open(`${HOME}/settings/${to}`)}>
      <Icon size={23} strokeWidth={1.75} className="shrink-0" />
      <span>
        {label}
        <small>{about}</small>
      </span>
      {MORE}
    </button>
  );
}

export function SettingsScreen() {
  const { user, status, branding } = useApp();
  const installed = useInstalled();
  const way = useWay();
  return (
    <>
      <ScreenBar big="Settings" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Settings</h1>
        <div className="app-group">
          <Row to="appearance" icon={Palette} label="Appearance" about="Colours, font, text size and text effect" />
          <Row to="notifications" icon={BellRing} label="Notifications" about="When an answer is ready, and what they show" />
        </div>
        <div className="app-group">
          <Row to="lock" icon={way.by === "face" ? ScanFace : Fingerprint} label={way.name === "a passkey" ? "Lock" : `${way.name.replace(/^your f/, "F")} and lock`} about="Keeps others out when they have your phone" />
          <Row to="devices" icon={MonitorSmartphone} label="Devices" about="Where you are signed in" />
          {!installed && <Row to="install" icon={Smartphone} label="Add to this phone" about="Opens like any other app" />}
        </div>
        {user.isAdmin && (
          <div className="app-group">
            <Row to="addons" icon={Blocks} label="Addons" about="More that GleamSuite can do" />
            {/* Only on the test branch, with public/sound-test: which way of offering the line works on a locked phone. */}
            <a className="app-row" href="/sound-test/index.html">
              <Music size={23} strokeWidth={1.75} className="shrink-0" />
              <span>
                Lock screen test
                <small>Can you move the line of a song there?</small>
              </span>
              {MORE}
            </a>
          </div>
        )}
        {status?.configured && (
          <div className="app-group">
            <div className="app-row" style={{ background: "none" }}>
              <Server size={23} strokeWidth={1.75} className="shrink-0" />
              <span>
                Your assistant
                <small style={{ whiteSpace: "normal" }}>
                  {status.local ? "Runs on your own network: what you ask does not leave it." : `What you ask is sent to ${status.baseUrl ? host(status.baseUrl) : "an outside AI service"}.`}
                  {status.webSearch && !status.simple ? " Web searches go to the search engines this workspace uses." : ""}
                </small>
              </span>
            </div>
          </div>
        )}
        <div className="app-group">
          <a className="app-row" href="/drive">
            <Globe size={23} strokeWidth={1.75} className="shrink-0" />
            <span>
              Web version
              <small>Everything else, such as your profile and the trash</small>
            </span>
            {MORE}
          </a>
          <button type="button" className="app-row" onClick={() => void signOutHere(user.id, HOME)}>
            <LogOut size={23} strokeWidth={1.75} className="shrink-0" />
            <span>
              Sign out
              <small>{user.email}</small>
            </span>
          </button>
        </div>
        <p className="app-hint px-[22px] pt-2 text-center">
          {branding.workspaceName} on the phone is a preview. Nothing you ask is stored on this phone, and no file, except one you change without a connection, until it is sent.
        </p>
        {user.isAdmin && <Builds className="app-hint space-y-1 px-[22px] pt-2 text-center" />}
      </div>
    </>
  );
}
