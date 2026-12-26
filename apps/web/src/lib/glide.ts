"use client";
import { KEYBOARD, goalOf, spring } from "@gleamsuite/core";
/*
 * A feed that glides. A new question moves to the top and the answer fills the space below it; once that is full, the
 * page follows the last line in one steady movement. Touching it lets go, and coming back to the end picks it up.
 */

/** How firmly it is drawn to where it should be, per second. A line that comes in is caught up with in about a third of one. */
const PULL = 14;
/** The first step, before it is known how often the screen is drawn. */
const FIRST = 1 / 120;
/** How long it goes along after the end of an answer. */
const LAST_MS = 2_500;
/** This near to the end counts as being there. */
const NEAR = 60;
/**
 * Where it is and how fast. It goes by the time that has passed and not by the number of steps, so it looks the same
 * at 60 pictures a second and at 120; and as it keeps its speed when the goal moves on, it neither starts nor stops
 * with a jerk.
 */
class Walk {
  pos = 0;
  private speed = 0;
  /** The time of the last step; 0 before the first. */
  private at = 0;
  start(pos: number) {
    this.pos = pos;
    this.speed = this.at = 0;
  }
  /** Sets off together with the keyboard. */
  ride(pos: number, goal: number) {
    const { from, speed } = goal > pos ? KEYBOARD.up : KEYBOARD.down;
    this.start(goal + (pos - goal) * from);
    this.speed = speed * (pos - goal);
  }
  step(goal: number, now: number, pull = PULL): number {
    const dt = this.at ? Math.min(0.05, Math.max(0, now - this.at) / 1000) : FIRST;
    this.at = now;
    const next = spring(this.pos - goal, this.speed, dt, pull);
    this.speed = next.speed;
    this.pos = goal + next.at;
    if (lessMotion() || (Math.abs(next.at) < 0.4 && Math.abs(next.speed) < 12)) this.start(goal);
    return this.pos;
  }
}
/* ---------------- while a keyboard comes or goes: see keyboard.ts ---------------- */

/** `out`: so much further down it goes on than its place; `end`: so much is empty below its text. For this moment only. */
const spares = new WeakMap<HTMLElement, { out: number; end: number }>();
export function spare(box: HTMLElement, { out = 0, end = 0 }: { out?: number; end?: number }): () => void {
  const [padding, margin] = [box.style.paddingBottom, box.style.marginBottom];
  box.style.paddingBottom = `${parseFloat(getComputedStyle(box).paddingBottom) + out + end}px`;
  if (out) box.style.marginBottom = `${-out}px`;
  spares.set(box, { out, end });
  return () => {
    spares.delete(box);
    box.style.paddingBottom = padding;
    box.style.marginBottom = margin;
  };
}
/** How high it is, and how far it can be scrolled, apart from that. */
export const heightOf = (box: HTMLElement) => box.clientHeight - (spares.get(box)?.out ?? 0);
const farthest = (box: HTMLElement) => Math.max(0, box.scrollHeight - box.clientHeight - (spares.get(box)?.end ?? 0));

