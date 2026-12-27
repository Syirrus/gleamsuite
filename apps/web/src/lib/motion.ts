"use client";
import { spring, way } from "@gleamsuite/core";

/*
 * Everything that slides in the app: the menu, the screens and the sheets. A movement is one number on its way from 0
 * to 1, and the parts take their place from it. The whole way is worked out first and handed to the browser, which
 * then moves finished pictures by itself, whatever the page is busy with. It is the way of a spring that comes to
 * rest without swinging: it sets off gently, goes on at the speed of the finger that let go, and can be turned round.
 */

export interface Part {
  el: HTMLElement;
  pose: (at: number) => { transform?: string; opacity?: string };
}

let moving = 0;
let waiting: (() => void)[] = [];
const count = (by: 1 | -1) => {
  moving += by;
  if (moving) return;
  const all = waiting;
  waiting = [];
  for (const go of all) go();
};
/** When nothing moves. What comes from the server meanwhile waits for it, so that no screen changes while it slides. */
export const still = (): Promise<void> => (moving ? new Promise((go) => waiting.push(go)) : Promise.resolve());

export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const plays = new WeakMap<Element, Animation>();
/**
 * Plays a movement. Safari shows an element for one picture as the stylesheet has it before the movement takes hold,
 * and again when it ends: so it stands at the first step itself until then, and `done` comes with the last one.
 */
export function play(el: HTMLElement, steps: { transform?: string; opacity?: string }[], timing: KeyframeAnimationOptions, done?: () => void): Animation {
  const old = plays.get(el);
  const run = el.animate(steps, { ...timing, fill: "both" });
  plays.set(el, run);
  old?.cancel();
  Object.assign(el.style, steps[0]);
  run.onfinish = () => {
    if (plays.get(el) !== run) return;
    plays.delete(el);
    for (const what of Object.keys(steps[0]!)) el.style.removeProperty(what);
    done?.();
    run.cancel();
  };
  return run;
}
export const playing = (el: Element) => plays.get(el);
/** Ends what is played there at once, and takes along the first step that `play` wrote onto it: otherwise it would stay there for good. */
export function halt(el: HTMLElement): void {
  const run = plays.get(el);
  if (!run) return;
  plays.delete(el);
  run.cancel();
  for (const what of ["transform", "opacity"]) el.style.removeProperty(what);
}

/** Lets something that is new, or was moved, come to its place from `by` pixels further down. */
export function comeFrom(el: Element, by: number, fades = false, { steps, duration, near } = way(1, 0, 0)) {
  if (calm()) return;
  count(1);
  play(el as HTMLElement, steps.map((at) => ({ transform: `translateY(${at * by}px)`, ...(fades ? { opacity: String(Math.min(1, (1 - at) * 2.5)) } : {}) })), { duration });
  setTimeout(() => count(-1), near);
}

/** One thing that slides, with everything that goes along with it. */
export class Slide {
  private parts: Part[] = [];
  private runs: Animation[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Until this has gone off, nothing else on the screens changes. */
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private held = false;
  private from = 0;
  private speed = 0;

  /** `at`: where it is, or where it is going. */
  constructor(private at: number) {}

  private look(): { at: number; speed: number } {
    if (!this.busy) return { at: this.at, speed: 0 };
    const now = spring(this.from - this.at, this.speed, Number(this.runs[0]?.currentTime ?? 0) / 1000);
    return { at: this.at + now.at, speed: now.speed };
  }
  private stop() {
    clearTimeout(this.timer);
    this.settled();
    this.busy = false;
  }
  private settled() {
    if (this.quiet === undefined) return;
    clearTimeout(this.quiet);
    this.quiet = undefined;
    count(-1);
  }
  private drop(runs: Animation[], parts: Part[]) {
    for (const run of runs) run.cancel();
    for (const { el } of parts) el.style.transform = el.style.opacity = "";
  }

  /** A finger takes hold of it, also in the middle of a movement. Returns where it is. */
  hold(parts: Part[], at = this.look().at): number {
    const [runs, old] = [this.runs, this.parts];
    if (!this.held) count(1);
    this.held = true;
    this.stop();
    this.runs = [];
    this.drop(runs, old);
    this.parts = parts;
    this.move(at);
    return at;
  }
  move(at: number) {
    this.at = Math.max(0, Math.min(1, at));
    for (const { el, pose } of this.parts) Object.assign(el.style, pose(this.at));
  }

  /** Lets it slide to `to`; `speed` is what it has already, in ways a second. `then` runs when it is there. */
  go(parts: Part[], to: number, o: { from?: number; speed?: number; then?: () => void } = {}) {
    const now = o.from === undefined ? this.look() : { at: o.from, speed: 0 };
    const [runs, old] = [this.runs, this.parts];
    // Counted before the old one ends, so that nothing takes this for a pause.
    count(1);
    this.stop();
    if (this.held) count(-1);
    this.held = false;
    this.busy = true;
    this.parts = parts;
    this.from = now.at;
    this.speed = Math.max(-14, Math.min(14, o.speed ?? now.speed));
    this.at = to;
    const { steps, duration, near } = calm() ? { steps: [to, to], duration: 1, near: 0 } : way(now.at, to, this.speed);
    this.quiet = setTimeout(() => this.settled(), near);
    this.runs = parts.map(({ el, pose }) => el.animate(steps.map(pose), { duration, easing: "linear", fill: "both" }));
    this.drop(runs, old.filter((p) => !parts.some((q) => q.el === p.el)));
    for (const { el } of parts) el.style.transform = el.style.opacity = "";
    this.timer = setTimeout(() => {
      this.stop();
      o.then?.();
    }, duration + 20);
  }

  /** The stylesheet has them at their place now. */
  rest(at = this.at) {
    const [runs, old] = [this.runs, this.parts];
    this.stop();
    if (this.held) count(-1);
    this.held = false;
    this.runs = [];
    this.parts = [];
    this.at = at;
    this.drop(runs, old);
  }
}
