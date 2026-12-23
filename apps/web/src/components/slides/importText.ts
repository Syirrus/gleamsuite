import { MAX_LIST_LEVEL, safeLink, textOf, type TextPara, type TextRun } from "@gleamsuite/core";
import { DOC_FONTS } from "@/components/docs/fonts";

const EMU_PER_PT = 12700;

/** Elements are matched by local name, so namespace prefixes do not matter. */
export const kids = (el: Element | null | undefined, name: string) => (el ? Array.from(el.children).filter((c) => c.localName === name) : []);
export const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] ?? null;
export const num = (v: string | null | undefined) => (v == null || v === "" ? NaN : Number(v));

export interface TextSource {
  /** The colour of a fill, worked out from the theme. */
  color: (fill: Element | null) => string | undefined;
  /** The text colour of the style a shape was drawn with. It counts for more than the styles below. */
  drawn?: Element | null;
  /** Slide pixels per EMU. */
  scale: number;
  /** Web addresses the slide's links point to, by relationship id. */
  links: Map<string, string>;
  /** Where text settings the paragraph leaves out are looked up, nearest first: list styles of the shape's layout and master. */
  styles: (Element | null)[];
}

/** The CSS font of a PowerPoint typeface. Names such as +mn-lt mean the theme's font, which stays with the theme here too. */
function fontOf(typeface: string | null | undefined): string | undefined {
  const name = typeface?.trim();
  if (!name || name.startsWith("+") || /["\\;{}<>]/.test(name)) return undefined;
  const known = DOC_FONTS.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (known) return known.family;
  const kind = /mono|courier|consol|code/i.test(name) ? "monospace" : /serif|times|garamond|cambria|palatino|book|roman/i.test(name) && !/sans/i.test(name) ? "serif" : "sans-serif";
  return `"${name}", ${kind}`;
}

/** The marker settings of a paragraph: "none" switches off the bullet its layout would give it. */
function markerOf(props: Element | null): { list: "none" | "bullet" } | { list: "number"; type: string; start?: number } | null {
  if (kid(props, "buNone")) return { list: "none" };
  const auto = kid(props, "buAutoNum");
  if (auto) return { list: "number", type: auto.getAttribute("type") ?? "", start: num(auto.getAttribute("startAt")) || undefined };
  return kid(props, "buChar") || kid(props, "buBlip") ? { list: "bullet" } : null;
}

/**
 * Reads the paragraphs of a PowerPoint text body with their formatting. Every run comes back with its whole look, so
 * `withParas(el, paras, true)` turns them into a box.
 */
export function readParas(body: Element | null, { scale, links, styles, color: colorOf, drawn }: TextSource): TextPara[] {
  const own = kid(body, "lstStyle");
  const shrink = (num(kid(kid(body, "bodyPr"), "normAutofit")?.getAttribute("fontScale")) || 100000) / 100000;
  const px = (hundredths: number) => Math.max(8, Math.round((hundredths / 100) * EMU_PER_PT * scale * shrink));
  const levelFill = (style: Element | null, level: number) => kid(kid(kid(style, `lvl${level + 1}pPr`), "defRPr"), "solidFill");
  const fillOf = (rPr: Element | null, level: number) =>
    [kid(rPr, "solidFill"), levelFill(own, level), drawn?.children.length ? drawn : null, ...styles.map((s) => levelFill(s, level))].filter(Boolean).map((fill) => colorOf(fill!))[0];
  const out: TextPara[] = [];
  /** The numbered lists that are open, by level, to know when a number has to be said. */
  const counts: ({ key: string; n: number } | undefined)[] = [];
  let gap = false;

  for (const p of kids(body, "p")) {
    const props = kid(p, "pPr");
    const level = Math.min(MAX_LIST_LEVEL, num(props?.getAttribute("lvl")) || 0);
    const chain = [own, ...styles].map((s) => kid(s, `lvl${level + 1}pPr`)).filter((e): e is Element => !!e);
    const attr = (run: Element | null, name: string) => [run, ...chain.map((c) => kid(c, "defRPr"))].map((e) => e?.getAttribute(name)).find((v) => v != null && v !== "");
    const algn = [props, ...chain].map((e) => e?.getAttribute("algn")).find(Boolean);
    const align = algn === "ctr" ? "center" : algn === "r" ? "right" : "left";
    const marker = [props, ...chain].map(markerOf).find(Boolean) ?? null;

    const lines: TextRun[][] = [[]];
    for (const part of Array.from(p.children)) {
      if (part.localName === "br") lines.push([]);
      if (part.localName !== "r" && part.localName !== "fld") continue;
      const text = kid(part, "t")?.textContent ?? "";
      if (!text) continue;
      const rPr = kid(part, "rPr");
      const click = kid(rPr, "hlinkClick");
      const id = click ? Array.from(click.attributes).find((a) => a.localName === "id")?.value : undefined;
      const link = safeLink(id && links.get(id));
      const under = attr(rPr, "u");
      const strike = attr(rPr, "strike");
      const typeface = [kid(rPr, "latin"), ...chain.map((c) => kid(kid(c, "defRPr"), "latin"))].find(Boolean)?.getAttribute("typeface");
      const run: TextRun = {
        text: text.replace(/[\r\n\v]+/g, " "),
        bold: /^(1|true)$/.test(attr(rPr, "b") ?? ""),
        italic: /^(1|true)$/.test(attr(rPr, "i") ?? ""),
        // Links have a colour and a line of their own, in PowerPoint and here.
        underline: !link && !!under && under !== "none",
        strike: !!strike && strike !== "noStrike",
        fontSize: px(num(attr(rPr, "sz")) || 1800),
      };
      const color = link ? undefined : fillOf(rPr, level);
      const font = fontOf(typeface);
      if (color) run.color = color;
      if (font) run.font = font;
      if (link) run.link = link;
      lines[lines.length - 1]!.push(run);
    }

    const empty = lines.every((l) => l.every((r) => !r.text.trim()));
    const before = out[out.length - 1];
    if (!marker || marker.list === "none" || empty) {
      // Text without a bullet, one level below a list item, belongs to that item.
      const under = !empty && level > 0 && before?.list && (before.level ?? 0) === level - 1 ? before : null;
      if (!under) {
        gap = true;
        if (!empty) counts.length = Math.min(counts.length, level);
      }
      for (const runs of lines) out.push(under ? { runs, align, list: under.list, more: true, ...(under.level ? { level: under.level } : {}) } : { runs, align });
      continue;
    }
    const item: TextPara = { runs: lines[0]!, align, list: marker.list, ...(level ? { level } : {}) };
    counts.length = Math.min(counts.length, level + 1);
    if (marker.list === "number") {
      const key = `${marker.type} ${marker.start ?? 1}`;
      const was = counts[level];
      const n = was?.key === key ? was.n + 1 : (marker.start ?? 1);
      // Said only where counting on from the item above would give another number.
      if (was?.key === key ? gap : was || n !== 1) item.start = n;
      counts[level] = { key, n };
    } else counts[level] = undefined;
    gap = false;
    out.push(item);
    for (const runs of lines.slice(1)) out.push({ runs, align, list: marker.list, more: true, ...(level ? { level } : {}) });
  }
  while (out.length && !textOf([out[out.length - 1]!]).trim()) out.pop();
  return out;
}
