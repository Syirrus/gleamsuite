"use client";
import { KEYBOARD, way } from "@gleamsuite/core";
import { calm, halt, play } from "./motion";

/*
 * The box to write in is one line at rest and opens when somebody wants to write. The page takes its new size at once,
 * and what is seen goes there by itself: the frame is drawn in three pieces for this moment, of which the middle one
 * stretches, so that its corners stay round; the words slide to their new place. All of it is worked out first and
 * played by the graphics chip, like everything else that moves in the app.
 */

/** From rest, as fast as a phone's keyboard comes up behind it. */
export const OPENS = way(1, 0, 0, KEYBOARD.pull);

const shapes = new WeakMap<HTMLElement, { frame: HTMLElement; ends: ReturnType<typeof setTimeout> }>();
const shiftOf = (el: Element) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;

function frameOf(box: HTMLElement): HTMLElement {
  const old = shapes.get(box);
  if (old) return clearTimeout(old.ends), old.frame;
  const frame = document.createElement("span");
  frame.className = "gs-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.append(...[0, 1, 2].map(() => document.createElement("i")));
  box.append(frame);
  box.dataset.morph = "";
  return frame;
}

function endOf(box: HTMLElement, frame: HTMLElement): void {
  clearTimeout(shapes.get(box)?.ends);
  shapes.delete(box);
  frame.remove();
  delete box.dataset.morph;
}

/**
 * Lets `set` give the box another height, and plays the way there. Its lower edge stays where it is. `above` is what
 * stands over it and goes along; what is marked with data-flip changes its size as well as its place.
 */
export function reshape(box: HTMLElement, set: () => void, above: HTMLElement[] = []): void {
  if (calm() || !box.offsetHeight) return set();
  const before = box.getBoundingClientRect();
  const going = shapes.get(box);
  /** How high it looks, also in the middle of a movement. */
  const seen = before.height - (going ? shiftOf(going.frame.firstElementChild!) : 0);
  const words = [...box.querySelectorAll<HTMLElement>("textarea, [data-flip]")].map((el) => ({ el, at: el.getBoundingClientRect() })).filter((w) => w.at.width);
  set();
  for (const { el } of words) halt(el);
  const after = box.getBoundingClientRect();
  const by = after.height - seen;
  if (Math.abs(by) < 2) {
    // Closed and opened again at once: it is where it was, and what still moves above it stays there too.
    for (const el of above) halt(el);
    if (going) endOf(box, going.frame);
    return;
  }
  const { steps, duration } = OPENS;
  const frame = frameOf(box);
  const round = parseFloat(getComputedStyle(box).borderTopLeftRadius);
  const [top, middle] = frame.children as unknown as [HTMLElement, HTMLElement];
  // One pixel over each corner piece, or a thin line would show between them.
  const most = Math.max(after.height, seen) - 2 * round + 2;
  middle.style.height = `${most}px`;
  play(top, steps.map((s) => ({ transform: `translateY(${by * s}px)` })), { duration });
  play(middle, steps.map((s) => ({ transform: `scaleY(${Math.max(0, after.height - by * s - 2 * round + 2) / most})` })), { duration });
  for (const { el, at } of words) {
    const now = el.getBoundingClientRect();
    if (!now.width) continue;
    const [x, y] = [at.left - before.left - (now.left - after.left), at.top - before.bottom - (now.top - after.bottom)];
    const scales = el.matches("[data-flip]") ? { x: at.width / now.width - 1, y: at.height / now.height - 1 } : null;
    play(el, steps.map((s) => ({ transform: `translate(${x * s}px, ${y * s}px)${scales ? ` scale(${1 + scales.x * s}, ${1 + scales.y * s})` : ""}` })), { duration });
  }
  for (const el of above) if (el.offsetHeight) play(el, steps.map((s) => ({ transform: `translateY(${by * s}px)` })), { duration });
  shapes.set(box, {
    frame,
    ends: setTimeout(() => endOf(box, frame), duration + 30),
  });
}
