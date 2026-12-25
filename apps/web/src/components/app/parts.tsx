"use client";
import * as React from "react";
import { ChevronLeft } from "lucide-react";
import { nav } from "./nav";

/** The bar of a screen that lies on top of another. */
export function ScreenBar({ title, children }: { title?: string; children?: React.ReactNode }) {
  return (
    <header className="app-bar">
      <button type="button" className="app-ic" aria-label="Back" onClick={nav.back}>
        <ChevronLeft size={26} strokeWidth={1.75} />
      </button>
      <span className="app-bar-title">
        <span>{title}</span>
      </span>
      {children ?? <span className="app-ic" aria-hidden />}
    </header>
  );
}

export function Failed({ what, again }: { what: string; again: () => void }) {
  return (
    <div className="app-empty" style={{ minHeight: "50%" }}>
      <p>{what} could not be loaded. Check the connection, and that you can reach your GleamSuite from here.</p>
      <button type="button" className="app-btn" data-go onClick={again}>
        Try again
      </button>
    </div>
  );
}

export function ListGhost() {
  return (
    <div className="grid gap-6 px-[22px] pt-3" role="status" aria-label="Loading">
      {["w-3/5", "w-2/5", "w-1/2", "w-1/3"].map((w) => (
        <div key={w} className="flex items-center gap-3.5">
          <div className="app-ghost size-[42px] shrink-0 !rounded-[13px]" />
          <div className={`app-ghost h-4 ${w}`} />
        </div>
      ))}
    </div>
  );
}
