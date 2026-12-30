import { asBitmap } from "@/lib/drawings";
import type PptxGenJS from "pptxgenjs";
import { LINE_WIDTH, SHAPES, SLIDE_H, SLIDE_W, isEmptyChart, listMarks, parasOf, safeLink, shapeOf, type MasterSlide, type SlideElement } from "@gleamsuite/core";
import { ChartWriter, type PptxCharts } from "./pptxCharts";
import { connectorXml, dashType } from "./pptxLines";
import {
  LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y, flyingCharts, hasText, isChart, linkColor, listStep, lookOf, resolveFill, resolveStroke, resolveText, slideChartFrame, toHex6, tableLayout, verticalAlign, type SlideData,
} from "@gleamsuite/core/slides";

const inch = (px: number) => px / 96;
const pt = (px: number) => px * 0.75;
const hex = (color: string | undefined, fallback = "#000000") => toHex6(color, fallback).slice(1).toUpperCase();

/** First concrete family of a CSS font stack, mapped to a face PowerPoint has. */
function fontFace(stack: string): string {
  for (const raw of stack.split(",")) {
    const name = raw.trim().replace(/^['"]|['"]$/g, "");
    if (!name) continue;
    if (/^(system-ui|sans-serif|ui-sans-serif|-apple-system)$/i.test(name)) return "Arial";
    if (/^(serif|ui-serif)$/i.test(name)) return "Times New Roman";
    if (/^(monospace|ui-monospace)$/i.test(name)) return "Courier New";
    if (name === "Helvetica Neue") return "Helvetica";
    return name;
  }
  return "Arial";
}

const BULLET_CODES = ["2022", "25E6", "25AA"];
const NUMBER_STYLES = ["arabicPeriod", "alphaLcPeriod", "romanLcPeriod"] as const;

/**
 * The text of a box as PowerPoint runs. Every run carries its whole look: what a run leaves out would be taken from
 * the box, so a word that is not bold in a bold box has to say so by the box not being bold at all.
 */
function textRuns(el: SlideElement, master: MasterSlide): PptxGenJS.TextProps[] {
  const box = resolveText(el, master);
  const paras = parasOf(el);
  const marks = listMarks(paras);
  const accent = linkColor(el, master);
  return paras.flatMap((p, i) => {
    const level = p.level ?? 0;
    const mark = marks[i];
    const indent = pt(listStep(box));
    const bullet: PptxGenJS.TextPropsOptions["bullet"] = !p.list
      ? undefined
      : p.list === "bullet"
        ? { characterCode: BULLET_CODES[level % 3]!, indent }
        : { type: "number", style: NUMBER_STYLES[level % 3]!, numberStartAt: mark?.first ?? 1, indent };
    const runs = p.runs.length ? p.runs : [{ text: "" }];
    return runs.map((r, k): PptxGenJS.TextProps => {
      const look = lookOf(r, box, accent);
      const link = safeLink(r.link);
      return {
        text: r.text,
        options: {
          fontSize: pt(look.fontSize),
          fontFace: fontFace(look.fontFamily),
          color: hex(look.color),
          bold: look.bold,
          italic: look.italic,
          underline: look.underline ? { style: "sng" } : undefined,
          strike: look.strike ? "sngStrike" : undefined,
          align: p.align ?? box.align,
          lineSpacingMultiple: LINE_HEIGHT / 1.2,
          bullet,
          indentLevel: p.list && level ? level : undefined,
          hyperlink: link ? { url: link } : undefined,
          // A further line of a list item is the same paragraph in PowerPoint, after a soft line break.
          softBreakBefore: k === 0 && i > 0 && !!p.more ? true : undefined,
          breakLine: k === runs.length - 1 && i + 1 < paras.length && !paras[i + 1]!.more,
        },
      };
    });
  });
}

/**
 * Puts right what the library writes for a paragraph in several styles: it repeats the paragraph's own settings before
 * every run, which PowerPoint reports as a damaged file, and leaves line breaks without a size.
 */
const tidyParagraphs = (xml: string): string =>
  xml.replace(/<a:p>([\s\S]*?)<\/a:p>/g, (_, inner: string) => {
    let seen = false;
    const once = inner.replace(/<a:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:pPr>)/g, (props) => {
      if (seen) return "";
      seen = true;
      return props;
    });
    return `<a:p>${once.replace(/<a:br\/>(?=<a:r><a:rPr[^>]*? sz="(\d+)")/g, '<a:br><a:rPr lang="en-US" sz="$1" dirty="0"/></a:br>')}</a:p>`;
  });

/** The cells of a table as the library takes them: row by row, without those that a merged cell covers. */
function tableRows(el: SlideElement, master: MasterSlide): PptxGenJS.TableRow[] {
  const { cells, line } = tableLayout(el, master);
  const border: PptxGenJS.BorderProps = line ? { type: "solid", pt: 0.75, color: hex(line) } : { type: "none" };
  return el.table!.rows.map((_, r) => cells.filter((c) => c.r === r).map((cell): PptxGenJS.TableCell => {
    const text = resolveText(cell.el, cell.master);
    return {
      text: textRuns(cell.el, cell.master) as PptxGenJS.TableCell[],
      options: {
        colspan: cell.across > 1 ? cell.across : undefined,
        rowspan: cell.down > 1 ? cell.down : undefined,
        fill: cell.background ? { color: hex(cell.background) } : undefined,
        border: [border, border, border, border],
        margin: [inch(TEXT_PAD_Y), inch(TEXT_PAD_X), inch(TEXT_PAD_Y), inch(TEXT_PAD_X)],
        valign: verticalAlign(cell.el),
        align: text.align,
        fontSize: pt(text.fontSize),
        fontFace: fontFace(text.fontFamily),
        color: hex(text.color),
      },
    };
  }));
}

/** Says which tables have a heading and shaded rows, which the library cannot. */
function tidyTables(xml: string, tables: SlideElement[]): string {
  let n = 0;
  return xml.replace(/<a:tblPr\/>/g, () => {
    const table = tables[n++]?.table;
    return `<a:tblPr${table?.header ? ' firstRow="1"' : ""}${table?.banded ? ' bandRow="1"' : ""}/>`;
  });
}

/** Gives everything on the slide a number of its own, which the library does not. Videos and sounds keep theirs, which PowerPoint relies on. */
function tidyNumbers(xml: string): string {
  const media = /<p:cNvPr id="(\d+)"[^>]*><a:hlinkClick r:id="" action="ppaction:\/\/media"/g;
  const taken = new Set(Array.from(xml.matchAll(media), (m) => m[1]!));
  let next = 9000;
  return xml.replace(/<p:cNvPr id="(\d+)"([^>]*>)(<a:hlinkClick r:id="" action="ppaction:\/\/media")?/g, (all, id: string, rest: string, isMedia?: string) => {
    if (isMedia) return all;
    const own = taken.has(id) ? String(++next) : id;
    taken.add(own);
    return `<p:cNvPr id="${own}"${rest}`;
  });
}

/** Puts connectors in the place of the lines, for which the library has only plain shapes. `placed` are the elements in the order they were added. */
function tidyLines(xml: string, placed: SlideElement[], elements: SlideElement[], master: MasterSlide): string {
  if (!placed.some((el) => el.type === "line")) return xml;
  // The first number is that of the slide's own group.
  const numbers = Array.from(xml.matchAll(/<p:cNvPr id="(\d+)"/g), (m) => m[1]!).slice(1);
  const ids = new Map(placed.map((el, i) => [el.id, numbers[i]!]));
  return xml.replace(/<p:sp><p:nvSpPr><p:cNvPr id="(\d+)" name="line (\d+)"[\s\S]*?<\/p:sp>/g, (_, id: string, at: string) => {
    const el = placed[Number(at)]!;
    return connectorXml(el, id, elements, ids, hex(resolveStroke(el, master)!));
  });
}

async function fetchDataUrl(src: string): Promise<{ data: string; mime: string } | null> {
  try {
    const res = await fetch(new URL(src, window.location.href).href, { credentials: "same-origin" });
    if (!res.ok) return null;
    const blob = await asBitmap(await res.blob());
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return { data, mime: blob.type };
  } catch {
    return null;
  }
}

function extension(src: string, mime: string, fallback: string): string {
  const fromMime = /^(?:video|audio)\/([a-z0-9]+)/i.exec(mime)?.[1];
  if (fromMime) return fromMime === "mpeg" ? "mp3" : fromMime === "quicktime" ? "mov" : fromMime;
  return /\.([a-z0-9]{2,4})(?:[?#]|$)/i.exec(src)?.[1]?.toLowerCase() ?? fallback;
}

export interface PptxResult {
  blob: Blob;
  /** Images and media that could not be fetched (media is replaced by a link). */
  skipped: number;
}

export async function buildPptx(slides: SlideData[], master: MasterSlide, title: string, charts: PptxCharts = "real"): Promise<PptxResult> {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = title;
  let skipped = 0;

  const box = (el: SlideElement) => ({ x: inch(el.x), y: inch(el.y), w: inch(el.w), h: inch(el.h) });

  const added: SlideElement[][] = [];
  const flying = flyingCharts(slides);
  for (const [i, data] of slides.entries()) {
    const slide = pptx.addSlide();
    const placed: SlideElement[] = [];
    added.push(placed);
    if (data.skip) slide.hidden = true;
    slide.background = { color: hex(data.background || master.background, "#ffffff") };

    for (const el of data.elements) {
      const rotate = el.rotation ? ((el.rotation % 360) + 360) % 360 : undefined;

      if (el.type === "line") {
        slide.addShape(pptx.ShapeType.line, { ...box(el), objectName: `line ${placed.length}`, line: { color: "000000" } });
        placed.push(el);
        continue;
      }

      if (isChart(el)) {
        if (isEmptyChart(el.chart.data, el.chart.kind)) continue;
        // Its place is kept, and the chart is put there once the library has written the slide.
        slide.addShape(pptx.ShapeType.rect, { ...box(el), objectName: `chart ${placed.length}` });
        placed.push(el);
        const name = flying[i]!.names.get(el.id);
        const own = charts === "drawn" || (charts === "fly" && name) ? slideChartFrame(el, data.background, master).title : null;
        if (own) {
          const at = { ...own, x: el.x + own.x, y: el.y + own.y };
          slide.addText(textRuns(at, master), { ...box(at), margin: pt(TEXT_PAD_X), valign: "top", fit: "none", isTextBox: true, ...(charts === "fly" ? { objectName: `!!${name!} title` } : {}) });
          placed.push(at);
        }
        continue;
      }

      if (hasText(el)) {
        const text = resolveText(el, master);
        const fill = resolveFill(el, master);
        const stroke = resolveStroke(el, master);
        const kind = shapeOf(el);
        placed.push(el);
        slide.addText(el.text ? textRuns(el, master) : "", {
          ...box(el),
          shape: el.type === "ellipse" ? pptx.ShapeType.ellipse : kind ? (SHAPES[kind].ppt as PptxGenJS.SHAPE_NAME) : pptx.ShapeType.rect,
          fill: fill ? { color: hex(fill) } : undefined,
          line: stroke ? { color: hex(stroke), width: pt(el.strokeWidth ?? LINE_WIDTH), dashType: dashType(el.dash) } : undefined,
          fontSize: pt(text.fontSize),
          fontFace: fontFace(text.fontFamily),
          color: hex(text.color),
          align: text.align,
          valign: verticalAlign(el),
          margin: pt(TEXT_PAD_X),
          fit: "none",
          rotate,
        });
        continue;
      }

      if (el.table) {
        const { xs, ys } = tableLayout(el, master);
        const sizes = (edges: number[]) => edges.slice(1).map((edge, i) => inch(edge - edges[i]!));
        slide.addTable(tableRows(el, master), { ...box(el), colW: sizes(xs), rowH: sizes(ys), autoPage: false });
        placed.push(el);
        continue;
      }

      if (!el.src) continue;
      const fetched = await fetchDataUrl(el.src);
      const absolute = new URL(el.src, window.location.href).href;

      if (el.type === "image") {
        if (fetched) {
          slide.addImage({ ...box(el), data: fetched.data, rotate, altText: el.alt });
          placed.push(el);
        } else skipped++;
        continue;
      }

      placed.push(el);
      if (fetched) {
        slide.addMedia({
          ...box(el),
          type: el.type === "video" ? "video" : "audio",
          data: fetched.data,
          extn: extension(el.src, fetched.mime, el.type === "video" ? "mp4" : "mp3"),
        });
      } else {
        skipped++;
        slide.addText([{ text: `${el.type === "video" ? "Video" : "Audio"}: ${absolute}`, options: { hyperlink: { url: absolute } } }], {
          ...box(el), fontSize: 10, color: hex(master.bodyColor), fontFace: "Arial", valign: "middle", align: "center",
        });
      }
    }

    const small = { fontSize: 9, color: hex(master.bodyColor), fontFace: fontFace(master.bodyFont), margin: 0, transparency: 25 };
    if (master.footer) {
      slide.addText(master.footer, { x: inch(40), y: inch(SLIDE_H - 34), w: inch(SLIDE_W - 160), h: inch(20), align: "left", valign: "bottom", ...small });
    }
    if (master.showSlideNumber) {
      slide.slideNumber = { x: inch(SLIDE_W - 120), y: inch(SLIDE_H - 34), w: inch(80), h: inch(20), align: "right", valign: "bottom", ...small };
    }
    if (data.notes.trim()) slide.addNotes(data.notes);
  }

  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync((await pptx.write({ outputType: "arraybuffer" })) as ArrayBuffer);
  const writer = new ChartWriter(zip, () => new JSZip(), master, fontFace(master.bodyFont));
  for (const [i, data] of slides.entries()) {
    const path = `ppt/slides/slide${i + 1}.xml`;
    const xml = await zip.file(path)!.async("string");
    const tidy = tidyLines(tidyNumbers(tidyTables(tidyParagraphs(xml), data.elements.filter((el) => el.table))), added[i]!, data.elements, master);
    zip.file(path, await writer.slide(i + 1, tidy, data, added[i]!, charts, flying[i]!));
  }
  await writer.finish();
  // Some services refuse a file whose folders are listed as well.
  for (const [path, entry] of Object.entries(zip.files)) if (entry.dir) delete zip.files[path];
  const blob = await zip.generateAsync({
    type: "blob", compression: "DEFLATE", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  });
  return { blob, skipped };
}
