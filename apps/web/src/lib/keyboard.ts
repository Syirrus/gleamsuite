"use client";
import { KEYBOARD, heightAbove, movedUp, way } from "@gleamsuite/core";
import { rideAlong, spare } from "./glide";
import { calm, comeFrom } from "./motion";
import { OPENS } from "./reshape";

/*
 * On an iPhone the keyboard lies over the page, and the page hears once how high it will be, just after it set off.
 * The page takes its new size at that moment, and what is seen of it goes along with the keyboard: the box to write in
 * by a transform, the text behind it by scrolling. Nothing jumps, and nothing is laid out while it moves.
 */

/** Less than this is a bar of the browser that comes or goes, not a keyboard. */
const KEYBOARD_PX = 120;
/** So long the page waits for the phone to say that the keyboard has gone, after it saw that itself. */
const TRUST_MS = 450;

/** Moved up by more than this, the page is taken back: the app ends above the keyboard, so there is nothing to make way for. */
const FAR_PX = 80;
/** After the keyboard was called, the page looks for itself how things stand, at these moments: the phone does not always say. */
const LOOKS_MS = [500, 1_000, 2_000];
/** So often it is taken back for one keyboard. A phone that insists has its way, and the app goes along. */
const TRIES = 4;

const wayOf = ({ from, speed }: { from: number; speed: number }) => way(from, 0, speed, KEYBOARD.pull);
const [UP, DOWN] = [wayOf(KEYBOARD.up), wayOf(KEYBOARD.down)];
const writes = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches("textarea, input"));

/** The phone's own bar above an app on an iPhone's home screen. Elsewhere, and in a browser, 0. */
const barAbove = (full: number) => ((navigator as { standalone?: boolean }).standalone && window.screen.width < 500 ? window.screen.height - full : 0);

/* What holds for the time of a movement. There is one app on the page, and so one movement of its box at a time. */
let ends: ReturnType<typeof setTimeout> | undefined;
let undo: (() => void)[] = [];
const rest = () => {
  clearTimeout(ends);
  for (const fn of undo) fn();
  undo = [];
};
/** The box is opening: by so much, until then. */
let opening = { by: 0, until: 0 };

/**
 * The box to write in opens or closes by `set`, and the text over it makes room. Its own keyboard may come a moment
 * later and take over from here.
 */
export function makeRoom(dock: HTMLElement, opens: boolean, set: () => void): void {
  const root = dock.closest<HTMLElement>(".app");
  const lists = [...(dock.parentElement?.querySelectorAll<HTMLElement>(".app-scroll") ?? [])];
  if (!root || root.hasAttribute("data-rides") || calm()) return set();
  rest();
  if (!opens) for (const list of lists) undo.push(spare(list, { end: KEYBOARD_PX }));
  const before = dock.offsetHeight;
  set();
  const by = dock.offsetHeight - before;
  if (by > 0) {
    opening = { by, until: performance.now() + OPENS.near };
    for (const list of lists) undo.push(spare(list, { out: by }));
  }
  root.toggleAttribute("data-opens", true);
  undo.push(() => root.removeAttribute("data-opens"));
  for (const list of lists) rideAlong(list, true);
  ends = setTimeout(rest, OPENS.duration + 30);
}

