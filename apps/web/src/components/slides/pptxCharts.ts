import type JSZip from "jszip";
import { OFFICE_NS, escapeXml, newId, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import {
  chartArrivals, chartShapes, isChart, slideOfficeChart, slideTiming, transitionXml, type Arrival, type FlyingCharts, type SlideData,
} from "@gleamsuite/core/slides";
import { chartRel, chartWithNumbers, nameCharts, putChart } from "@/components/chart/officeParts";
import { readOfficeChart } from "@/components/chart/readOffice";
import { kid, num } from "./importText";
import { colorIn, fillIn, type ThemeColors } from "./pptxColors";

/* Charts between a deck here and a PowerPoint file. */

/**
 * How the charts of a deck are written. "real" makes charts that can be changed in PowerPoint. "fly" draws the ones that
 * go on from slide to slide as shapes, which move there as they do here. "drawn" draws all of them, for a PDF.
 */
export type PptxCharts = "real" | "fly" | "drawn";

const EMU = 9525;

/** Puts the charts, the animations and the transitions into the slides the library wrote. */
export class ChartWriter {
  private charts = 0;
  constructor(private zip: JSZip, private make: () => JSZip, private master: MasterSlide, private font: string) {}

  /** `placed` are the elements in the order they were added; a chart holds its place with a shape named after its number there. */
  async slide(number: number, xml: string, data: SlideData, placed: SlideElement[], how: PptxCharts, flying: FlyingCharts): Promise<string> {
    const groups: Arrival[][] = [[]];
    const rels: string[] = [];
    let shapes = 20_000;
    const jobs: Promise<void>[] = [];
    let out = xml.replace(/<p:sp><p:nvSpPr><p:cNvPr id="(\d+)" name="chart (\d+)"[\s\S]*?<\/p:sp>/g, (_, id: string, at: string) => {
      const el = placed[Number(at)]!;
      if (!isChart(el)) return "";
      const name = how === "fly" ? flying.names.get(el.id) : undefined;
      if (how === "drawn" || name) {
        const drawn = chartShapes(el, data.background, this.master, this.font, () => String(++shapes), name);
        if (name && flying.first.has(el.id)) groups[0]!.push(...drawn.arrivals);
        return drawn.xml;
      }
      const made = slideOfficeChart(el, data.background, this.master, this.font);
      const n = ++this.charts;
      const [first = [], ...taps] = chartArrivals(made, id);
      groups[0]!.push(...first);
      groups.push(...taps);
      jobs.push(putChart(this.zip, this.make, "ppt", n, made));
      rels.push(chartRel(n, `../charts/chart${n}.xml`));
      const emu = (v: number) => Math.round(v * EMU);
      return (
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Chart ${n}" descr="${escapeXml(made.words)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>` +
        `<p:xfrm><a:off x="${emu(el.x)}" y="${emu(el.y)}"/><a:ext cx="${emu(el.w)}" cy="${emu(el.h)}"/></p:xfrm><a:graphic><a:graphicData uri="${OFFICE_NS.chart}"><c:chart xmlns:c="${OFFICE_NS.chart}" xmlns:r="${OFFICE_NS.rel}" r:id="rIdChart${n}"/></a:graphicData></a:graphic></p:graphicFrame>`
      );
    });
    await Promise.all(jobs);
    if (rels.length) {
      const path = `ppt/slides/_rels/slide${number}.xml.rels`;
      this.zip.file(path, (await this.zip.file(path)!.async("string")).replace("</Relationships>", `${rels.join("")}</Relationships>`));
    }
    const flown = how === "fly" && [...flying.names.keys()].some((id) => !flying.first.has(id));
    if (how !== "drawn") out = out.replace("</p:sld>", `${transitionXml(flown ? "morph" : data.transition)}${slideTiming(groups)}</p:sld>`);
    return out;
  }

  /** Names the new parts in the list of the file's contents. */
  finish(): Promise<void> {
    return nameCharts(this.zip, "ppt", this.charts);
  }
}

/* --------------------------------- Reading --------------------------------- */

const deep = (el: Element | Document | null | undefined, name: string) => (el ? Array.from(el.getElementsByTagNameNS("*", name)) : []);

export interface ReadSlideChart {
  el: SlideElement;
  /** What of it could not be kept, in words. */
  left: string[];
}
/** A chart of a PowerPoint file as an element here, or null for a kind that GleamSuite does not have. `scale` is slide pixels per EMU. */
export function readSlideChart(xml: Document, box: Pick<SlideElement, "x" | "y" | "w" | "h">, theme: ThemeColors, scale: number, timing: Element | undefined, shape: string): ReadSlideChart | null {
  const read = readOfficeChart(xml);
  const made = read && chartWithNumbers(read);
  if (!read || !made) return null;
  const space = xml.documentElement;
  const size = num(deep(kid(space, "txPr"), "defRPr")[0]?.getAttribute("sz")) * 127 * scale;
  const usual = 11 * Math.max(0.8, Math.min(1.7, Math.sqrt(box.w * box.h) / 300));
  const color = read.paint ? (fillIn(read.paint, theme) ?? fillIn(kid(read.paint, "ln"), theme) ?? colorIn(kid(kid(read.paint, "ln"), "solidFill"), theme)) : undefined;
  const fill = fillIn(kid(space, "spPr"), theme);

  // In steps when a part of it waits for a click; ours stands still when it has no animation at all.
  const own = deep(timing, "spTgt").filter((t) => t.getAttribute("spid") === shape);
  const clicked = (t: Element | null): boolean => {
    for (let node = t; node; node = node.parentElement) if (node.localName === "cTn" && node.getAttribute("nodeType")) return node.getAttribute("nodeType") === "clickEffect";
    return false;
  };
  const taps = new Set(own.filter(clicked).map((t) => deep(t, "chart")[0]?.getAttribute("seriesIdx") ?? ""));
  const play = own.length ? (taps.size && deep(own[0], "chart").length ? ("steps" as const) : undefined) : read.play === "none" ? ("none" as const) : undefined;
  return {
    left: made.left,
    el: {
      id: newId(), type: "chart", ...box, z: 0,
      ...(color && color !== "none" ? { color } : theme.get("accent1") ? { color: theme.get("accent1") } : {}),
      ...(fill && fill !== "none" ? { fill } : {}),
      ...(size && Math.abs(size - usual) > 1.5 ? { fontSize: Math.round(size) } : {}),
      ...(read.centered ? { align: "center" as const } : {}),
      chart: { ...made.chart, ...(play ? { play } : {}) },
    },
  };
}
