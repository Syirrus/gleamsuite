"use client";
import * as React from "react";

const KEY = "gleamsuite.spellcheck";
const EVENT = "gs:spellcheck";

const read = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

/**
 * Whether the browser's spelling checker underlines words while typing, and a way to switch it. One setting for
 * Docs, Sheets and Slides, remembered in this browser. The dictionary and language are the browser's own.
 */
export function useSpellcheck(): [boolean, () => void] {
  const [on, setOn] = React.useState(true);
  React.useEffect(() => {
    const sync = () => setOn(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const toggle = React.useCallback(() => {
    try {
      localStorage.setItem(KEY, read() ? "off" : "on");
    } catch {
      /* private mode: the choice lasts until the page is left */
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, toggle];
}

export const spellLabel = (on: boolean) => (on ? "Check spelling: on" : "Check spelling: off");
