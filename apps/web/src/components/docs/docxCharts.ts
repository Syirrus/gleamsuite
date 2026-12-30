import { OFFICE_NS, docChartHeight, docChartHtml, docChartTitle, paperBox, readDocChart, type ChartHeight, type DocChart, type Paper, type PlacedChart } from "@gleamsuite/core";
import { chartDrawingXml, wordChart, type ChartAttrs, type WordChart } from "@gleamsuite/core/docs";
import { chartRel, chartWithNumbers, nameCharts, putChart } from "@/components/chart/officeParts";
import { readOfficeChart } from "@/components/chart/readOffice";
import { kid, num } from "@/components/slides/importText";
import { fillIn, themeColors, type ThemeColors } from "@/components/slides/pptxColors";

/* Charts between a document here and a Word file: real ones, whose numbers can be changed in Word. */

/** The width of the text on a page, in pixels. */
export const textWidth = (paper: Paper | undefined): number => {
  if (!paper) return 624;
  const box = paperBox(paper);
  return Math.round((box.width - 2 * box.margin) * 96);
};

/* ----------------------------------- writing ----------------------------------- */

const FONT = "Calibri";
interface Waiting {
  made: WordChart;
  align: ChartAttrs["align"];
}

/** Collects the charts while the text is written: each holds its place with a mark, which is replaced in the finished file. */
export class DocxCharts {
  private list: Waiting[] = [];
  private readonly mark = `gleam-chart-${crypto.randomUUID()}-`;

  /** The text that holds the place of a chart; null for a block without one. `room` is the width it may take. */
  hold(attrs: Record<string, unknown> | undefined, room: number): string | null {
    const chart = readDocChart(attrs?.chart);
    if (!chart) return null;
    const align = attrs?.align === "left" || attrs?.align === "right" || attrs?.align === "center" ? attrs.align : null;
    this.list.push({ made: wordChart(chart, { width: num(String(attrs?.width ?? "")) || null, height: (attrs?.height as string | null) ?? null }, room, FONT), align });
    return `${this.mark}${this.list.length}.`;
  }

  /** The file with the charts in it. */
  async finish(file: Blob): Promise<Blob> {
    if (!this.list.length) return file;
    const { default: Zip } = await import("jszip");
    const zip = await Zip.loadAsync(file);
    const [text, rels] = ["word/document.xml", "word/_rels/document.xml.rels"];
    // Numbers that no picture of the text has.
    const id = (n: number) => 100_000 + n;
    const runs = new RegExp(`<w:r>(?:(?!</w:r>)[\\s\\S])*?${this.mark}(\\d+)\\.[\\s\\S]*?</w:r>`, "g");
    zip.file(text, (await zip.file(text)!.async("string")).replace(runs, (_, n: string) => {
      const { made, align } = this.list[Number(n) - 1]!;
      return `<w:r>${chartDrawingXml(made, align, id(Number(n)), `rIdChart${n}`)}</w:r>`;
    }), { createFolders: false });
    zip.file(rels, (await zip.file(rels)!.async("string")).replace("</Relationships>", `${this.list.map((_, i) => chartRel(i + 1, `charts/chart${i + 1}.xml`)).join("")}</Relationships>`), { createFolders: false });
    await Promise.all(this.list.map(({ made }, i) => putChart(zip, () => new Zip(), "word", i + 1, made)));
    await nameCharts(zip, "word", this.list.length);
    return zip.generateAsync({ type: "blob", compression: "DEFLATE", mimeType: file.type });
  }
}

/* ----------------------------------- reading ----------------------------------- */

const deep = (el: Element | Document | null | undefined, name: string) => (el ? Array.from(el.getElementsByTagNameNS("*", name)) : []);
const above = (el: Element, name: string) => {
  let node: Element | null = el;
  while (node && node.localName !== name) node = node.parentElement;
  return node;
};
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const wordAttr = (el: Element | null | undefined, name: string) => el?.getAttributeNS(WORD, name) ?? el?.getAttribute(`w:${name}`) ?? null;

/** Where a chart stands and how large it is, from the frame it is in. `room` is the width of the text, in EMU. */
function placeOf(drawing: Element, room: number, titled: boolean): Omit<PlacedChart, "chart"> {
  const frame = drawing.children[0];
  const [w, h] = ["cx", "cy"].map((n) => num(kid(frame, "extent")?.getAttribute(n))) as [number, number];
  if (!(w > 0) || !(h > 0)) return {};
  const share = Math.round((w / room) * 100);
  const width = share >= 97 ? undefined : Math.max(20, share);
  // The usual height, unless another one comes closer to it.
  const [wide, tall] = [w / 9525, h / 9525 - (titled ? 28 : 0)];
  const off = (as: ChartHeight) => Math.abs(docChartHeight(wide, as) - tall);
  const height = (["normal", "low", "tall"] as const).reduce((a, b) => (off(b) < off(a) - 2 ? b : a));
  const side = frame?.localName === "anchor" && !kid(frame, "wrapNone") && !kid(frame, "wrapTopAndBottom") ? deep(kid(frame, "positionH"), "align")[0]?.textContent?.trim() : undefined;
  const middle = wordAttr(deep(kid(above(drawing, "p"), "pPr"), "jc")[0], "val") === "center";
  // Beside a chart that fills the page there is no room for words.
  const align = width === undefined || width > 80 ? undefined : side === "left" || side === "right" ? side : middle ? "center" : undefined;
  return { ...(width ? { width } : {}), height, ...(align ? { align } : {}) };
}

