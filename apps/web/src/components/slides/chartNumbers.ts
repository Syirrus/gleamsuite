"use client";
import * as React from "react";
import type { ChartData, ChartSource, SlideElement } from "@gleamsuite/core";
import type { NumbersAsk, SheetNumbers } from "@gleamsuite/core/sheets";
import { askAgain, isChart, numbersPath } from "@gleamsuite/core/slides";
import { api } from "@/lib/api";

/* The numbers of a chart on a slide, and whether its spreadsheet has newer ones. */

export const askNumbers = (fileId: string, ask: NumbersAsk) => api<SheetNumbers>(numbersPath(fileId, ask));

/** What a chart shows from now on: the numbers as they are now, and where they were found. */
export interface FreshNumbers {
  data: ChartData;
  source: ChartSource;
}
export const freshOf = (fileId: string, got: SheetNumbers): FreshNumbers | null => {
  if (!got.found) return null;
  const { data, ...place } = got.found;
  return { data, source: { fileId, name: got.name, ...place, at: Date.now() } };
};
export const sameNumbers = (a: ChartData, b: ChartData) =>
  JSON.stringify([a.categories, a.series.map((s) => [s.name, s.values])]) === JSON.stringify([b.categories, b.series.map((s) => [s.name, s.values])]);

/** Asked for a moment ago: going through the slides does not ask for each one again. */
const asked = new Map<string, { at: number; got: Promise<FreshNumbers | null> }>();
const KEPT = 60_000;
export function readFresh(source: ChartSource, now = false): Promise<FreshNumbers | null> {
  const key = numbersPath(source.fileId, askAgain(source));
  const known = asked.get(key);
  if (known && !now && Date.now() - known.at < KEPT) return known.got;
  const got = askNumbers(source.fileId, askAgain(source)).then((r) => freshOf(source.fileId, r));
  got.catch(() => {});
  asked.set(key, { at: Date.now(), got });
  return got;
}

/** For each chart of a slide whose spreadsheet has other numbers now: those numbers. */
export function useFreshNumbers(elements: SlideElement[], on: boolean): Map<string, FreshNumbers> {
  const charts = elements.filter(isChart).filter((el) => el.chart.source);
  const key = on ? charts.map((el) => `${el.id} ${numbersPath(el.chart.source!.fileId, askAgain(el.chart.source!))}`).join("\n") : "";
  const [found, setFound] = React.useState<Map<string, FreshNumbers>>(new Map());
  const list = React.useRef(charts);
  list.current = charts;
  React.useEffect(() => {
    setFound((was) => (was.size ? new Map() : was));
    if (!key) return;
    let live = true;
    const look = () => {
      if (document.visibilityState === "hidden") return;
      for (const { id, chart } of list.current)
        readFresh(chart.source!).then(
          (fresh) => live && fresh && setFound((was) => new Map(was).set(id, fresh)),
          () => {},
        );
    };
    look();
    // Somebody who changed the spreadsheet in another tab comes back here.
    const timer = setInterval(look, KEPT);
    document.addEventListener("visibilitychange", look);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [key]);
  return new Map(charts.flatMap(({ id, chart }) => {
    const fresh = found.get(id);
    return fresh && !sameNumbers(fresh.data, chart.data) ? [[id, fresh] as const] : [];
  }));
}
