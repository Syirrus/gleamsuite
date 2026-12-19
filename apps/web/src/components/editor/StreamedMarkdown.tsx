"use client";
import * as React from "react";
import { cn } from "@gleamsuite/ui";
import { markdownToHtml } from "@/components/docs/markdown";

/** How long freshly shown text takes to fade in, in milliseconds. Kept in step with `.gs-md-in` in globals.css. */
const FADE_MS = 420;
/** The steady reading pace, in characters a second, when the model is not far ahead. */
const BASE_CPS = 90;
/** However far behind the display falls, it catches up within about this many seconds. */
const CATCH_UP_S = 0.9;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Closes markup that is still open while a reply streams in, so a half-written "**bold" shows as bold
 * rather than as raw asterisks. The finished reply is shown exactly as written.
 */
function settle(text: string): string {
  let s = text;
  const fences = s.match(/^\s*(```|~~~)/gm)?.length ?? 0;
  if (fences % 2 === 1) return s; // Inside a code block nothing else is markup; the converter runs it to the end.
  // A lone marker at the very end has nothing to wrap yet; leave it out for this frame.
  s = s.replace(/(\*\*|\*|__|~~|`)$/, "");
  const lastLine = s.slice(s.lastIndexOf("\n") + 1);
  if ((lastLine.match(/`/g)?.length ?? 0) % 2 === 1) s += "`";
  const plain = lastLine.replace(/`[^`]*`/g, "");
  if ((plain.match(/\*\*/g)?.length ?? 0) % 2 === 1) s += "**";
  if ((plain.match(/~~/g)?.length ?? 0) % 2 === 1) s += "~~";
  return s;
}

/** A line that is only bold text, as models write for a heading, gets its own paragraph instead of running into the next line. */
const spaceHeadings = (text: string) => text.replace(/^(\s*\*\*[^*\n]+\*\*:?[ \t]*)\n(?=[ \t]*\S)/gm, "$1\n\n");

/** Reveals `text` at a smooth, even pace, speeding up only when the model runs well ahead. */
function useSmoothLength(text: string, streaming: boolean): number {
  const [shown, setShown] = React.useState(() => (streaming && !reducedMotion() ? 0 : text.length));
  const pos = React.useRef(shown);
  const last = React.useRef(text);

  React.useEffect(() => {
    // A new reply, or one rewritten from the start, carries on from what the two have in common.
    const before = last.current;
    last.current = text;
    let common = 0;
    const limit = Math.min(text.length, before.length, Math.ceil(pos.current));
    while (common < limit && text[common] === before[common]) common++;
    pos.current = Math.min(pos.current, common);
    if (reducedMotion()) {
      pos.current = text.length;
      setShown(text.length);
      return;
    }
    let frame = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      const behind = text.length - pos.current;
      if (behind <= 0) {
        pos.current = text.length;
        setShown(text.length);
        return;
      }
      const cps = Math.max(BASE_CPS, behind / CATCH_UP_S);
      pos.current = Math.min(text.length, pos.current + cps * dt);
      setShown(Math.floor(pos.current));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text]);

  return Math.min(shown, text.length);
}

interface Mark {
  start: number;
  end: number;
  at: number;
}

/** Wraps the text that appeared in the last moment in spans that fade in, continuing each fade across redraws. */
function fadeFresh(root: HTMLElement, marks: Mark[], now: number) {
  if (!marks.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  let offset = 0;
  for (const node of nodes) {
    const len = node.data.length;
    const from = offset;
    offset += len;
    const hits = marks.filter((m) => m.end > from && m.start < from + len);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const m of hits) {
      const a = Math.max(0, m.start - from);
      const b = Math.min(len, m.end - from);
      if (a < cursor) continue;
      if (a > cursor) frag.append(node.data.slice(cursor, a));
      const span = document.createElement("span");
      span.className = "gs-md-in";
      span.style.animationDelay = `${-(now - m.at)}ms`;
      span.textContent = node.data.slice(a, b);
      frag.append(span);
      cursor = b;
    }
    if (cursor < len) frag.append(node.data.slice(cursor));
    node.replaceWith(frag);
  }
}

/** An assistant reply shown as formatted text, streamed in smoothly while it is being written. */
/**
 * Where a long text starts being shown when only about `keep` characters of it are kept. The start moves forward
 * in large steps and always at a line break, so it stays put for long stretches and the fade carries on undisturbed.
 */
function windowStart(text: string, upto: number, keep: number): number {
  if (upto <= keep) return 0;
  const step = Math.max(1, Math.floor(keep / 2));
  const want = Math.floor((upto - keep) / step + 1) * step;
  const brk = text.lastIndexOf("\n", want);
  return brk > want - step ? brk + 1 : want;
}

/**
 * An assistant reply shown as formatted text, streamed in smoothly while it is being written.
 * `keep` shows only the last few thousand characters of a long text, such as the model's reasoning.
 * `className` replaces the default text size and colour.
 */
export function StreamedMarkdown({ text, streaming, className, keep }: { text: string; streaming: boolean; className?: string; keep?: number }) {
  const length = useSmoothLength(text, streaming);
  const visible = text.slice(keep ? windowStart(text, length, keep) : 0, length);
  const animating = streaming || length < text.length;
  const html = React.useMemo(() => markdownToHtml(spaceHeadings(animating ? settle(visible) : visible)), [visible, animating]);
  const box = React.useRef<HTMLDivElement>(null);
  const marks = React.useRef<Mark[]>([]);
  const renderedLength = React.useRef(0);

  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.innerHTML = html;
    for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href^='http']")) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    const now = performance.now();
    const total = el.textContent?.length ?? 0;
    if (!animating || reducedMotion()) {
      marks.current = [];
    } else {
      if (total > renderedLength.current) marks.current.push({ start: renderedLength.current, end: total, at: now });
      marks.current = marks.current.filter((m) => now - m.at < FADE_MS && m.start < total);
      fadeFresh(el, marks.current, now);
    }
    renderedLength.current = total;
  }, [html, animating]);

  return <div ref={box} className={cn("gs-md break-words", className ?? "text-sm leading-relaxed text-text")} aria-busy={animating} />;
}
