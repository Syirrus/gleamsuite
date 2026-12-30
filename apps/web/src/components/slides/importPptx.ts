import { MAX_TABLE_COLS, MAX_TABLE_ROWS, SLIDE_THEMES, TABLE_FONT_SIZE, canJoin, lineEnds, newId, newTable, putCells, textOf, withParas, type SlideElement, type SlideTable, type TableCell, type VAlign } from "@gleamsuite/core";
import { kid, kids, num, readParas, type TextSource } from "./importText";
import { colorIn, fillIn, themeColors, type ThemeColors } from "./pptxColors";
import { readSlideChart } from "./pptxCharts";
import { isLineNode, penOf, readLine, shapeFor, sideAt } from "./pptxLines";
import { textBoxHeight, textBoxWidth, readableOn, settleTable, type SlideData, type SlideTransition } from "@gleamsuite/core/slides";

const W = 960;
const H = 540;

export interface PptxImport {
  slides: Omit<SlideData, "id">[];
  /** Things that have no counterpart here and were left out, for the note shown after importing. */
  skipped: string[];
}

type Zip = { file(path: string): { async(type: "string"): Promise<string>; async(type: "blob"): Promise<Blob> } | null };

const parse = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
const deep = (el: Element | Document | null | undefined, name: string) => (el ? Array.from(el.getElementsByTagNameNS("*", name)) : []);

const dirOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
function resolve(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = dirOf(base).split("/").filter(Boolean);
  for (const p of target.split("/")) {
    if (p === "..") parts.pop();
    else if (p !== ".") parts.push(p);
  }
  return parts.join("/");
}

interface Rels extends Map<string, { target: string; type: string }> {
  /** Addresses outside the file, which links point to. */
  links: Map<string, string>;
}

async function rels(zip: Zip, path: string): Promise<Rels> {
  const file = zip.file(`${dirOf(path)}_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`);
  const map: Rels = Object.assign(new Map<string, { target: string; type: string }>(), { links: new Map<string, string>() });
  if (!file) return map;
  for (const r of deep(parse(await file.async("string")), "Relationship")) {
    if (r.getAttribute("TargetMode") === "External") {
      map.links.set(r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? "");
      continue;
    }
    map.set(r.getAttribute("Id") ?? "", { target: resolve(path, r.getAttribute("Target") ?? ""), type: (r.getAttribute("Type") ?? "").split("/").pop() ?? "" });
  }
  return map;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
}

/** Maps a point inside a group to the slide, following the group's own offset and scale. */
type Frame = (b: Box) => Box;

function xfrmBox(xfrm: Element | null): Box | null {
  const off = kid(xfrm, "off");
  const ext = kid(xfrm, "ext");
  if (!off || !ext) return null;
  const rot = num(xfrm!.getAttribute("rot"));
  return { x: num(off.getAttribute("x")), y: num(off.getAttribute("y")), w: num(ext.getAttribute("cx")), h: num(ext.getAttribute("cy")), ...(rot ? { rotation: Math.round(rot / 60000) } : {}) };
}

const phOf = (sp: Element) => deep(kid(sp, "nvSpPr") ?? kid(sp, "nvPicPr"), "ph")[0] ?? null;

/** The placeholders of the layout and the master that one on a slide takes its settings from, nearest first. */
function ancestors(ph: Element, parents: (Document | null)[]): Element[] {
  const type = ph.getAttribute("type") ?? "body";
  const idx = ph.getAttribute("idx");
  const same = (t: string) => t === type || (["title", "ctrTitle"].includes(t) && ["title", "ctrTitle"].includes(type)) || (["body", "subTitle"].includes(t) && ["body", "subTitle"].includes(type));
  return parents.flatMap((doc) => {
    const shapes = deep(doc, "sp").filter((s) => phOf(s));
    const hit =
      shapes.find((s) => idx !== null && phOf(s)!.getAttribute("idx") === idx && same(phOf(s)!.getAttribute("type") ?? "body")) ??
      shapes.find((s) => same(phOf(s)!.getAttribute("type") ?? "body"));
    return hit ? [hit] : [];
  });
}