export interface ReadDocx {
  file: ArrayBuffer;
  /** Puts the charts into the HTML that was made of `file`. */
  charts: (html: string) => string;
  /** What could not be kept, in words. */
  left: string[];
}
/** Takes the charts out of a Word file before its text is read, which has no eye for them, and leaves a mark in the place of each. */
export async function takeCharts(file: ArrayBuffer): Promise<ReadDocx> {
  const none: ReadDocx = { file, charts: (html) => html, left: [] };
  const { default: Zip } = await import("jszip");
  const zip = await Zip.loadAsync(file);
  const read = async (path: string) => {
    const raw = await zip.file(path)?.async("string");
    const xml = raw === undefined ? null : new DOMParser().parseFromString(raw, "application/xml");
    return xml && !xml.getElementsByTagName("parsererror").length ? xml : null;
  };
  const xml = await read("word/document.xml");
  const drawings = deep(xml, "drawing").filter((d) => deep(d, "graphicData").some((g) => /\/chart(?:ex)?$/.test(g.getAttribute("uri") ?? "")));
  if (!xml || !drawings.length) return none;

  const targets = new Map(deep(await read("word/_rels/document.xml.rels"), "Relationship").map((r) => [r.getAttribute("Id") ?? "", r.getAttribute("Target") ?? ""]));
  const theme: ThemeColors = themeColors(deep(await read("word/theme/theme1.xml"), "clrScheme")[0], null);
  const section = deep(xml, "sectPr").at(-1);
  const twips = (name: string, attr: string, usual: number) => num(wordAttr(kid(section, name), attr)) || usual;
  const room = Math.max(1440, twips("pgSz", "w", 12240) - twips("pgMar", "left", 1440) - twips("pgMar", "right", 1440)) * 635;

  const mark = `gleamchart${crypto.randomUUID().replaceAll("-", "")}n`;
  const found: PlacedChart[] = [];
  const left = new Set<string>();
  for (const drawing of drawings) {
    // Newer charts come with a picture of them for older versions, which is kept in their stead.
    const choice = above(drawing, "AlternateContent");
    const target = targets.get(deep(drawing, "chart")[0]?.getAttributeNS(OFFICE_NS.rel, "id") ?? "");
    const source = target ? await read(target.startsWith("/") ? target.slice(1) : `word/${target}`) : null;
    const office = source && readOfficeChart(source);
    const made = office && chartWithNumbers(office);
    if (!made) {
      if (!choice || !deep(kid(choice, "Fallback"), "blip").length) left.add("charts of a kind that GleamSuite does not have");
      continue;
    }
    made.left.forEach((l) => left.add(l));
    const color = office.paint ? (fillIn(office.paint, theme) ?? fillIn(kid(office.paint, "ln"), theme)) : undefined;
    const usual = theme.get("accent1");
    const chart: DocChart = { ...made.chart, ...(color && color !== "none" ? { color } : usual ? { color: usual } : {}) };
    found.push({ chart, ...placeOf(drawing, room, !!docChartTitle(chart)) });
    const text = xml.createElementNS(WORD, "w:t");
    text.textContent = `${mark}${found.length}.`;
    (choice ?? drawing).replaceWith(text);
  }
  if (!found.length) return { ...none, left: [...left] };
  zip.file("word/document.xml", new XMLSerializer().serializeToString(xml));
  return {
    file: await zip.generateAsync({ type: "arraybuffer" }),
    left: [...left],
    charts: (html) => {
      const page = new DOMParser().parseFromString(html, "text/html");
      const words = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
      const marked: Text[] = [];
      while (words.nextNode()) if (words.currentNode.nodeValue!.includes(mark)) marked.push(words.currentNode as Text);
      for (const node of marked) {
        const block = node.parentElement!.closest("p, h1, h2, h3, h4, h5, h6, pre, li, td, th");
        const here: PlacedChart[] = [];
        node.nodeValue = node.nodeValue!.replace(new RegExp(`${mark}(\\d+)\\.`, "g"), (_, n: string) => (here.push(found[Number(n) - 1]!), ""));
        const charts = here.map(docChartHtml).join("");
        if (!block) node.parentElement!.insertAdjacentHTML("beforeend", charts);
        else if (/^(?:LI|TD|TH)$/.test(block.tagName)) block.insertAdjacentHTML("beforeend", charts);
        else {
          block.insertAdjacentHTML("beforebegin", charts);
          if (!block.textContent!.trim() && !block.querySelector("img")) block.remove();
        }
      }
      return page.body.innerHTML;
    },
  };
}
