/**
 * Drawings the assistant makes: SVG written by a model, turned into a picture that is safe to store and show.
 *
 * Nothing the model wrote is passed through. The text is read into a small tree that knows only shapes, and a new
 * file is written from that tree, so scripts, links, outside pictures and fonts have no way in. Reading is forgiving
 * (missing end tags, style blocks, code fences), because small models make such slips. It needs no browser.
 */

export interface Drawing {
  /** A complete, clean SVG file. */
  svg: string;
  width: number;
  height: number;
}

/** Longest drawing accepted from a model, in characters. */
export const DRAWING_MAX = 60_000;
/** The longer side a drawing is given, so it has a natural size wherever it is placed. */
const LONG_SIDE = 1024;
const MAX_NODES = 4000;
const MAX_DEPTH = 40;
const MAX_USES = 200;

const SHAPES = ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "use"];
const CONTAINERS = ["svg", "g", "defs", "symbol", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "stop", "tspan", "title", "desc"];
const ELEMENTS = new Map([...SHAPES, ...CONTAINERS].map((n) => [n.toLowerCase(), n]));
/** Their children are shown only through something else. */
const HIDDEN = new Set(["defs", "symbol", "clipPath", "mask", "pattern", "marker"]);

type Check = (value: string) => string | null;

const NUMBERS = /^[-+\d.eE\s,%]*$/;
const numbers: Check = (v) => {
  const plain = v.replace(/(?:px|deg)\b/g, "").trim();
  return plain && NUMBERS.test(plain) ? plain : null;
};
const geometry: Check = (v) => {
  const plain = v.replace(/(?:px|deg)\b/g, "").trim();
  return plain && /^[\w\s.,()+-]*$/.test(plain) ? plain : null;
};
const word: Check = (v) => (/^[\w\s.,%+-]{1,100}$/.test(v.trim()) ? v.trim() : null);
const REF = /^url\(\s*['"]?#([\w.:-]+)['"]?\s*\)$/;
const ref: Check = (v) => {
  const m = REF.exec(v.trim());
  return m ? `url(#${m[1]})` : null;
};
const paint: Check = (v) => {
  const plain = v.trim();
  if (/^(?:[a-z]{3,30}|#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/a-z-]{1,60}\))$/i.test(plain)) return plain;
  return ref(plain);
};
const font: Check = (v) => {
  const plain = v.replace(/["']/g, "").trim();
  return /^[\w\s,-]{1,200}$/.test(plain) ? plain : null;
};
const name: Check = (v) => (/^[\w.:-]{1,100}$/.test(v.trim()) ? v.trim() : null);

const each = (check: Check, names: string) => names.split(" ").map((n) => [n.toLowerCase(), { name: n, check }] as const);

const ATTRIBUTES = new Map([
  ...each(numbers, "x y x1 y1 x2 y2 cx cy r rx ry fx fy dx dy width height offset pathLength refX refY markerWidth markerHeight stroke-width stroke-dasharray stroke-dashoffset stroke-miterlimit textLength"),
  ...each(geometry, "d points transform gradientTransform patternTransform viewBox orient rotate"),
  ...each(
    word,
    "opacity fill-opacity stroke-opacity stop-opacity fill-rule clip-rule stroke-linecap stroke-linejoin vector-effect paint-order display visibility gradientUnits spreadMethod clipPathUnits maskUnits maskContentUnits patternUnits patternContentUnits markerUnits font-size font-weight font-style letter-spacing word-spacing text-anchor dominant-baseline text-decoration preserveAspectRatio lengthAdjust",
  ),
  ...each(paint, "fill stroke stop-color color"),
  ...each(ref, "clip-path mask marker-start marker-mid marker-end"),
  ...each(font, "font-family"),
  ...each(name, "id"),
]);

interface Node {
  name: string;
  attrs: Map<string, string>;
  children: (Node | string)[];
}

function fail(message: string): never {
  throw new Error(message);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const decode = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,6}));/gi, (all, dec, hex, named) => {
    if (named) return ENTITIES[String(named).toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : "";
  });
// Control characters are not allowed in XML at all, so they would break the whole file.
const encode = (s: string) =>
  // eslint-disable-next-line no-control-regex
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "fill: red; stroke: blue" as pairs. */
function declarations(css: string): [string, string][] {
  return css.split(";").flatMap((d) => {
    const at = d.indexOf(":");
    return at > 0 ? [[d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).replace(/!important/i, "").trim()] as [string, string]] : [];
  });
}

interface Rule {
  tag?: string;
  cls?: string;
  id?: string;
  set: [string, string][];
}

/** The simple rules of a style block: by tag, class or id. Anything cleverer is left out. */
function readRules(css: string): Rule[] {
  const out: Rule[] = [];
  for (const block of css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").slice(0, 300)) {
    const at = block.lastIndexOf("{");
    if (at < 0) continue;
    const set = declarations(block.slice(at + 1));
    for (const selector of block.slice(0, at).split(",")) {
      const m = /^([a-z]+)?(?:\.([\w-]+))?(?:#([\w-]+))?$/i.exec(selector.trim());
      if (m && m[0]) out.push({ tag: m[1]?.toLowerCase(), cls: m[2], id: m[3], set });
    }
  }
  return out;
}

function readAttributes(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const key = m[1]!.toLowerCase();
    if (!out.has(key)) out.set(key, decode(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return out;
}

/** The end of the tag that starts at `from`, minding ">" inside quotes. */
function tagEnd(s: string, from: number): number {
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i]!;
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

function parse(source: string): { root: Node; rules: Rule[] } {
  const rules: Rule[] = [];
  const root: Node = { name: "", attrs: new Map(), children: [] };
  /** Open elements; a null is one that is left out, with everything in it. */
  const open: { raw: string; node: Node | null }[] = [{ raw: "", node: root }];
  let nodes = 0;
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf("<", i);
    const text = source.slice(i, lt < 0 ? source.length : lt);
    const top = open[open.length - 1]!.node;
    if (top && (top.name === "text" || top.name === "tspan" || top.name === "title" || top.name === "desc") && text) top.children.push(decode(text));
    if (lt < 0) break;
    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      i = end < 0 ? source.length : end + 3;
      continue;
    }
    if (source[lt + 1] === "!" || source[lt + 1] === "?") {
      const end = source.indexOf(">", lt);
      i = end < 0 ? source.length : end + 1;
      continue;
    }
    const end = tagEnd(source, lt + 1);
    if (end < 0) break;
    const inside = source.slice(lt + 1, end);
    i = end + 1;
    const tag = /^\/?\s*([a-z][\w:-]*)/i.exec(inside);
    if (!tag) continue;
    const raw = tag[1]!.toLowerCase().replace(/^svg:/, "");
    if (inside.startsWith("/")) {
      const at = open.findLastIndex((o) => o.raw === raw);
      if (at > 0) open.length = at;
      continue;
    }
    const closed = inside.endsWith("/");
    if (raw === "style" || raw === "script") {
      if (closed) continue;
      const stop = source.toLowerCase().indexOf(`</${raw}`, i);
      if (raw === "style") rules.push(...readRules(source.slice(i, stop < 0 ? source.length : stop).replace(/<!\[CDATA\[|\]\]>/g, "")));
      const after = stop < 0 ? -1 : source.indexOf(">", stop);
      i = after < 0 ? source.length : after + 1;
      continue;
    }
    // A link around shapes is dropped, the shapes stay.
    const known = raw === "a" ? "g" : ELEMENTS.get(raw);
    let node: Node | null = null;
    if (top && known) {
      if (++nodes > MAX_NODES) fail(`The drawing has more than ${MAX_NODES} parts. Draw it more simply.`);
      if (open.length > MAX_DEPTH) fail("The drawing nests groups too deeply. Draw it more simply.");
      node = { name: known, attrs: raw === "a" ? new Map() : readAttributes(inside.slice(tag[0].length)), children: [] };
      top.children.push(node);
    }
    if (!closed) open.push({ raw, node });
  }
  return { root, rules };
}

const kids = (n: Node) => n.children.filter((c): c is Node => typeof c !== "string");

function walk(n: Node, fn: (n: Node) => void): void {
  fn(n);
  for (const c of kids(n)) walk(c, fn);
}

/** An element's checked attributes: its own, then style rules, then its style attribute. */
function checked(n: Node, rules: Rule[]): Map<string, string> {
  const out = new Map<string, string>();
  const put = (key: string, value: string) => {
    const known = ATTRIBUTES.get(key);
    const ok = known?.check(value);
    if (known && ok) out.set(known.name, ok);
  };
  for (const [key, value] of n.attrs) put(key, value);
  const classes = (n.attrs.get("class") ?? "").split(/\s+/);
  const id = n.attrs.get("id");
  for (const r of rules) {
    if ((r.tag && r.tag !== n.name.toLowerCase()) || (r.cls && !classes.includes(r.cls)) || (r.id && r.id !== id)) continue;
    for (const [key, value] of r.set) if (key !== "id") put(key, value);
  }
  for (const [key, value] of declarations(n.attrs.get("style") ?? "")) if (key !== "id") put(key, value);
  const href = n.attrs.get("href") ?? n.attrs.get("xlink:href");
  if (href && /^#[\w.:-]{1,100}$/.test(href.trim()) && (n.name === "use" || n.name.endsWith("Gradient"))) out.set("href", href.trim());
  return out;
}

const LENGTH = /^\s*(\d*\.?\d+)\s*(?:px)?\s*$/;

/** Turns SVG a model wrote into a clean drawing. Throws, with words the model can act on, when it cannot be used. */
export function cleanDrawing(source: unknown): Drawing {
  if (typeof source !== "string" || !source.trim()) fail("svg is empty. Send the whole drawing as SVG text.");
  let text = source as string;
  if (text.length > DRAWING_MAX) fail(`The drawing is ${text.length} characters long; the most is ${DRAWING_MAX}. Draw it more simply.`);
  // Quotes escaped once too often.
  if (/=\\["']/.test(text)) text = text.replace(/\\(["'])/g, "$1").replace(/\\n/g, "\n");
  if (!/<svg[\s>]/i.test(text) && /&lt;svg/i.test(text)) text = decode(text);
  const start = text.search(/<svg[\s>]/i);
  if (start < 0) fail('svg must be a whole SVG drawing that starts with <svg viewBox="0 0 400 300">.');
  const end = text.toLowerCase().lastIndexOf("</svg>");
  const { root, rules } = parse(text.slice(start, end > start ? end + 6 : undefined));
  const svg = kids(root)[0] ?? fail("The drawing could not be read. Send it again as one <svg> element.");

  const box = (svg.attrs.get("viewbox") ?? "").trim().split(/[\s,]+/).map(Number);
  let view = box.length === 4 && box.every(Number.isFinite) ? box : null;
  if (!view) {
    const w = LENGTH.exec(svg.attrs.get("width") ?? "");
    const h = LENGTH.exec(svg.attrs.get("height") ?? "");
    if (!w || !h) fail('The drawing needs a viewBox, for example <svg viewBox="0 0 400 300">.');
    view = [0, 0, Number(w![1]), Number(h![1])];
  }
  const [, , w, h] = view as [number, number, number, number];
  if (!(w > 0 && h > 0) || w > 1e5 || h > 1e5 || w / h > 20 || h / w > 20) fail("The viewBox needs a sensible width and height, for example 0 0 400 300.");

  const byId = new Map<string, Node>();
  walk(svg, (n) => {
    const id = n.attrs.get("id")?.trim();
    if (id && !byId.has(id)) byId.set(id, n);
  });
  const reuses = new Set<Node>();
  for (const n of byId.values()) walk(n, (c) => void (c.name === "use" && reuses.add(n)));

  let uses = 0;
  let shapes = 0;
  const write = (n: Node, hidden: boolean): string => {
    const attrs = checked(n, rules);
    if (n.name === "use") {
      // A copy of something that itself holds copies can multiply without end.
      const target = byId.get(attrs.get("href")?.slice(1) ?? "");
      if (!target || target.name === "svg" || reuses.has(target) || ++uses > MAX_USES) return "";
    } else if (n.name === "svg" && n !== svg) return kids(n).map((c) => write(c, hidden)).join("");
    if (SHAPES.includes(n.name) && !hidden) shapes++;
    let out = "";
    for (const [key, value] of attrs) {
      const used = REF.exec(value)?.[1];
      if (used !== undefined) {
        const target = byId.get(used);
        if (!target) fail(`The drawing uses url(#${used}), but nothing in it has that id. Add it to <defs> or use a plain colour.`);
        if (hidden && !target.name.endsWith("Gradient")) continue;
      }
      out += ` ${key}="${encode(value)}"`;
    }
    const inside = n.children.map((c) => (typeof c === "string" ? encode(c) : write(c, hidden || HIDDEN.has(n.name)))).join("");
    return inside ? `<${n.name}${out}>${inside}</${n.name}>` : `<${n.name}${out}/>`;
  };

  const look = checked(svg, rules);
  for (const key of ["id", "x", "y", "width", "height", "viewBox", "transform", "preserveAspectRatio", "display", "visibility"]) look.delete(key);
  const inside = kids(svg).map((c) => write(c, false)).join("");
  if (!shapes) fail("The drawing has no shapes in it. Draw it with path, circle, ellipse, rect and polygon.");

  const scale = LONG_SIDE / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const own = [...look].filter(([, v]) => !REF.test(v)).map(([k, v]) => ` ${k}="${encode(v)}"`).join("");
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view!.join(" ")}" width="${width}" height="${height}"${own}>${inside}</svg>`, width, height };
}

/** A drawing as an address an <img> can show before it is stored anywhere. */
export const drawingUrl = (d: Pick<Drawing, "svg">) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(d.svg)}`;

/** The largest box of the drawing's shape inside another, in its middle. */
export function fitDrawing(d: Pick<Drawing, "width" | "height">, box: { x: number; y: number; w: number; h: number }) {
  const scale = Math.min(box.w / d.width, box.h / d.height);
  const w = Math.max(1, Math.round(d.width * scale));
  const h = Math.max(1, Math.round(d.height * scale));
  return { x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2), w, h };
}
