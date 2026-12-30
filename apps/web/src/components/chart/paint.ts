import { PART_TAG, partLook, partPlace, partText, type ChartPart } from "@gleamsuite/core";

/* Puts a chart on the page and moves it: a part that was there goes to its new place, a new one grows from where it starts. */

type Where = ChartPart["v"];
interface Kept {
  el: SVGElement;
  part: ChartPart;
  /** Where it is, where it came from and where it goes. */
  now: Where;
  from: Where;
  to: Where;
  at: number;
  gone: boolean;
}
const drawn = new WeakMap<SVGSVGElement, { parts: Map<string, Kept>; frame: number }>();

const between = (a: Where, b: Where, x: number): Where => {
  const out: Where = {};
  for (const key in b) {
    const [p, q] = [a[key], b[key]!];
    if (Array.isArray(q)) out[key] = Array.isArray(p) && p.length === q.length ? q.map((n, i) => p[i]! + (n - p[i]!) * x) : q;
    else out[key] = typeof p === "number" ? p + (q - p) * x : q;
  }
  return out;
};
const put = (el: SVGElement, attrs: Record<string, string | number>) => {
  for (const name in attrs) {
    // As a style, so that colours of the page's theme work.
    if (name === "fill" || name === "stroke") el.style.setProperty(name, String(attrs[name]));
    else el.setAttribute(name, String(attrs[name]));
  }
};
const show = (k: Kept) => {
  put(k.el, partPlace(k.part, k.now));
  if (k.part.t === "text") {
    const said = partText(k.part, k.now);
    if (k.el.textContent !== said) k.el.textContent = said;
  }
};

export interface PaintOptions {
  /** How long a part moves. 0 puts everything in place at once. */
  ms?: number;
  /** How much later each next part in line starts. */
  each?: number;
  /** How long everything waits where it is before it moves. */
  wait?: number;
}

export function paintChart(svg: SVGSVGElement, parts: ChartPart[], { ms = 0, each = 0, wait = 0 }: PaintOptions = {}): void {
  let all = drawn.get(svg);
  if (!all) drawn.set(svg, (all = { parts: new Map(), frame: 0 }));
  const kept = all;
  cancelAnimationFrame(kept.frame);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) ms = 0;
  const now = performance.now();
  // Many bars in line would keep people waiting: together they take no longer than a second.
  const last = Math.max(0, ...parts.map((p) => p.i ?? 0));
  const pause = last * each > 900 ? 900 / last : each;
  const named = new Set<string>();
  for (const part of parts) {
    named.add(part.k);
    let k = kept.parts.get(part.k);
    if (k && PART_TAG[k.part.t] !== PART_TAG[part.t]) {
      k.el.remove();
      k = undefined;
    }
    if (!k) {
      k = { el: document.createElementNS("http://www.w3.org/2000/svg", PART_TAG[part.t]), part, now: { ...part.v, ...part.from }, from: {}, to: {}, at: 0, gone: false };
      k.el.dataset.k = part.k;
      kept.parts.set(part.k, k);
    }
    const look = partLook(part);
    for (const name of ["stroke", "stroke-dasharray", "stroke-linejoin", "fill-opacity"]) {
      if (name in look) continue;
      if (name === "stroke") k.el.style.removeProperty(name);
      else k.el.removeAttribute(name);
    }
    put(k.el, look);
    Object.assign(k, { part, from: k.now, to: part.v, at: now + wait + (part.i ?? 0) * pause, gone: false });
    svg.append(k.el);
  }
  for (const [name, k] of kept.parts) if (!named.has(name)) Object.assign(k, { from: k.now, to: { ...k.now, o: 0 }, at: now + wait, gone: true });
  const turn = (time: number) => {
    let more = false;
    for (const [name, k] of kept.parts) {
      const x = ms ? Math.max(0, Math.min(1, (time - k.at) / (k.gone ? ms * 0.4 : ms))) : 1;
      k.now = x === 1 ? k.to : between(k.from, k.to, 1 - (1 - x) ** 4);
      show(k);
      if (x < 1) more = true;
      else if (k.gone) {
        k.el.remove();
        kept.parts.delete(name);
      }
    }
    if (more) kept.frame = requestAnimationFrame(turn);
  };
  turn(now);
}

/** A chart that is there but has not come in yet: its axes and words, with everything that grows still at its start. */
export const holdChart = (svg: SVGSVGElement, parts: ChartPart[]): void => paintChart(svg, parts.map((p) => ({ ...p, v: { ...p.v, ...p.from } })));
