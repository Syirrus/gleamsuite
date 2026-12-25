"use client";
import * as React from "react";
import type { VoiceShape } from "@gleamsuite/core";
import { voiceColours, type VoiceInk } from "@/lib/voiceInk";

const calmly = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Stays true for this long after `on` ended, for what leaves with an animation. */
export function useLinger(on: boolean, ms: number): boolean {
  const [stays, setStays] = React.useState(on);
  if (on && !stays) setStays(true);
  React.useEffect(() => {
    if (on || !stays) return;
    const timer = setTimeout(() => setStays(false), ms);
    return () => clearTimeout(timer);
  }, [on, stays, ms]);
  return on || stays;
}

/* ---------------- the light round a box ---------------- */

/** The way round the edge as points, each at its share of the whole length, so the light keeps one speed. */
function wayRound(w: number, h: number, radius: string): { long: number; frames: Keyframe[] } {
  const round = parseFloat(radius) || 0;
  // A round box says how round it is in shares of its size.
  const [rx, ry] = radius.endsWith("%") ? [(w * round) / 100, (h * round) / 100] : Array(2).fill(Math.min(round, w / 2, h / 2)) as [number, number];
  const points: [number, number][] = [];
  for (const [i, [x, y]] of ([[w - rx, ry], [w - rx, h - ry], [rx, h - ry], [rx, ry]] as const).entries()) {
    for (let step = 0; step <= 8; step++) {
      const angle = ((i - 1 + step / 8) * Math.PI) / 2;
      points.push([x + rx * Math.cos(angle), y + ry * Math.sin(angle)]);
    }
  }
  points.push(points[0]!);
  let long = 0;
  const at = points.map(([x, y], i) => (long += i ? Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]) : 0));
  return { long, frames: points.map(([x, y], i) => ({ transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`, offset: Math.min(1, at[i]! / long) })) };
}

/**
 * A line of light that runs round the box it is put in while someone speaks into that. With `twist` a second one in
 * another colour goes the other way. `quick`: it is being summed up. The edge lights up once when all is `done`.
 */
export function VoiceRing({ on, twist, quick, done }: { on: boolean; twist: boolean; quick: boolean; done: number }) {
  const there = useLinger(on, 900);
  const ring = React.useRef<HTMLSpanElement>(null);
  const lights = React.useRef<Animation[]>([]);
  const rate = quick ? 1.9 : 1;
  const speed = React.useRef(rate);
  React.useEffect(() => {
    speed.current = rate;
    for (const light of lights.current) light.updatePlaybackRate(rate);
  }, [rate]);
  // Nothing goes on moving that nobody sees.
  React.useEffect(() => {
    const el = ring.current;
    if (!there || !el || calmly()) return;
    let size = "";
    const run = () => {
      const [w, h] = [el.offsetWidth, el.offsetHeight];
      if (!w || size === `${w} ${h}`) return;
      size = `${w} ${h}`;
      el.style.setProperty("--d", `${Math.max(36, Math.min(190, w * 0.5))}px`);
      const { long, frames } = wayRound(w, h, getComputedStyle(el).borderTopLeftRadius);
      const duration = Math.max(1900, Math.min(3800, long / 0.36));
      lights.current = [...el.children].map((dot, i) => {
        const was = lights.current[i];
        // The second light goes the other way, a little slower, so they never meet at the same place.
        const time = i ? duration * 1.3 : duration;
        const share = was ? (was.effect!.getComputedTiming().progress ?? 0) : i ? 0.65 : 0;
        const light = dot.animate(frames, { duration: time, iterations: Infinity, direction: i ? "reverse" : "normal" });
        light.currentTime = (i ? 1 - share : share) * time;
        light.playbackRate = speed.current;
        was?.cancel();
        return light;
      });
    };
    const watch = new ResizeObserver(run);
    watch.observe(el);
    return () => {
      watch.disconnect();
      for (const light of lights.current) light.cancel();
      lights.current = [];
    };
  }, [there]);
  // What was finished before this box was spoken into does not light it.
  const [before] = React.useState(done);
  if (!there) return null;
  return (
    <span ref={ring} aria-hidden className="gs-ring no-print" data-on={on || undefined} data-twist={(twist && !quick) || undefined} data-done={(!on && done > before) || undefined}>
      <i />
      <i />
    </span>
  );
}

/* ---------------- the voice in the bar below a cell ---------------- */

interface Strand {
  /** How many waves of two lengths make up its line, and how long that takes to pass by. */
  waves: [number, number];
  ms: number;
  second?: boolean;
  faint?: number;
  back?: boolean;
  /** It follows the voice slowly. */
  slow?: boolean;
  /** Where it is in turning over the others. */
  turn?: number;
}
const PLAIN: Strand[] = [
  { waves: [2, 3], ms: 3400 },
  { waves: [3, 4], ms: 5200, faint: 0.38, slow: true },
];
/** Ramble: strands that run both ways and turn over each other. */
const TWISTED: Strand[] = [
  { waves: [2, 3], ms: 3800, turn: 0 },
  { waves: [2, 5], ms: 4700, second: true, back: true, turn: 2.1 },
  { waves: [3, 4], ms: 6100, faint: 0.5, back: true, slow: true, turn: 4.2 },
  { waves: [1, 4], ms: 5400, second: true, faint: 0.5, slow: true, turn: 1 },
];
/** One bar and the space after it. */
const BAR = 6;

/** Waves are drawn once, and then only slid sideways and stretched. Returns how to stretch them for a picture. */
function strands(host: HTMLElement, twist: boolean): (now: number, ink: VoiceInk) => void {
  const [w, h, calm] = [host.offsetWidth, host.offsetHeight, calmly()];
  const cycles = Math.max(1, Math.round(w / 260));
  const all = (twist ? TWISTED : PLAIN).map((strand) => {
    let line = "";
    for (let x = 0; x <= 2 * w + 5; x += 5) {
      const v = strand.waves.reduce((sum, k, i) => sum + Math.sin((2 * Math.PI * k * cycles * x) / w + i * 1.7 + strand.ms), 0) / 2;
      line += `${x ? "L" : "M"}${x} ${(h / 2 + v * (h / 2 - 3)).toFixed(1)}`;
    }
    const el = document.createElement("span");
    el.innerHTML = `<i><svg width="${2 * w}" height="${h}"><path d="${line}"/></svg></i>`;
    const slides = el.firstElementChild as HTMLElement;
    slides.style.opacity = String(strand.faint ?? 1);
    if (strand.second) slides.style.color = "var(--second)";
    host.prepend(el);
    if (!calm) slides.animate([{ transform: "none" }, { transform: `translateX(${-w}px)` }], { duration: strand.ms * Math.max(1, w / 330), iterations: Infinity, direction: strand.back ? "reverse" : "normal" });
    return { el, strand };
  });
  return (now, ink) => {
    for (const { el, strand } of all) {
      const loud = strand.slow ? ink.slow : 0.35 * ink.quick + 0.65 * ink.slow;
      const turn = strand.turn === undefined || calm ? 1 : Math.cos(now / 620 + strand.turn);
      el.style.transform = `scaleY(${(Math.min(1, loud * 1.25) * turn + 0.015).toFixed(3)})`;
    }
  };
}

/** Bars move along as the voice is heard: from the right, or both ways from the middle for Ramble. */
function bars(host: HTMLElement, twist: boolean): (now: number, ink: VoiceInk, ms: number) => void {
  const [w, h] = [host.offsetWidth, host.offsetHeight];
  const sharp = Math.min(3, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [w * sharp, h * sharp];
  host.prepend(canvas);
  const g = canvas.getContext("2d")!;
  g.scale(sharp, sharp);
  const colours = voiceColours(host);
  const heard: number[] = [];
  let moved = 0;
  return (_now, ink, ms) => {
    for (moved += ms / 55; moved >= 1; moved--) {
      heard.unshift(ink.quick);
      if (heard.length > 200) heard.pop();
    }
    g.clearRect(0, 0, w, h);
    const draw = (side: number, x: (i: number) => number, late: number) => {
      g.fillStyle = colours[side]!;
      g.beginPath();
      for (let i = 0; i * BAR < (twist ? w / 2 : w) + BAR; i++) {
        const high = Math.max(3, (heard[i + late] ?? 0) * (h - 6));
        g.roundRect(x(i + moved) - 1.5, (h - high) / 2, 3, high, 1.5);
      }
      g.fill();
    };
    if (!twist) return draw(0, (i) => w - i * BAR, 0);
    draw(0, (i) => w / 2 + i * BAR, 0);
    draw(1, (i) => w / 2 - i * BAR, 3);
  };
}

/** The voice as it is heard right now. */
export function VoiceWaves({ ink, shape, twist, working }: { ink: VoiceInk; shape: VoiceShape; twist: boolean; working: boolean }) {
  const host = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const el = host.current!;
    const draw = (shape === "bars" ? bars : strands)(el, twist);
    const stop = ink.watch((now, ms) => draw(now, ink, ms));
    return () => {
      stop();
      el.replaceChildren();
    };
  }, [ink, shape, twist]);
  return (
    <span className="gs-voice-waves" data-working={working || undefined} aria-hidden>
      <span ref={host} />
      <i />
    </span>
  );
}
