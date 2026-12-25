"use client";
import * as React from "react";
import { LogOut, Monitor, Smartphone, Tablet } from "lucide-react";
import type { Device } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { aboutDevice, signOutDevice, useSignIns } from "@/lib/signIns";
import { Failed, ListGhost, ScreenBar } from "./parts";
import { Sheet } from "./Sheet";

const iconOf = (d: Device) => (/iPad|tablet/.test(d.name) ? Tablet : /iPhone|phone/.test(d.name) ? Smartphone : Monitor);

/** Where someone is signed in, and how to end that from afar. */
export function DevicesScreen() {
  const toast = useToast();
  const { all, failed, load } = useSignIns();
  const [one, setOne] = React.useState<Device | null>(null);
  const row = (d: Device) => {
    const Icon = iconOf(d);
    const inside = (
      <>
        <Icon size={23} strokeWidth={1.75} className="shrink-0" />
        <span>
          <b>{d.name}</b>
          <small style={{ whiteSpace: "normal" }}>{aboutDevice(d)}</small>
        </span>
      </>
    );
    return d.current ? (
      <div key={d.id} className="app-row" style={{ background: "none" }}>
        {inside}
      </div>
    ) : (
      <button key={d.id} type="button" className="app-row" onClick={() => setOne(d)}>
        {inside}
      </button>
    );
  };
  const others = all?.devices.filter((d) => !d.current) ?? [];
  return (
    <>
      <ScreenBar big="Devices" />
      <div className="app-scroll pb-10">
        <h1 className="app-big">Devices</h1>
        {!all ? (
          failed ? <Failed what="Your devices" again={() => void load()} /> : <ListGhost />
        ) : (
          <>
            <div className="app-group">{all.devices.filter((d) => d.current).map(row)}</div>
            <h2 className="app-sec">Signed in elsewhere</h2>
            {others.length ? <div className="app-group">{others.map(row)}</div> : <p className="app-hint px-[22px]">Nowhere else.</p>}
            <p className="app-hint px-[22px] pt-1">Lost one? Tap it to sign it out. What it has open closes, and it gets no more notifications.</p>
          </>
        )}
      </div>
      {one && (
        <Sheet label={one.name} onClose={() => setOne(null)}>
          {(close) => (
            <>
              <h2>{one.name}</h2>
              <p className="app-hint px-1.5 pb-4">
                {aboutDevice(one)}
                {one.push ? " · gets notifications" : ""}. Signed in since {new Date(one.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}.
              </p>
              <button
                type="button" className="app-btn" data-bad data-wide
                onClick={() => {
                  close();
                  signOutDevice(one.id).then(() => toast(`${one.name} is signed out`), (err) => toast(errorMessage(err), "error")).finally(() => void load());
                }}
              >
                <LogOut size={20} strokeWidth={1.75} /> Sign it out
              </button>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
