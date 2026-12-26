"use client";
import * as React from "react";
import type { Squish } from "@gleamsuite/core";
import { CounterPlace, type CounterState } from "@/components/editor/Counter";

export const SQUISH_NAMES: Record<Squish, string> = { flat: "Pressed flat", side: "Squeezed in" };
const TEXTS = ["Which trains run on Saturday?", "Start with a late breakfast", "The museum by the harbour"];
const AFTER = 14_180;

/** The counter while a long chat is compacted, with the effect chosen. Plays once it is seen, and again for each `round`. */
export function SquishSample({ round, look, className }: { round: number; look: "app" | "page"; className: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [seen, setSeen] = React.useState(0);
  React.useEffect(() => {
    const watch = new IntersectionObserver(([at]) => at!.isIntersecting && (setSeen(1), watch.disconnect()), { threshold: 0.9 });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  const n = seen && seen + round;
  const compacted = React.useMemo(() => (n ? { n, from: 58_240 } : null), [n]);
  const field = React.useRef<HTMLTextAreaElement>(null);
  const counter = React.useMemo<CounterState>(() => ({ shown: true, open: () => {}, close: () => {}, sent: () => {}, typed: () => {}, fresh: () => false, pushed: () => false, mode: "auto", field }), []);
  return (
    <div ref={box} aria-hidden inert className="pointer-events-none">
      <CounterPlace
        counter={counter} figures={{ rate: null, used: AFTER, window: 64_000, compacted, texts: () => TEXTS }} look={look} hint="Type to add a message" className={className}
        stop={
          <span className="grid size-9 place-items-center rounded-full bg-accent text-accent-fg">
            <span className="size-3 rounded-[3px] bg-current" />
          </span>
        }
      >
        <div style={{ height: look === "app" ? 124 : 118 }} />
      </CounterPlace>
    </div>
  );
}