/** Keeps the app as high as what can be seen of it. */
export function followKeyboard(root: HTMLElement): () => void {
  const seen = window.visualViewport;
  if (!seen) return () => {};
  /** Without a keyboard, for this width. */
  let full = { width: seen.width, height: seen.height };
  let trusted = 0;
  /** How far up the phone says the page is, without a keyboard. */
  let left = 0;
  let tries = 0;
  const take = (height: number, y: number) => {
    const before = parseFloat(root.style.getPropertyValue("--app-h")) || height;
    const by = height - before;
    const set = () => {
      root.style.setProperty("--app-h", `${height}px`);
      root.style.setProperty("--app-y", `${y}px`);
      root.toggleAttribute("data-keyboard", full.height - height > KEYBOARD_PX);
    };
    if (Math.abs(by) < KEYBOARD_PX) return set();
    // Where they are seen now, also in the middle of a movement.
    const more = performance.now() < opening.until ? opening.by : 0;
    const docks = [...root.querySelectorAll<HTMLElement>(".app-dock")].filter((d) => d.offsetHeight).map((dock) => ({ dock, top: dock.getBoundingClientRect().top }));
    rest();
    const lists = docks.flatMap(({ dock }) => [...(dock.parentElement?.querySelectorAll<HTMLElement>(".app-scroll") ?? [])]);
    if (calm()) {
      set();
      return lists.forEach((list) => rideAlong(list));
    }
    // More room below its text, or the browser would move a list at once that ends sooner now.
    if (by > 0) for (const list of lists) undo.push(spare(list, { end: by + KEYBOARD_PX }));
    set();
    root.setAttribute("data-rides", by > 0 ? "down" : "up");
    undo.push(() => root.removeAttribute("data-rides"));
    const ways = docks.map(({ dock, top }) => ({ dock, by: top - (dock.getBoundingClientRect().top - shiftOf(dock)) }));
    // The box is still further down: until it is there, the text behind it goes on to where it was.
    if (by < 0) for (const { dock, by } of ways) for (const list of dock.parentElement?.querySelectorAll<HTMLElement>(".app-scroll") ?? []) if (by > 0) undo.push(spare(list, { out: by + more }));
    for (const { dock, by } of ways) comeFrom(dock, by, false, by > 0 ? UP : DOWN);
    lists.forEach((list) => rideAlong(list));
    ends = setTimeout(rest, Math.max(UP.duration, DOWN.duration) + 30);
  };

  const fit = () => {
    // Zoomed in with two fingers, it stays as it is.
    if (seen.scale > 1.01) return;
    if (seen.width !== full.width) full = { width: seen.width, height: Math.max(seen.height, document.documentElement.clientHeight) };
    else if (seen.height > full.height) full.height = seen.height;
    const keyboard = full.height - seen.height > KEYBOARD_PX;
    if (!keyboard) [trusted, left] = [0, seen.offsetTop];
    else if (performance.now() < trusted) return;
    // Once it has said anything else, that number counts again.
    else if (Math.abs(seen.offsetTop - left) > 1) left = 0;
    const offset = movedUp({ offset: seen.offsetTop, left, keyboard });
    take(heightAbove({ height: seen.height, offset, full: full.height, above: barAbove(full.height) }), offset);
  };
  /** How things stand now, whether or not the phone said so. */
  const look = () => {
    if (!writes(document.activeElement) || seen.scale > 1.01) return;
    // Also when that is the number of the last time: it may be true again, and does no harm if it is not.
    if (full.height - seen.height > KEYBOARD_PX && seen.offsetTop > FAR_PX && tries++ < TRIES) window.scrollTo(0, 0);
    fit();
  };
  let looks: ReturnType<typeof setTimeout>[] = [];
  /* The field lost the cursor, so the keyboard is about to go. The phone says so a little later, which can be seen. */
  let check: ReturnType<typeof setTimeout> | undefined;
  const gone = () =>
    setTimeout(() => {
      if (!root.hasAttribute("data-keyboard") || !document.hasFocus() || writes(document.activeElement) || seen.scale > 1.01) return;
      trusted = performance.now() + TRUST_MS;
      take(full.height, 0);
      clearTimeout(check);
      check = setTimeout(fit, TRUST_MS + 20);
    });
  const came = (e: FocusEvent) => {
    if (!writes(e.target as Element)) return;
    looks.forEach(clearTimeout);
    looks = LOOKS_MS.map((ms) => setTimeout(look, ms));
    tries = 0;
    if (!trusted) return;
    trusted = 0;
    fit();
  };
  take(seen.height, seen.offsetTop);
  seen.addEventListener("resize", fit);
  seen.addEventListener("scroll", fit);
  root.addEventListener("focusout", gone);
  root.addEventListener("focusin", came);
  // Whoever writes has to see it.
  root.addEventListener("input", look);
  return () => {
    seen.removeEventListener("resize", fit);
    seen.removeEventListener("scroll", fit);
    root.removeEventListener("focusout", gone);
    root.removeEventListener("focusin", came);
    root.removeEventListener("input", look);
    looks.forEach(clearTimeout);
    clearTimeout(check);
    rest();
  };
}

const shiftOf = (el: HTMLElement) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
