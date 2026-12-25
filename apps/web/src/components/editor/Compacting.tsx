"use client";
import * as React from "react";
import type { Squish } from "@gleamsuite/core";

/*
 * A long chat is made shorter for the model: a few of its words come up in the counter and are squished into the bar
 * that says how full the model is, which then shrinks. It holds nothing up, as the model reads meanwhile. Only
 * `transform` and `opacity` change, so the browser plays all of it by itself.
 */

/** How long the words can be read before they go. */
const READ_MS = 430;
const TIMES: Record<Squish, { word: number; bar: number }> = { flat: { word: 210, bar: 430 }, side: { word: 120, bar: 700 } };
/** From the first move of the bar to the end. */
const REST_MS = 850;

/** A few words from the beginning of a chat, without its markup. `texts`: what was asked and answered, from the first on. */
export function wordsOf(texts: (string | undefined)[], lines = 3): string[] {
  const found: string[] = [];
  for (const text of texts) {
    if (found.length >= lines) break;
    const plain = (text ?? "")
      .slice(0, 400)
      .replace(/<[^>]*>/g, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .split("\n")
      .map((l) => l.replace(/^[\s#>*+-]+|[*_`|]+/g, " ").replace(/\s+/g, " ").trim())
      .find((l) => /\p{L}/u.test(l));
    if (!plain) continue;
    // Whole words, as many as fit; the box cuts off what is still too long.
    const some = plain.length <= 36 ? plain : plain.slice(0, 37).replace(/\s+\S*$/, "");
    found.push(some.replace(/[\s,;:–-]+$/, ""));
  }
  return found;
}

/** `wait`: until the counter has come to its place. `onBar`: the words are in the bar, which can shrink now. */
export function Compacting({ lines, kind, wait = 0, onWords, onBar, onDone }: { lines: string[]; kind: Squish; wait?: number; onWords: () => void; onBar: () => void; onDone: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const word = React.useRef<HTMLSpanElement>(null);
  const o = React.useRef({ kind, wait, onWords, onBar, onDone });
  React.useLayoutEffect(() => {
    o.current = { kind, wait, onWords, onBar, onDone };
  });
  React.useLayoutEffect(() => {
    const { kind, wait } = o.current;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const runs: Animation[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const go = (el: Element, frames: Keyframe[], duration: number, delay = 0, easing = "linear") => void runs.push(el.animate(frames, { duration, delay, easing, fill: "both" }));
    const after = (ms: number, then: () => void) => void timers.push(setTimeout(then, ms));
    const rows = [...box.current!.children];
    const n = rows.length;
    const bar = box.current!.parentElement!.querySelector(".gs-count-full")!;
    /* The word itself gives way when the others do. */
    const giveWay = (delay: number) =>
      [...word.current!.children].forEach((letter, i) =>
        go(letter, [{ transform: "none" }, { transform: "scale(1.16, 0.5)", offset: 0.32 }, { transform: "scale(0.94, 1.14)", offset: 0.62 }, { transform: "none" }], 460, delay + i * 11, "ease-in-out"),
      );
    const flat = (row: Element, i: number, by: number) =>
      go(row, [
        { transform: "none", opacity: 0.92, easing: "ease-out" },
        { transform: "translateY(-3px) scale(0.985, 1.12)", opacity: 1, offset: 0.24, easing: "cubic-bezier(0.6, 0, 0.9, 0.5)" },
        { transform: `translateY(${by}px) scale(1.05, 0.16)`, opacity: 1, offset: 0.7, easing: "ease-out" },
        { transform: `translateY(${by}px) scale(1, 0.24)`, opacity: 0.9, offset: 0.84, easing: "ease-in" },
        { transform: `translateY(${by}px) scale(0.5, 0.2)`, opacity: 0 },
      ], 560, (n - 1 - i) * 62);
    const side = (row: Element, i: number, by: number) =>
      go(row, [
        { transform: "none", opacity: 0.92, easing: "cubic-bezier(0.5, 0, 0.2, 1)" },
        { transform: "scale(0.2, 1.05)", opacity: 1, offset: 0.4, easing: "ease-in-out" },
        { transform: "scale(0.29, 0.97)", opacity: 1, offset: 0.54, easing: "ease-in-out" },
        { transform: "scale(0.25, 1)", opacity: 1, offset: 0.66, easing: "cubic-bezier(0.6, 0, 0.9, 0.5)" },
        { transform: `translateY(${by}px) scale(0.25, 0.2)`, opacity: 0.9, offset: 0.9 },
        { transform: `translateY(${by}px) scale(0.2, 0.1)`, opacity: 0 },
      ], 820, i * 50);

    after(wait, () => {
      o.current.onWords();
      if (calm) return void after(300, () => (o.current.onBar(), after(900, () => o.current.onDone())));
      rows.forEach((row, i) => go(row, [{ opacity: 0, transform: "translateY(9px)" }, { opacity: 0.92, transform: "none" }], 300, 60 + i * 45, "cubic-bezier(0.22, 1, 0.36, 1)"));
      after(READ_MS + n * 45, () => {
        // Measured now, when both the counter and the words have come to rest.
        const floor = bar.getBoundingClientRect().bottom;
        const ways = rows.map((row) => floor - row.getBoundingClientRect().bottom);
        rows.forEach((row, i) => (kind === "flat" ? flat : side)(row, i, ways[i]!));
        // On one line there is no room for both: the word comes when the others are gone.
        const alone = getComputedStyle(word.current!).opacity === "0";
        const t = TIMES[kind];
        if (!alone) giveWay(t.word);
        after(t.bar, () => {
          o.current.onBar();
          if (alone) giveWay(60);
          go(bar, [{ transform: "none" }, { transform: "scaleY(2)", offset: 0.3 }, { transform: "scaleY(0.85)", offset: 0.65 }, { transform: "none" }], 420, 0, "ease-in-out");
          after(REST_MS, () => o.current.onDone());
        });
      });
    });
    return () => {
      timers.forEach(clearTimeout);
      for (const run of runs) run.cancel();
    };
  }, []);
  return (
    <>
      <div ref={box} className="gs-press" aria-hidden>
        {lines.map((l, i) => (
          <div key={i} dir="auto">
            {l}
          </div>
        ))}
      </div>
      <span className="sr-only" role="status">
        Compacting this chat
      </span>
      <span ref={word} className="gs-saying" aria-hidden>
        {[..."Compacting"].map((c, i) => (
          <b key={i}>{c}</b>
        ))}
      </span>
    </>
  );
}
