"use client";
import * as React from "react";
import { BellRing, ChevronRight, Globe, LogOut, Palette, Server, Smartphone } from "lucide-react";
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

export function SettingsScreen() {
  const { user, status, branding } = useApp();
  const installed = useInstalled();
  const more = <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />;
  return (
    <>
      <ScreenBar big="Settings" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Settings</h1>
        <div className="app-group">
          <button type="button" className="app-row" onClick={() => nav.open(`${HOME}/settings/appearance`)}>
            <Palette size={23} strokeWidth={1.75} className="shrink-0" />
            <span>
              Appearance
              <small>Colours, font, text size and text effect</small>
            </span>
            {more}
          </button>
          <button type="button" className="app-row" onClick={() => nav.open(`${HOME}/settings/notifications`)}>
            <BellRing size={23} strokeWidth={1.75} className="shrink-0" />
            <span>
              Notifications
              <small>When an answer is ready, and what they show</small>
            </span>
            {more}
          </button>
          {!installed && (
            <button type="button" className="app-row" onClick={() => nav.open(`${HOME}/settings/install`)}>
              <Smartphone size={23} strokeWidth={1.75} className="shrink-0" />
              <span>
                Add to this phone
                <small>Opens like any other app</small>
              </span>
              {more}
            </button>
          )}
        </div>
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
            {more}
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
          {branding.workspaceName} on the phone is a preview. Documents, spreadsheets and presentations open in the web version for now. Nothing you ask is stored on this phone.
        </p>
      </div>
    </>
  );
}