const ANCHORS: Record<string, VAlign> = { t: "top", ctr: "middle", b: "bottom" };

/** Table styles that draw nothing by themselves: without lines, and with a plain grid. */
const NO_STYLE = { bare: "{2D5ABB26-0587-4C30-8999-92F81FD0307C}", grid: "{5940675A-B579-460E-94D1-54222C63F5DA}" };

/** A PowerPoint table. How a table style colours it is not known here; a heading and shaded rows get the look of this deck. */
function readTable(tbl: Element, scale: number, source: TextSource, theme: ThemeColors): { table: SlideTable; stroke?: string; cut: boolean } {
  const props = kid(tbl, "tblPr");
  const on = (name: string) => /^(1|true)$/.test(props?.getAttribute(name) ?? "");
  const style = kid(props, "tableStyleId")?.textContent?.trim().toUpperCase();
  const widths = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => Math.max(8, num(c.getAttribute("w")) * scale || 8));
  const allRows = kids(tbl, "tr");
  const cols = Math.min(MAX_TABLE_COLS, Math.max(1, widths.length));
  const rows = allRows.slice(0, MAX_TABLE_ROWS);
  const fillOf = (tc: Element | undefined) => fillIn(kid(tc, "tcPr"), theme);
  const styled = !!style && style !== NO_STYLE.bare && style !== NO_STYLE.grid;
  // Without a table style a first row only counts as a heading when it looks like one.
  const header = on("firstRow") && (styled || kids(rows[0], "tc").every((tc) => (fillOf(tc) ?? "none") !== "none" || /^(1|true)$/.test(tc.getAttribute("hMerge") ?? "")));
  const banded = on("bandRow") && styled;
  const blank = newTable(Math.max(1, rows.length), cols, 100, { ...(header ? { header } : {}), ...(banded ? { banded } : {}) });
  const table: SlideTable = {
    ...blank,
    cols: blank.cols.map((c, i) => ({ ...c, w: widths[i] ?? 100 })),
    rows: blank.rows.map((r, i) => ({ ...r, h: Math.max(8, num(rows[i]?.getAttribute("h")) * scale || 8) })),
  };
  const cells: { r: number; c: number; cell: TableCell }[] = [];
  const lines: (string | undefined)[] = [];
  rows.forEach((tr, r) => kids(tr, "tc").slice(0, cols).forEach((tc, c) => {
    if (/^(1|true)$/.test(tc.getAttribute("hMerge") ?? "") || /^(1|true)$/.test(tc.getAttribute("vMerge") ?? "")) return;
    const tcPr = kid(tc, "tcPr");
    for (const side of ["lnL", "lnR", "lnT", "lnB"]) {
      const ln = kid(tcPr, side);
      if (ln) lines.push(fillIn(ln, theme));
    }
    const heading = header && r === 0;
    const says = deep(tc, "rPr").some((p) => p.hasAttribute("b"));
    // The first row of a table style is bold without its words saying so.
    const paras = readParas(kid(tc, "txBody"), source).map((p) => (heading && !says ? { ...p, runs: p.runs.map((run) => ({ ...run, bold: true })) } : p));
    const { bold, fontSize, align, ...cell } = withParas<TableCell>({}, paras, true);
    const anchor = ANCHORS[tcPr?.getAttribute("anchor") ?? "t"] ?? "top";
    const written = !!cell.text;
    cells.push({
      r, c,
      cell: {
        ...cell,
        bold: written && !!bold !== heading ? !!bold : undefined,
        fontSize: fontSize === TABLE_FONT_SIZE ? undefined : fontSize,
        align: align === "left" ? undefined : align,
        valign: written && anchor !== "middle" ? anchor : undefined,
        fill: fillOf(tc),
        across: num(tc.getAttribute("gridSpan")) || undefined,
        down: num(tc.getAttribute("rowSpan")) || undefined,
      },
    });
  }));
  const line = lines.find((l) => l && l !== "none") ?? (lines.some((l) => l === "none") || style === NO_STYLE.bare ? "none" : undefined);
  return { table: putCells(table, cells), stroke: line, cut: allRows.length > rows.length || widths.length > cols };
}

