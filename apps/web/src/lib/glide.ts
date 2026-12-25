"use client";
import { goalOf } from "@gleamsuite/core";
/*
 * A feed that glides. A new question moves to the top and the answer fills the space below it; once that is full, the
 * page follows the last line in one steady movement. Touching it lets go, and coming back to the end picks it up.
 */

/** How fast it closes in on where it should be: 1/e of the way in about 0.15 seconds. */
const PULL = 6.5;
/** How long it goes along after the end of an answer. */
const LAST_MS = 2_500;
/** This near to the end counts as being there. */
const NEAR = 60;
/** One step of the way to `goal`, `dt` seconds long. */
const closer = (pos: number, goal: number, dt: number) => (Math.abs(goal - pos) < 0.4 ? goal : pos + (goal - pos) * (1 - Math.exp(-dt * PULL)));
const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Takes a box to its end in the same movement, for as long as `on` says so. Who lets go, and when, is up to the
 * caller. More than a screen and a half away it is there at once: that is another conversation, not a new line.
 */
export function glideToEnd(box: HTMLElement, on: () => boolean): { kick: () => void; stop: () => void } {
  let raf = 0;
  let prev = 0;
  let pos = 0;
  const step = (at: number) => {
    raf = 0;
    if (!on()) return;
    const goal = Math.max(0, box.scrollHeight - box.clientHeight);
    const dt = Math.min(0.05, Math.max(0, at - prev) / 1000);
    prev = at;
    // Moved by something else meanwhile, it goes on from there.
    if (Math.abs(box.scrollTop - pos) > 1.5) pos = box.scrollTop;
    pos = goal - pos > 1.5 * box.clientHeight || goal < pos || lessMotion() ? goal : closer(pos, goal, dt);
    box.scrollTop = pos;
    if (pos !== goal) raf = requestAnimationFrame(step);
  };
  return {
    kick: () => {
      if (raf || !on()) return;
      prev = performance.now();
      pos = box.scrollTop;
      raf = requestAnimationFrame(step);
    },
    stop: () => cancelAnimationFrame(raf),
  };
}

export class Glide {
  on = false;
  /** A finger is on it. */
  private held = false;
  private pos = 0;
  private prev = 0;
  private raf = 0;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private away = false;
  /** Until then it goes along although nothing arrives any more: the last words are still being written, and pictures load. */
  private until = 0;
  private readonly gone = new AbortController();

  constructor(
    private readonly box: HTMLElement,
    private readonly o: {
      /** The newest question, and the end of what follows it. */
      marks: () => { question: HTMLElement; end: HTMLElement } | null;
      /** Something is still arriving. */
      busy: () => boolean;
      /** The end is out of view and it does not follow: time for the arrow. */
      onAway: (away: boolean) => void;
    },
  ) {
    const listen = (type: string, fn: (e: Event) => void) => box.addEventListener(type, fn, { passive: true, signal: this.gone.signal });
    listen("touchstart", () => {
      this.held = true;
      this.pause();
    });
    const up = () => {
      this.held = false;
      this.rest();
    };
    listen("touchend", up);
    listen("touchcancel", up);
    listen("wheel", (e) => {
      if ((e as WheelEvent).deltaY < 0) this.letGo();
      this.rest();
    });
    listen("scroll", () => {
      // Moved by something else than this: a key, a screen reader, the scroll bar.
      if (this.on && !this.held && Math.abs(box.scrollTop - this.pos) > 3) this.letGo();
      if (!this.on) this.rest();
      this.look();
    });
  }

  private goal(): number {
    const { box } = this;
    const marks = this.o.marks();
    const max = Math.max(0, box.scrollHeight - box.clientHeight);
    if (!marks) return max;
    const top = box.getBoundingClientRect().top - box.scrollTop;
    return goalOf({ question: marks.question.getBoundingClientRect().top - top, end: marks.end.getBoundingClientRect().bottom - top, height: box.clientHeight, max });
  }

  /** Follows, gliding to where that is. */
  follow() {
    // Asked with a tap in the feed: the tap itself does not hold it back.
    clearTimeout(this.settle);
    this.on = true;
    this.pos = this.box.scrollTop;
    this.kick();
    this.look();
  }

  /** Is there at once, as when a chat is opened. */
  jump() {
    this.on = true;
    this.until = performance.now() + LAST_MS;
    this.pos = this.box.scrollTop = this.goal();
    this.look();
  }

  letGo() {
    this.on = false;
    this.pause();
    this.look();
  }

  /** What is in it, or its size, changed. */
  kick() {
    if (!this.on || this.held || this.raf) return void this.look();
    this.prev = performance.now();
    this.raf = requestAnimationFrame(this.step);
  }

  /** Content came in above: what is being read stays where it is. */
  shift(by: number) {
    this.box.scrollTop += by;
    this.pos = this.box.scrollTop;
  }

  destroy() {
    this.gone.abort();
    this.pause();
    clearTimeout(this.settle);
  }

  private pause() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private readonly step = (at: number) => {
    this.raf = 0;
    if (!this.on) return;
    const dt = Math.min(0.05, Math.max(0, at - this.prev) / 1000);
    this.prev = at;
    const goal = this.goal();
    this.pos = lessMotion() ? goal : closer(this.pos, goal, dt);
    this.box.scrollTop = this.pos;
    if (this.o.busy()) this.until = at + LAST_MS;
    // Come to rest with nothing more to come, it stays put: what someone opens in it then does not move it.
    if (this.pos !== goal || at < this.until) this.raf = requestAnimationFrame(this.step);
    else this.on = false;
    this.look();
  };

  /** Once it has come to rest near the end, it goes along again. */
  private rest() {
    clearTimeout(this.settle);
    this.settle = setTimeout(() => {
      if (this.held) return;
      if (this.o.busy() && this.goal() - this.box.scrollTop < NEAR) this.follow();
      else this.letGo();
    }, 140);
  }

  private look() {
    const away = !this.on && this.goal() - this.box.scrollTop > NEAR;
    if (away === this.away) return;
    this.away = away;
    this.o.onAway(away);
  }
}
