"use client";
import * as React from "react";
import { type MasterSlide, type SlideChart, type SlideElement } from "@gleamsuite/core";
import { drawSlideChart, resolveFill, slideChartFrame, stepOf, textPads } from "@gleamsuite/core/slides";
import { ChartView } from "@/components/chart/ChartView";
import { RichText } from "./RichText";
import type { SlidePlay } from "./play";

type ChartElement = SlideElement & { chart: SlideChart };
const MOVE_MS = 700;

/** A chart on a slide: its title as text, and the chart drawn in the colours of the theme. */
export function SlideChartView({ el, elements, background, master, media, play }: {
  el: ChartElement; elements: SlideElement[]; background: string | undefined; master: MasterSlide; media: "static" | "live" | "playable"; play?: SlidePlay;
}) {
  const frame = React.useMemo(() => slideChartFrame(el, background, master), [el, background, master]);
  const { chart } = el;
  const still = media === "static" || chart.play === "none";
  const step = play?.taps === undefined ? undefined : stepOf(elements, el, play.taps);
  const { title, plot, colors, scale, font } = frame;

  // The chart of the slide before, as it was drawn there. Only what is there when this one appears counts.
  const [before] = React.useState(() => {
    const old = still ? undefined : play?.from?.charts.get(el.id);
    if (!old) return null;
    const was = slideChartFrame(old, play!.from!.background, master);
    return { parts: drawSlideChart(old.chart, was).parts, dx: old.x + was.plot.x - el.x - plot.x, dy: old.y + was.plot.y - el.y - plot.y };
  });
  const box = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!before || (!before.dx && !before.dy) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const run = box.current!.animate([{ transform: `translate(${before.dx}px, ${before.dy}px)` }, { transform: "none" }], { duration: MOVE_MS, easing: "cubic-bezier(0.25, 1, 0.5, 1)" });
    return () => run.cancel();
  }, [before]);

  const grow = !still && (play?.grow instanceof Set ? play.grow.has(el.id) : play?.grow === true);
  const pads = title && textPads(title);
  return (
    <div
      style={{
        position: "absolute", left: el.x, top: el.y, width: el.w, height: el.h, fontFamily: font, background: resolveFill(el, master) ?? undefined,
        transform: el.rotation ? `rotate(${el.rotation}deg)` : undefined,
      }}
    >
      {title && pads && (
        <div style={{ position: "absolute", left: title.x, top: title.y, width: title.w, height: title.h, padding: `${pads.t}px ${pads.r}px ${pads.b}px ${pads.l}px`, boxSizing: "border-box", overflow: "hidden" }}>
          <RichText el={title} master={master} />
        </div>
      )}
      <div ref={box} style={{ position: "absolute", left: plot.x, top: plot.y, width: plot.w, height: plot.h }}>
        <ChartView
          data={chart.data} type={chart.kind} look={chart} title={title?.text} width={plot.w} height={plot.h} colors={colors} scale={scale} step={step}
          grow={grow} hold={play?.hold && chart.play !== "none"} wait={before ? 0 : play?.wait} from={before?.parts} still={still} tips={media === "playable"}
          empty={<span style={{ color: colors.muted, fontSize: 12 * scale }}>No numbers to show</span>}
        />
      </div>
    </div>
  );
}