/** How a slide comes in, as the one of the two ways here that is closest. */
function transitionOf(doc: Document): SlideTransition | undefined {
  // A newer one stands beside an older one that says the same as well as it can.
  const how = deep(doc, "transition").at(-1);
  const effect = Array.from(how?.children ?? []).find((c) => c.localName !== "sndAc" && c.localName !== "extLst")?.localName;
  return !effect || effect === "cut" ? undefined : /^(?:cover|push|pull|wipe|pan|ferris|conveyor|reveal|flythrough)$/.test(effect) ? "slide" : "fade";
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Reads a PowerPoint file into slides: text boxes, titles and body text with their lists, links and formatting,
 * tables, charts with their numbers, shapes, lines and what they are attached to, pictures, plain backgrounds, speaker
 * notes and how a slide comes in. Colours of the theme come over as plain colours. SmartArt and the animations of
 * anything but charts are not carried over.
 */
export async function importPptx(data: ArrayBuffer, upload: (image: File) => Promise<string>): Promise<PptxImport> {
  const JSZip = (await import("jszip")).default;
  const zip = (await JSZip.loadAsync(data)) as unknown as Zip;
  const read = async (path: string) => {
    const f = zip.file(path);
    return f ? parse(await f.async("string")) : null;
  };
  const pres = await read("ppt/presentation.xml");
  if (!pres) throw new Error("This is not a PowerPoint file");
  const size = deep(pres, "sldSz")[0];
  const cx = num(size?.getAttribute("cx")) || 12192000;
  const cy = num(size?.getAttribute("cy")) || 6858000;
  // The slide is fitted into the 16:9 canvas and centred, so other shapes (4:3) keep their proportions.
  const scale = Math.min(W / cx, H / cy);
  const dx = (W - cx * scale) / 2;
  const dy = (H - cy * scale) / 2;
  const presRels = await rels(zip, "ppt/presentation.xml");
  const defaults = deep(pres, "defaultTextStyle")[0] ?? null;
  /** For text of which only the words are kept. */
  const plain: TextSource = { scale, links: new Map<string, string>(), styles: [], color: () => undefined };
  const paths = deep(pres, "sldId")
    .map((s) => presRels.get(s.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? s.getAttribute("r:id") ?? "")?.target)
    .filter((p): p is string => !!p);

  const skipped = new Map<string, number>();
  const skip = (what: string) => skipped.set(what, (skipped.get(what) ?? 0) + 1);
  const uploaded = new Map<string, Promise<string | null>>();
  const picture = (path: string) => {
    if (!uploaded.has(path)) {
      uploaded.set(
        path,
        (async () => {
          const f = zip.file(path);
          const ext = (path.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
          const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" }[ext];
          if (!f || !type) return null;
          try {
            return await upload(new File([await f.async("blob")], `imported.${ext}`, { type }));
          } catch {
            return null;
          }
        })(),
      );
    }
    return uploaded.get(path)!;
  };

  const slides: Omit<SlideData, "id">[] = [];
  for (const path of paths.slice(0, 300)) {
    const doc = await read(path);
    if (!doc) continue;
    const slideRels = await rels(zip, path);
    const layoutPath = [...slideRels.values()].find((r) => r.type === "slideLayout")?.target;
    const layout = layoutPath ? await read(layoutPath) : null;
    const masterPath = layoutPath ? [...(await rels(zip, layoutPath)).values()].find((r) => r.type === "slideMaster")?.target : undefined;
    const master = masterPath ? await read(masterPath) : null;
    const themePath = masterPath ? [...(await rels(zip, masterPath)).values()].find((r) => r.type === "theme")?.target : undefined;
    const override = [doc, layout].map((d) => deep(d, "overrideClrMapping")[0]).find(Boolean);
    const theme = themeColors(deep(themePath ? await read(themePath) : null, "clrScheme")[0], override ?? deep(master, "clrMap")[0]);

    // The background of the slide itself, or else the one its layout or master gives it.
    const bgOf = (d: Document | null) => {
      const bg = deep(d, "bg")[0];
      return bg && (fillIn(kid(bg, "bgPr"), theme) ?? colorIn(kid(bg, "bgRef"), theme));
    };
    const ownBackground = bgOf(doc);
    const given = [ownBackground, bgOf(layout), bgOf(master)].find((c) => c && c !== "none") ?? "#ffffff";
    const background = given === "#ffffff" && !ownBackground ? "" : given;
    /** Text in the theme's plain text colour stays with the theme here, unless what is behind it is dark. */
    const colorOn = (behind: string) => (fill: Element | null) => {
      const scheme = kid(fill, "schemeClr");
      const plainText = scheme && !scheme.children.length && /^(tx1|dk1)$/.test(scheme.getAttribute("val") ?? "");
      return plainText && readableOn(behind) !== "#ffffff" ? undefined : colorIn(fill, theme);
    };
    const color = colorOn(given);
    const elements: SlideElement[] = [];
    const timing = deep(doc, "timing")[0];
    /** The elements by their number in the file, and the lines that name them. */
    const byNumber = new Map<string, SlideElement>();
    const joined: { line: SlideElement; end: "from" | "to"; number: string }[] = [];
    let z = 0;
    const add = (node: Element, el: SlideElement) => {
      elements.push(el);
      const number = kid(Array.from(node.children).find((c) => c.localName.startsWith("nv")), "cNvPr")?.getAttribute("id");
      if (number) byNumber.set(number, el);
    };
    const place = (b: Box) => ({
      x: Math.round(dx + b.x * scale),
      y: Math.round(dy + b.y * scale),
      w: Math.max(8, Math.round(b.w * scale)),
      h: Math.max(8, Math.round(b.h * scale)),
      ...(b.rotation ? { rotation: b.rotation } : {}),
    });

    const walk = async (tree: Element | null, frame: Frame) => {
      for (const node of Array.from(tree?.children ?? [])) {
        if (node.localName === "AlternateContent") {
          // Newer kinds of content; what stands in for them in older versions says nothing.
          const newer = kid(node, "Choice");
          if (deep(newer, "graphicFrame").length) skip("charts of a kind that GleamSuite does not have");
          else await walk(newer, frame);
        } else if (node.localName === "grpSp") {
          const x = kid(kid(node, "grpSpPr"), "xfrm");
          const outer = xfrmBox(x);
          const chOff = kid(x, "chOff");
          const chExt = kid(x, "chExt");
          const inner: Frame =
            outer && chOff && chExt
              ? (b) => {
                  const sx = outer.w / (num(chExt.getAttribute("cx")) || outer.w || 1);
                  const sy = outer.h / (num(chExt.getAttribute("cy")) || outer.h || 1);
                  return frame({ ...b, x: outer.x + (b.x - num(chOff.getAttribute("x"))) * sx, y: outer.y + (b.y - num(chOff.getAttribute("y"))) * sy, w: b.w * sx, h: b.h * sy });
                }
              : frame;
          await walk(node, inner);
        } else if (isLineNode(node)) {
          const raw = xfrmBox(kid(kid(node, "spPr"), "xfrm"));
          const ln = kid(kid(node, "spPr"), "ln");
          const ref = kid(kid(node, "style"), "lnRef");
          const stroke = fillIn(ln, theme) ?? (num(ref?.getAttribute("idx")) > 0 ? colorIn(ref, theme) : undefined) ?? "none";
          if (!raw || stroke === "none") continue;
          const b = frame(raw);
          const at = readLine(node, { x: dx + b.x * scale, y: dy + b.y * scale, w: b.w * scale, h: b.h * scale });
          const line: SlideElement = { id: newId(), type: "line", z: ++z, stroke, ...penOf(ln, scale, 6350 * Math.max(1, num(ref?.getAttribute("idx")) || 1)), ...at };
          add(node, line);
          const ends = kid(kid(node, "nvCxnSpPr"), "cNvCxnSpPr");
          for (const [tag, end] of [["stCxn", "from"], ["endCxn", "to"]] as const) {
            const number = kid(ends, tag)?.getAttribute("id");
            if (number) joined.push({ line, end, number });
          }
        } else if (node.localName === "sp") {
          const ph = phOf(node);
          const phType = ph ? (ph.getAttribute("type") ?? "body") : null;
          if (phType && ["dt", "ftr", "sldNum", "hdr"].includes(phType)) continue;
          const spPr = kid(node, "spPr");
          const above = ph ? ancestors(ph, [layout, master]) : [];
          const raw = [node, ...above].map((s) => xfrmBox(kid(kid(s, "spPr"), "xfrm"))).find(Boolean) ?? null;
          const txStyles = deep(master, "txStyles")[0];
          // What the shape does not say itself comes from the style it was drawn with.
          const style = kid(node, "style");
          const styled = (ref: Element | null) => (num(ref?.getAttribute("idx")) > 0 ? colorIn(ref, theme) : undefined);
          const isBox = kid(kid(node, "nvSpPr"), "cNvSpPr")?.getAttribute("txBox") === "1";
          const fill = fillIn(spPr, theme) ?? styled(kid(style, "fillRef"));
          const filled = fill && fill !== "none" ? fill : null;
          const textColor = colorOn(filled ?? given);
          const paras = readParas(kid(node, "txBody"), {
            scale,
            links: slideRels.links,
            // A filled shape picks a readable text colour by itself; only another one has to be said.
            color: (f) => (filled && !ph && !isBox && textColor(f) === readableOn(filled) ? undefined : textColor(f)),
            drawn: kid(style, "fontRef"),
            styles: ph
              ? [
                  ...above.map((s) => kid(kid(s, "txBody"), "lstStyle")),
                  kid(txStyles, phType === "title" || phType === "ctrTitle" ? "titleStyle" : "bodyStyle"),
                ]
              : [defaults],
          });
          const words = textOf(paras).trim();
          const role = phType === "title" || phType === "ctrTitle" ? "title" : phType === "subTitle" ? "subtitle" : phType ? "body" : undefined;
          // Empty placeholders ("Click to add title") are not content.
          if (ph && !words) continue;
          const fallback: Box = role === "title" ? { x: cx * 0.06, y: cy * 0.08, w: cx * 0.88, h: cy * 0.18 } : { x: cx * 0.06, y: cy * 0.3, w: cx * 0.88, h: cy * 0.6 };
          const box = place(frame(raw ?? fallback));
          const ln = kid(spPr, "ln");
          const edge = fillIn(ln, theme) ?? styled(kid(style, "lnRef"));
          const stroke = edge === "none" ? undefined : edge;
          const seen = filled || stroke;
          const geom = kid(spPr, "prstGeom")?.getAttribute("prst");
          const shape = !ph && !isBox && (seen || !words);
          const known = shapeFor(geom);
          // Nothing to see: neither words nor a fill or border.
          if (shape && !words && !seen) continue;
          if (shape && !known && !words) {
            skip("shapes that have no counterpart here");
            continue;
          }
          const el: SlideElement = {
            id: newId(),
            ...(shape ? (known ?? { type: "rect" }) : { type: "text" }),
            ...box,
            z: ++z,
            role,
            fill: shape ? (fill ?? "none") : fill === "none" ? undefined : fill,
            stroke,
            ...(stroke ? penOf(ln, scale, 6350 * Math.max(1, num(kid(style, "lnRef")?.getAttribute("idx")) || 1)) : {}),
          };
          const full = words ? withParas(el, paras, true) : el;
          const anchor = [node, ...above].map((s) => kid(kid(s, "txBody"), "bodyPr")?.getAttribute("anchor")).find(Boolean);
          const valign = ANCHORS[anchor ?? "t"] ?? "top";
          if (words && valign !== (shape ? "middle" : "top")) full.valign = valign;
          // Text that does not wrap runs out of its box, to the side it is aligned to.
          if (!shape && !box.rotation && [node, ...above].map((s) => kid(kid(s, "txBody"), "bodyPr")?.getAttribute("wrap")).find(Boolean) === "none") {
            const more = textBoxWidth(full, SLIDE_THEMES[0]!.master) - full.w;
            if (more > 0) {
              const side = full.align ?? "left";
              full.x = Math.round(Math.max(0, full.x - (side === "center" ? more / 2 : side === "right" ? more : 0)));
              full.w = Math.min(full.w + more, W - full.x);
            }
          }
          // PowerPoint lets text run out of its box; here the box grows to hold it.
          if (!shape && !box.rotation) full.h = Math.max(box.h, Math.min(textBoxHeight(full, SLIDE_THEMES[0]!.master), H - box.y));
          add(node, clean(full));
        } else if (node.localName === "pic") {
          const blip = deep(node, "blip")[0];
          const rid = blip?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed") ?? blip?.getAttribute("r:embed") ?? "";
          const target = slideRels.get(rid)?.target;
          const raw = xfrmBox(kid(kid(node, "spPr"), "xfrm"));
          const src = target && raw ? await picture(target) : null;
          if (!src || !raw) {
            skip("pictures in a format that cannot be shown");
            continue;
          }
          add(node, { id: newId(), type: "image", ...place(frame(raw)), z: ++z, src });
        } else if (node.localName === "graphicFrame") {
          const tbl = deep(node, "tbl")[0];
          const raw = xfrmBox(kid(node, "xfrm"));
          if (tbl && raw) {
            const placed = frame(raw);
            const { table, stroke, cut } = readTable(tbl, scale * (placed.w / raw.w || 1), { scale, links: slideRels.links, color, styles: [defaults] }, theme);
            const { rotation: _, ...at } = place(placed);
            add(node, clean(settleTable({ id: newId(), type: "table", ...at, z: ++z, stroke, table }, SLIDE_THEMES[0]!.master)));
            if (cut) skip(`table rows after the first ${MAX_TABLE_ROWS} and columns after the first ${MAX_TABLE_COLS}`);
          } else {
            const shown = deep(node, "chart")[0];
            const part = shown ? slideRels.get(shown.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id") ?? shown.getAttribute("r:id") ?? "")?.target : undefined;
            const chartDoc = part && raw ? await read(part) : null;
            if (!chartDoc) {
              skip(shown ? "charts that could not be read" : "diagrams");
              continue;
            }
            const { rotation: _, ...at } = place(frame(raw!));
            const number = kid(kid(node, "nvGraphicFramePr"), "cNvPr")?.getAttribute("id") ?? "";
            const made = readSlideChart(chartDoc, at, theme, scale, timing, number);
            if (!made) {
              skip("charts of a kind that GleamSuite does not have");
              continue;
            }
            made.left.forEach(skip);
            add(node, { ...made.el, z: ++z });
          }
        }
      }
    };
    await walk(deep(doc, "spTree")[0] ?? null, (b) => b);
    for (const { line, end, number } of joined) {
      const on = byNumber.get(number);
      const { x1, y1, x2, y2 } = lineEnds(line);
      const side = on && canJoin(on) ? sideAt(on, ...(end === "from" ? ([x1, y1] as const) : ([x2, y2] as const))) : null;
      if (side) line.line = { ...line.line, [end]: { id: on!.id, side } };
    }

    const notesPath = [...slideRels.values()].find((r) => r.type === "notesSlide")?.target;
    const notesDoc = notesPath ? await read(notesPath) : null;
    const notes = notesDoc
      ? deep(notesDoc, "sp")
          .filter((s) => phOf(s)?.getAttribute("type") === "body")
          .map((s) => textOf(readParas(kid(s, "txBody"), plain)))
          .join("\n")
          .trim()
      : "";
    const moved = new Set(deep(timing, "spTgt").map((t) => t.getAttribute("spid") ?? ""));
    if ([...moved].some((number) => byNumber.get(number)?.type !== "chart")) skip("animations of anything but charts");
    const transition = transitionOf(doc);
    slides.push({ layout: "blank", background, notes, elements, ...(transition ? { transition } : {}) });
  }
  if (!slides.length) throw new Error("No slides were found in this file");
  return { slides, skipped: [...skipped.keys()] };
}
