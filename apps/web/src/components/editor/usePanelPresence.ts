"use client";
import * as React from "react";

/** A little longer than the closing animations in globals.css (260ms), which hold their end state, so none is cut short. */
const CLOSE_MS = 360;

/**
 * Keeps a side panel on screen while it slides away after `open` turns false.
 * `state` goes on the panel's dock as data-state, which picks the opening or closing animation.
 */
export function usePanelPresence(open: boolean): { present: boolean; state: "open" | "closing" } {
  const [present, setPresent] = React.useState(open);
  if (open && !present) setPresent(true);

  React.useEffect(() => {
    if (open || !present) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => setPresent(false), still ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open, present]);

  return { present: open || present, state: open ? "open" : "closing" };
}