const glides = new WeakMap<HTMLElement, Glide>();
/** What is read goes to where it belongs in the new height, as fast as the keyboard. `rests`: nothing has set off before it. */
export function rideAlong(box: HTMLElement, rests = false) {
  const glide = glides.get(box);
  if (glide?.ride(rests) || box.scrollTop <= farthest(box)) return;
  const walk = new Walk();
  if (rests) walk.start(box.scrollTop);
  else walk.ride(box.scrollTop, farthest(box));
  box.scrollTop = walk.pos;
  const step = (at: number) => {
    // Taken by a finger, or by a glide that has begun meanwhile.
    if (Math.abs(box.scrollTop - walk.pos) > 1.5 || glide?.on) return;
    const goal = farthest(box);
    box.scrollTop = walk.step(goal, at, KEYBOARD.pull);
    if (walk.pos !== goal) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const lessMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Takes a box to its end in the same movement, for as long as `on` says so. Who lets go, and when, is up to the
 * caller. More than a screen and a half away it is there at once: that is another conversation, not a new line.
 */
export function glideToEnd(box: HTMLElement, on: () => boolean): { kick: () => void; stop: () => void } {
  let raf = 0;
  const walk = new Walk();
  const step = (at: number) => {
    raf = 0;
    if (!on()) return;
    const goal = Math.max(0, box.scrollHeight - box.clientHeight);
    // Moved by something else meanwhile, it goes on from there.
    if (Math.abs(box.scrollTop - walk.pos) > 1.5) walk.start(box.scrollTop);
    if (goal - walk.pos > 1.5 * box.clientHeight || goal < walk.pos) walk.start(goal);
    box.scrollTop = walk.step(goal, at);
    if (walk.pos !== goal) raf = requestAnimationFrame(step);
  };
  return {
    kick: () => {
      if (raf || !on()) return;
      walk.start(box.scrollTop);
      raf = requestAnimationFrame(step);
    },
    stop: () => cancelAnimationFrame(raf),
  };
}

export class Glide {
  on = false;
  /** A finger is on it. */
  private held = false;
  private readonly walk = new Walk();
  private raf = 0;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private away = false;
  /** What lies over the top of the box, such as a bar of glass: a question comes to rest below that. */
  private cover = 0;
  /** Until then it goes along although nothing arrives any more: the last words are still being written, and pictures load. */
  private until = 0;
  private readonly gone = new AbortController();

  constructor(
    private readonly box: HTMLElement,
    private readonly o: {
      /** The newest question, and the end of what follows it. At `rest` it stops before: only a glimpse of what comes below. */
      marks: () => { question: HTMLElement; end: HTMLElement; rest?: Element | null } | null;
      /** Something is still arriving. */
      busy: () => boolean;
      /** The end is out of view and it does not follow: time for the arrow. */
      onAway: (away: boolean) => void;
      /** Its height changes: what depends on that comes first. */
      onRide?: () => void;
    },
  ) {
    glides.set(box, this);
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
      if (this.on && !this.held && Math.abs(box.scrollTop - this.walk.pos) > 3) this.letGo();
      if (!this.on) this.rest();
      this.look();
    });
  }

  private goal(): number {
    const { box } = this;
    const marks = this.o.marks();
    const max = farthest(box);
    if (!marks) return max;
    const top = box.getBoundingClientRect().top - box.scrollTop;
    const to = (end: Element) => goalOf({ question: marks.question.getBoundingClientRect().top - top - this.cover, end: end.getBoundingClientRect().bottom - top, height: heightOf(box), max });
    // Whoever went on below it by hand is not taken back.
    const rest = marks.rest ? to(marks.rest) : null;
    return rest !== null && rest >= box.scrollTop - 1 ? rest : to(marks.end);
  }

  private measure() {
    this.cover = parseFloat(getComputedStyle(this.box).paddingTop) || 0;
  }

  /** Follows, gliding to where that is. */
  follow() {
    this.measure();
    // Asked with a tap in the feed: the tap itself does not hold it back.
    clearTimeout(this.settle);
    this.on = true;
    // From far away only the last bit is gone through: the rest would be a blur.
    const { box } = this;
    box.scrollTop = Math.max(box.scrollTop, this.goal() - box.clientHeight);
    this.pause();
    this.kick();
    this.look();
  }

  /** Is there at once, as when a chat is opened. */
  jump() {
    this.measure();
    this.on = true;
    this.until = performance.now() + LAST_MS;
    this.box.scrollTop = this.goal();
    this.walk.start(this.box.scrollTop);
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
    this.walk.start(this.box.scrollTop);
    this.raf = requestAnimationFrame(this.step);
  }

  /** The keyboard comes or goes. Someone at the end stays there, also when nothing arrives. False when it stays where it is. */
  ride(rests = false): boolean {
    this.o.onRide?.();
    if (this.held || (!this.on && this.away)) return false;
    clearTimeout(this.settle);
    this.on = true;
    this.pause();
    const goal = this.goal();
    if (lessMotion()) this.box.scrollTop = goal;
    if (rests) this.walk.start(this.box.scrollTop);
    else this.walk.ride(this.box.scrollTop, goal);
    this.box.scrollTop = this.walk.pos;
    this.raf = requestAnimationFrame(this.step);
    return true;
  }

  /** Content came in above: what is being read stays where it is. */
  shift(by: number) {
    this.box.scrollTop += by;
    this.walk.start(this.box.scrollTop);
  }

  destroy() {
    glides.delete(this.box);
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
    const goal = this.goal();
    this.box.scrollTop = this.walk.step(goal, at, spares.has(this.box) ? KEYBOARD.pull : PULL);
    if (this.o.busy()) this.until = at + LAST_MS;
    // Come to rest with nothing more to come, it stays put: what someone opens in it then does not move it.
    if (this.walk.pos !== goal || at < this.until) this.raf = requestAnimationFrame(this.step);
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
