import type { SlideChart, SlideElement } from "@gleamsuite/core";
import { chartsBefore, isChart, type SlideData, type SlideTransition } from "@gleamsuite/core/slides";

/** How a slide comes in while it is presented. */
export interface SlidePlay {
  /** How often the presenter tapped on this slide. Charts shown in steps go one further with each. */
  taps?: number;
  /** Which charts grow when they appear: all of them, or the ones named. */
  grow?: boolean | ReadonlySet<string>;
  /** Its charts are there but wait to grow until the slide is in front. */
  hold?: boolean;
  /** How long its charts wait, for the slide to have come in. */
  wait?: number;
  /** The charts that come out of one of the slide before, and what that slide looked like. */
  from?: { charts: Map<string, SlideElement & { chart: SlideChart }>; background: string | undefined };
  /** How single elements come in, where the slide does not do so as a whole. */
  enter?: ReadonlyMap<string, SlideTransition>;
  /** The colour of the slide before, which fades out. */
  leaving?: string;
}

const alike = (a: SlideElement, b: SlideElement) => {
  const plain = ({ id: _, z: __, ...rest }: SlideElement) => JSON.stringify(rest);
  return plain(a) === plain(b);
};

/** How to go from one slide to the next: a chart that both have stays on the screen and changes, and the rest comes in around it. */
export function playInto(before: SlideData | undefined, now: SlideData, ground: string): SlidePlay {
  const wait = now.transition ? 280 : 120;
  const moves = now.elements.filter((e) => isChart(e) && e.chart.play !== "none");
  const charts = before && moves.length ? chartsBefore(before.elements, moves) : new Map<string, SlideElement & { chart: SlideChart }>();
  if (!before || !charts.size) return { grow: true, wait };
  const others = now.elements.filter((e) => !charts.has(e.id) && !before.elements.some((b) => alike(b, e)));
  const [was, is] = [before.background || ground, now.background || ground];
  return {
    grow: true, wait, from: { charts, background: before.background },
    ...(now.transition ? { enter: new Map(others.map((e) => [e.id, now.transition as SlideTransition])) } : {}),
    ...(was !== is ? { leaving: was } : {}),
  };
}
