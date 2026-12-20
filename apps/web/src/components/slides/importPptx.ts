import type { SlideElement } from "@gleamsuite/core";
import { newId } from "@gleamsuite/core";
import type { SlideData } from "./model";

const W = 960;
const H = 540;
const EMU_PER_PT = 12700;

export interface PptxImport {
  slides: Omit<SlideData, "id">[];
  /** Things that have no counterpart here and were left out, for the note shown after importing. */
  skipped: string[];
}

type Zip = { file(path: string): { async(type: "string"): Promise<string>; async(type: "blob"): Promise<Blob> } | null };

const parse = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
/** Elements are matched by local name, so namespace prefixes do not matter. */
const kids = (el: Element | null | undefined, name: string) => (el ? Array.from(el.children).filter((c) => c.localName === name) : []);
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] ?? null;
const deep = (el: Element | Document | null | undefined, name: string) => (el ? Array.from(el.getElementsByTagNameNS("*", name)) : []);
const num = (v: string | null | undefined) => (v == null || v === "" ? NaN : Number(v));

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

async function rels(zip: Zip, path: string): Promise<Map<string, { target: string; type: string }>> {
  const file = zip.file(`${dirOf(path)}_rels/${path.slice(path.lastIndexOf("/") + 1)}.rels`);
  const map = new Map<string, { target: string; type: string }>();
  if (!file) return map;
  for (const r of deep(parse(await file.async("string")), "Relationship")) {
    if (r.getAttribute("TargetMode") === "External") continue;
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

/** Position of a placeholder that the slide leaves to its layout or master. */
function inherited(ph: Element, parents: (Document | null)[]): Box | null {
  const type = ph.getAttribute("type") ?? "body";
  const idx = ph.getAttribute("idx");
  const same = (t: string) => t === type || (["title", "ctrTitle"].includes(t) && ["title", "ctrTitle"].includes(type)) || (["body", "subTitle"].includes(t) && ["body", "subTitle"].includes(type));
  for (const doc of parents) {
    if (!doc) continue;
    const shapes = deep(doc, "sp").filter((s) => phOf(s));
    const hit =
      shapes.find((s) => idx !== null && phOf(s)!.getAttribute("idx") === idx && same(phOf(s)!.getAttribute("type") ?? "body")) ??
      shapes.find((s) => same(phOf(s)!.getAttribute("type") ?? "body"));
    const box = hit && xfrmBox(kid(kid(hit, "spPr"), "xfrm"));
    if (box) return box;
  }
  return null;
}

const hex = (fill: Element | null) => {
  const v = kid(fill, "srgbClr")?.getAttribute("val");
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : undefined;
};

function readText(body: Element | null, scale: number) {
  const paras = kids(body, "p");
  const lines = paras.map((p) =>
    Array.from(p.children)
      .map((c) => (c.localName === "br" ? "\n" : c.localName === "r" || c.localName === "fld" ? (kid(c, "t")?.textContent ?? "") : ""))
      .join(""),
  );
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  const run = deep(body, "rPr")[0] ?? null;
  const size = num(run?.getAttribute("sz"));
  const algn = deep(body, "pPr").find((p) => p.getAttribute("algn"))?.getAttribute("algn");
  return {
    text: lines.join("\n"),
    fontSize: size ? Math.max(8, Math.round((size / 100) * EMU_PER_PT * scale)) : undefined,
    bold: run?.getAttribute("b") === "1" || undefined,
    italic: run?.getAttribute("i") === "1" || undefined,
    underline: (!!run?.getAttribute("u") && run.getAttribute("u") !== "none") || undefined,
    strike: (!!run?.getAttribute("strike") && run.getAttribute("strike") !== "noStrike") || undefined,
    color: hex(kid(run, "solidFill")),
    align: algn === "ctr" ? ("center" as const) : algn === "r" ? ("right" as const) : algn === "l" ? ("left" as const) : undefined,
  };
}

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Reads a PowerPoint file into slides: text boxes, titles and body text, rectangles and ellipses, pictures, plain
 * backgrounds and speaker notes. Charts, SmartArt, animations and theme styling are not carried over.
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
    const elements: SlideElement[] = [];
    let z = 0;
    const place = (b: Box) => ({
      x: Math.round(dx + b.x * scale),
      y: Math.round(dy + b.y * scale),
      w: Math.max(8, Math.round(b.w * scale)),
      h: Math.max(8, Math.round(b.h * scale)),
      ...(b.rotation ? { rotation: b.rotation } : {}),
    });

    const walk = async (tree: Element | null, frame: Frame) => {
      for (const node of Array.from(tree?.children ?? [])) {
        if (node.localName === "grpSp") {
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
        } else if (node.localName === "sp") {
          const ph = phOf(node);
          const phType = ph ? (ph.getAttribute("type") ?? "body") : null;
          if (phType && ["dt", "ftr", "sldNum", "hdr"].includes(phType)) continue;
          const spPr = kid(node, "spPr");
          const raw = xfrmBox(kid(spPr, "xfrm")) ?? (ph ? inherited(ph, [layout, master]) : null);
          const t = readText(kid(node, "txBody"), scale);
          const role = phType === "title" || phType === "ctrTitle" ? "title" : phType === "subTitle" ? "subtitle" : phType ? "body" : undefined;
          // Empty placeholders ("Click to add title") are not content.
          if (ph && !t.text.trim()) continue;
          const fallback: Box = role === "title" ? { x: cx * 0.06, y: cy * 0.08, w: cx * 0.88, h: cy * 0.18 } : { x: cx * 0.06, y: cy * 0.3, w: cx * 0.88, h: cy * 0.6 };
          const box = place(frame(raw ?? fallback));
          const fill = hex(kid(spPr, "solidFill"));
          const stroke = hex(kid(kid(spPr, "ln"), "solidFill"));
          const geom = kid(spPr, "prstGeom")?.getAttribute("prst");
          const isBox = kid(kid(node, "nvSpPr"), "cNvSpPr")?.getAttribute("txBox") === "1";
          const shape = !ph && !isBox && (fill || stroke || !t.text.trim());
          if (shape && geom && !["rect", "roundRect", "ellipse"].includes(geom) && !t.text.trim()) {
            skip("shapes other than rectangles and ellipses");
            continue;
          }
          elements.push(
            clean({
              id: newId(),
              type: shape ? (geom === "ellipse" ? ("ellipse" as const) : ("rect" as const)) : ("text" as const),
              ...box,
              z: ++z,
              text: t.text || undefined,
              role,
              fontSize: t.fontSize,
              bold: t.bold,
              italic: t.italic,
              align: t.align ?? (role === "title" && phType === "ctrTitle" ? ("center" as const) : undefined),
              color: t.color,
              fill: shape ? fill : undefined,
              stroke: shape ? stroke : undefined,
            }),
          );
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
          elements.push({ id: newId(), type: "image", ...place(frame(raw)), z: ++z, src });
        } else if (node.localName === "graphicFrame") {
          const tbl = deep(node, "tbl")[0];
          const raw = xfrmBox(kid(node, "xfrm"));
          if (tbl && raw) {
            // A table arrives as its text, one row per line.
            const text = kids(tbl, "tr")
              .map((tr) => kids(tr, "tc").map((tc) => readText(kid(tc, "txBody"), scale).text.replace(/\n/g, " ")).join("   |   "))
              .join("\n");
            elements.push({ id: newId(), type: "text", ...place(frame(raw)), z: ++z, text, fontSize: 16 });
            skip("table layouts (their text was kept)");
          } else skip("charts and diagrams");
        } else if (node.localName === "cxnSp") skip("connector lines");
      }
    };
    await walk(deep(doc, "spTree")[0] ?? null, (b) => b);

    const notesPath = [...slideRels.values()].find((r) => r.type === "notesSlide")?.target;
    const notesDoc = notesPath ? await read(notesPath) : null;
    const notes = notesDoc
      ? deep(notesDoc, "sp")
          .filter((s) => phOf(s)?.getAttribute("type") === "body")
          .map((s) => readText(kid(s, "txBody"), scale).text)
          .join("\n")
          .trim()
      : "";
    const background = hex(kid(kid(deep(doc, "bg")[0], "bgPr"), "solidFill")) ?? "";
    slides.push({ layout: "blank", background, notes, elements });
  }
  if (!slides.length) throw new Error("No slides were found in this file");
  return { slides, skipped: [...skipped.keys()] };
}
