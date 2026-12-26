"use client";
import * as React from "react";
import { rideAlong, spare } from "@/lib/glide";
import { calm } from "@/lib/motion";
import { OPENS, reshape } from "@/lib/reshape";

/*
 * The box to write in on the web: one line at rest, open while somebody writes. Its place keeps the height of the one
 * line, and it opens upward from there, so nothing on the page is laid out anew. What stands over it goes along, and
 * the conversation glides on to its end. `--lift` says by how much, on the element with data-lift.
 */

const OVER = ".gs-dock-back, [data-dock] > :not(form, form ~ *), [data-dock] > form > :not(.gs-place, .gs-place ~ *)";

/** Whether somebody writes: from the first click into the field until they go elsewhere. */
export function useWriting(field: React.RefObject<HTMLTextAreaElement | null>, box: React.RefObject<HTMLElement | null>): boolean {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => {
    const within = (t: EventTarget | null) => t instanceof Node && !!box.current?.contains(t);
    const focus = (e: FocusEvent) => {
      if (e.target === field.current) setOn(true);
      else if (!within(e.target)) setOn(false);
    };
    // The other buttons of the box do not close it, or they would move away under the pointer.
    const press = (e: PointerEvent) => {
      if (!within(e.target)) setOn(false);
    };
    // Taken away with what was around it, a field says nothing.
    document.addEventListener("focusin", focus);
    document.addEventListener("pointerdown", press);
    if (field.current && document.activeElement === field.current) setOn(true);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("pointerdown", press);
    };
  }, [field, box]);
  return on;
}

/** `slim`: one line; null where the box is always open. */
export function useSlim(box: React.RefObject<HTMLElement | null>, feed: React.RefObject<HTMLElement | null>, slim: boolean | null): void {
  const was = React.useRef<{ el: HTMLElement; slim: boolean | null } | null>(null);
  const undo = React.useRef(() => {});
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el || (was.current?.el === el && was.current.slim === slim)) return;
    const fresh = was.current?.el !== el;
    was.current = { el, slim };
    const root = el.closest<HTMLElement>("[data-lift]");
    const place = el.closest<HTMLElement>(".gs-place");
    const set = () => {
      place?.toggleAttribute("data-slimmable", slim !== null);
      el.toggleAttribute("data-slim", !!slim);
      root?.style.setProperty("--lift", `${slim === false && place ? Math.max(0, el.offsetHeight - place.offsetHeight) : 0}px`);
    };
    undo.current();
    const list = feed.current;
    if (fresh || calm()) return set();
    const back = slim && list ? spare(list, { end: 200 }) : () => {};
    reshape(el, set, root ? [...root.querySelectorAll<HTMLElement>(OVER)] : []);
    if (list) rideAlong(list, true);
    const timer = setTimeout(() => undo.current(), OPENS.duration + 30);
    undo.current = () => {
      clearTimeout(timer);
      back();
      undo.current = () => {};
    };
  });
  React.useEffect(() => () => undo.current(), []);
}
