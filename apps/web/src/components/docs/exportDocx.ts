import { asBitmap } from "@/lib/drawings";
import { DocxCharts, textWidth } from "./docxCharts";
import { fontName, fontPt } from "./fonts";
import { PAPER_SIZES, paperBox, type Paper } from "@gleamsuite/core";
import type { JSONContent } from "@tiptap/core";
import type { IParagraphOptions, IRunOptions, Paragraph, ParagraphChild, Table } from "docx";

type Docx = typeof import("docx");
type Block = Paragraph | Table;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface Ctx {
  /** The width there is for a chart, in pixels. */
  room: number;
  /** Left indent in twips for paragraphs without a list marker. */
  indent: number;
  quote: boolean;
  list?: { kind: "bullet" | "ordered" | "task"; level: number; instance: number; checked?: boolean };
}

const ORDERED_REF = "doc-ordered";
const MAX_IMAGE_WIDTH = 600;
const MAX_LEVEL = 8;

function toHex(color: unknown): string | undefined {
  if (typeof color !== "string") return undefined;
  const hex = color.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1]!;
    return (h.length === 3 ? h.replace(/./g, "$&$&") : h).toUpperCase();
  }
  const rgb = color.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  }
  return undefined;
}

function imageType(mime: string, src: string): "png" | "jpg" | "gif" | "bmp" | null {
  const hint = `${mime} ${src.split("?")[0] ?? ""}`.toLowerCase();
  if (/png/.test(hint)) return "png";
  if (/jpe?g/.test(hint)) return "jpg";
  if (/gif/.test(hint)) return "gif";
  if (/bmp/.test(hint)) return "bmp";
  return null;
}

class Converter {
  private instances = 0;
  /** The document's headings, for a table of contents. */
  headings: { level: number; text: string }[] = [];

  readonly charts = new DocxCharts();

  constructor(private readonly d: Docx) {}

  private runOptions(node: JSONContent): { options: Mutable<IRunOptions>; link: string | null } {
    const options: Mutable<IRunOptions> = { text: node.text ?? "" };
    let link: string | null = null;
    for (const mark of node.marks ?? []) {
      switch (mark.type) {
        case "bold":
          options.bold = true;
          break;
        case "italic":
          options.italics = true;
          break;
        case "underline":
          options.underline = {};
          break;
        case "strike":
        case "deletion":
          options.strike = true;
          break;
        case "code":
          options.font = "Courier New";
          break;
        case "superscript":
          options.superScript = true;
          break;
        case "subscript":
          options.subScript = true;
          break;
        case "textStyle": {
          const color = toHex(mark.attrs?.color);
          if (color) options.color = color;
          const family = fontName(mark.attrs?.fontFamily);
          if (family) options.font = family;
          const pt = fontPt(mark.attrs?.fontSize);
          if (pt) options.size = Math.round(pt * 2);
          break;
        }
        case "highlight":
          options.shading = { type: this.d.ShadingType.CLEAR, color: "auto", fill: toHex(mark.attrs?.color) ?? "FFF2A8" };
          break;
        case "link":
          if (typeof mark.attrs?.href === "string") link = mark.attrs.href;
          break;
      }
    }
    return { options, link };
  }

  private inline(nodes: JSONContent[] | undefined, extra: Partial<IRunOptions> = {}): ParagraphChild[] {
    const { TextRun, ExternalHyperlink } = this.d;
    const out: ParagraphChild[] = [];
    for (const node of nodes ?? []) {
      if (node.type === "hardBreak") {
        out.push(new TextRun({ break: 1 }));
      } else if (node.type === "text" && node.text) {
        const { options, link } = this.runOptions(node);
        if (link) {
          out.push(new ExternalHyperlink({ link, children: [new TextRun({ ...options, ...extra, style: "Hyperlink" })] }));
        } else {
          out.push(new TextRun({ ...options, ...extra }));
        }
      }
    }
    return out;
  }

  private paragraph(
    children: ParagraphChild[],
    node: JSONContent | null,
    ctx: Ctx,
    marker: boolean,
    extra: Partial<IParagraphOptions> = {},
  ): Paragraph {
    const { Paragraph, AlignmentType, BorderStyle, TextRun } = this.d;
    const options: Mutable<IParagraphOptions> = { children, spacing: { after: 120 } };

    const align = node?.attrs?.textAlign;
    if (align === "center") options.alignment = AlignmentType.CENTER;
    else if (align === "right") options.alignment = AlignmentType.END;
    else if (align === "justify") options.alignment = AlignmentType.BOTH;

    const list = ctx.list;
    if (list && marker && list.kind === "bullet") {
      options.bullet = { level: list.level };
    } else if (list && marker && list.kind === "ordered") {
      options.numbering = { reference: ORDERED_REF, level: list.level, instance: list.instance };
    } else if (list && marker && list.kind === "task") {
      options.children = [new TextRun({ text: list.checked ? "\u2611 " : "\u2610 " }), ...children];
      options.indent = { left: 720 * (list.level + 1), hanging: 360 };
    } else {
      // Half an inch (720 twips) per indent step, on top of any indent from a surrounding quote.
      const left = ctx.indent + 720 * (Number(node?.attrs?.indent) || 0);
      if (left > 0) options.indent = { left };
    }
    if (ctx.quote) {
      options.border = { left: { style: BorderStyle.SINGLE, size: 12, color: "BBBBBB", space: 8 } };
    }
    return new Paragraph({ ...options, ...extra });
  }

  private async image(node: JSONContent, ctx: Ctx): Promise<Block[]> {
    const src = node.attrs?.src;
    if (typeof src !== "string" || !src) return [];
    try {
      const res = await fetch(src);
      if (!res.ok) return [];
      const blob = await asBitmap(await res.blob());
      const type = imageType(blob.type, src);
      if (!type) return [];
      const bitmap = await createImageBitmap(blob);
      const share = typeof node.attrs?.width === "number" ? node.attrs.width / 100 : null;
      const scale = share ? (MAX_IMAGE_WIDTH * share) / bitmap.width : Math.min(1, MAX_IMAGE_WIDTH / bitmap.width);
      const width = Math.round(bitmap.width * scale);
      const height = Math.round(bitmap.height * scale);
      bitmap.close();
      const align = node.attrs?.align;
      const data = await blob.arrayBuffer();
      if (align === "left" || align === "right") {
        const { HorizontalPositionAlign, HorizontalPositionRelativeFrom, LineRuleType, TextWrappingSide, TextWrappingType, VerticalPositionRelativeFrom } = this.d;
        const gap = 16 * 9525;
        const run = new this.d.ImageRun({
          type,
          data,
          transformation: { width, height },
          floating: {
            horizontalPosition: {
              relative: HorizontalPositionRelativeFrom.COLUMN,
              align: align === "left" ? HorizontalPositionAlign.LEFT : HorizontalPositionAlign.RIGHT,
            },
            verticalPosition: { relative: VerticalPositionRelativeFrom.PARAGRAPH, offset: 0 },
            wrap: { type: TextWrappingType.SQUARE, side: TextWrappingSide.BOTH_SIDES },
            margins: { top: 0, bottom: gap / 2, left: align === "right" ? gap : 0, right: align === "left" ? gap : 0 },
          },
        });
        // The picture hangs from a paragraph of its own, too thin to see, and the text after it flows beside it.
        return [this.paragraph([run], null, ctx, false, { spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT } })];
      }
      const run = new this.d.ImageRun({ type, data, transformation: { width, height } });
      return [this.paragraph([run], align ? { ...node, attrs: { ...node.attrs, textAlign: align } } : node, ctx, false)];
    } catch {
      return [];
    }
  }

  private chart(node: JSONContent, ctx: Ctx): Block[] {
    const held = this.charts.hold(node.attrs, Math.max(120, ctx.room - ctx.indent / 15));
    if (!held) return [];
    const align = node.attrs?.align;
    // As with a picture, the one that text flows around hangs from a paragraph too thin to see.
    const extra = align === "left" || align === "right" ? { spacing: { before: 0, after: 0, line: 20, lineRule: this.d.LineRuleType.EXACT } } : {};
    return [this.paragraph([new this.d.TextRun(held)], align === "center" ? { ...node, attrs: { textAlign: "center" } } : null, ctx, false, extra)];
  }

  private async table(node: JSONContent, { room }: Ctx): Promise<Block[]> {
    const { Table, TableRow, TableCell, WidthType, ShadingType } = this.d;
    const rows = [];
    const columns = Math.max(1, ...(node.content ?? []).map((row) => (row.content ?? []).reduce((n, c) => n + Number(c.attrs?.colspan ?? 1), 0)));
    for (const row of node.content ?? []) {
      const cells = [];
      for (const cell of row.content ?? []) {
        const colspan = Number(cell.attrs?.colspan ?? 1);
        const inCell: Ctx = { room: (room * colspan) / columns - 14, indent: 0, quote: false };
        const children = await this.blocks(cell.content, inCell);
        const rowspan = Number(cell.attrs?.rowspan ?? 1);
        cells.push(
          new TableCell({
            children: children.length ? children : [this.paragraph([], null, inCell, false)],
            columnSpan: colspan > 1 ? colspan : undefined,
            rowSpan: rowspan > 1 ? rowspan : undefined,
            shading: toHex(cell.attrs?.backgroundColor)
              ? { type: ShadingType.CLEAR, color: "auto", fill: toHex(cell.attrs?.backgroundColor)! }
              : cell.type === "tableHeader"
                ? { type: ShadingType.CLEAR, color: "auto", fill: "EFEFEF" }
                : undefined,
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
          }),
        );
      }
      if (cells.length) rows.push(new TableRow({ children: cells }));
    }
    if (!rows.length) return [];
    // A trailing paragraph keeps adjacent tables from merging in Word.
    return [new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }), this.paragraph([], null, { room, indent: 0, quote: false }, false)];
  }

  private async listItems(node: JSONContent, ctx: Ctx, kind: "bullet" | "ordered" | "task"): Promise<Block[]> {
    const level = Math.min(ctx.list ? ctx.list.level + 1 : 0, MAX_LEVEL);
    const instance = kind === "ordered" ? ++this.instances : 0;
    const out: Block[] = [];
    for (const item of node.content ?? []) {
      const itemCtx: Ctx = {
        room: ctx.room,
        indent: 720 * (level + 1),
        quote: ctx.quote,
        list: { kind, level, instance, checked: item.attrs?.checked === true },
      };
      let first = true;
      for (const child of item.content ?? []) {
        if (child.type === "paragraph" || child.type === "heading") {
          out.push(...(await this.block(child, itemCtx, first)));
          first = false;
        } else {
          out.push(...(await this.block(child, itemCtx, false)));
        }
      }
    }
    return out;
  }

  private async block(node: JSONContent, ctx: Ctx, marker = false): Promise<Block[]> {
    const { HeadingLevel, BorderStyle, ShadingType, TextRun, ExternalHyperlink } = this.d;
    switch (node.type) {
      case "paragraph":
        return [this.paragraph(this.inline(node.content), node, ctx, marker)];
      case "heading": {
        const levels = [
          HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
          HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
        ];
        const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
        return [this.paragraph(this.inline(node.content), node, ctx, marker, { heading: levels[level - 1] })];
      }
      case "bulletList":
        return this.listItems(node, ctx, "bullet");
      case "orderedList":
        return this.listItems(node, ctx, "ordered");
      case "taskList":
        return this.listItems(node, ctx, "task");
      case "blockquote":
        return this.blocks(node.content, { ...ctx, indent: ctx.indent + 720, quote: true });
      case "codeBlock": {
        const text = (node.content ?? []).map((n) => n.text ?? "").join("");
        return text.split("\n").map((line) =>
          this.paragraph([new TextRun({ text: line, font: "Courier New", size: 20 })], null, ctx, false, {
            spacing: { after: 0 },
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F3F3F3" },
          }),
        );
      }
      case "pageBreak":
        return [this.paragraph([new this.d.PageBreak()], null, ctx, false, { spacing: { after: 0 } })];
      case "toc":
        return [
          this.paragraph([new TextRun({ text: "Contents", bold: true })], null, ctx, false),
          ...this.headings.map((h) => this.paragraph([new TextRun({ text: h.text })], null, ctx, false, { indent: { left: 360 * (h.level - 1) }, spacing: { after: 40 } })),
        ];
      case "horizontalRule":
        return [
          this.paragraph([], null, ctx, false, {
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } },
          }),
        ];
      case "table":
        return this.table(node, ctx);
      case "image":
        return this.image(node, ctx);
      case "chart":
        return this.chart(node, ctx);
      case "youtube": {
        const src = node.attrs?.src;
        if (typeof src !== "string" || !src) return [];
        const link = new ExternalHyperlink({ link: src, children: [new TextRun({ text: src, style: "Hyperlink" })] });
        return [this.paragraph([link], null, ctx, false)];
      }
      default:
        return node.content ? this.blocks(node.content, ctx) : [];
    }
  }

  async blocks(nodes: JSONContent[] | undefined, ctx: Ctx): Promise<Block[]> {
    const out: Block[] = [];
    for (const node of nodes ?? []) out.push(...(await this.block(node, ctx)));
    return out;
  }
}

/** Converts the editor's JSON document to a .docx file. */
export async function exportDocx(json: JSONContent, title: string, page?: { header: string; footer: string; numbers: boolean; paper?: Paper }): Promise<Blob> {
  const d = await import("docx");
  const converter = new Converter(d);
  const plain = (node: JSONContent): string => node.text ?? (node.content ?? []).map(plain).join("");
  converter.headings = (json.content ?? [])
    .filter((n) => n.type === "heading" && Number(n.attrs?.level) <= 3)
    .map((n) => ({ level: Number(n.attrs?.level), text: plain(n).trim() }))
    .filter((h) => h.text);
  const small = { size: 18, color: "555555" };
  const headers = page?.header
    ? { default: new d.Header({ children: [new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.TextRun({ text: page.header, ...small })] })] }) }
    : undefined;
  const footers =
    page && (page.footer || page.numbers)
      ? {
          default: new d.Footer({
            children: [
              new d.Paragraph({
                tabStops: [{ type: d.TabStopType.RIGHT, position: d.TabStopPosition.MAX }],
                children: [
                  new d.TextRun({ text: page.footer, ...small }),
                  ...(page.numbers ? [new d.TextRun({ children: ["\tPage ", d.PageNumber.CURRENT], ...small })] : []),
                ],
              }),
            ],
          }),
        }
      : undefined;
  const children = await converter.blocks(json.content, { room: textWidth(page?.paper), indent: 0, quote: false });
  // Word measures in twentieths of a point; it turns the sheet itself when told it is landscape.
  const sheet = page?.paper ? PAPER_SIZES.find((s) => s.id === page.paper!.size) : undefined;
  const edge = page?.paper ? paperBox(page.paper).margin * 1440 : 0;
  const properties = sheet
    ? {
        page: {
          size: { width: Math.round(sheet.w * 1440), height: Math.round(sheet.h * 1440), orientation: page!.paper!.landscape ? d.PageOrientation.LANDSCAPE : d.PageOrientation.PORTRAIT },
          margin: { top: edge, right: edge, bottom: edge, left: edge },
        },
      }
    : undefined;

  const doc = new d.Document({
    title,
    numbering: {
      config: [
        {
          reference: ORDERED_REF,
          levels: Array.from({ length: MAX_LEVEL + 1 }, (_v, level) => ({
            level,
            format: level % 3 === 0 ? d.LevelFormat.DECIMAL : level % 3 === 1 ? d.LevelFormat.LOWER_LETTER : d.LevelFormat.LOWER_ROMAN,
            text: `%${level + 1}.`,
            alignment: d.AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ ...(properties ? { properties } : {}), ...(headers ? { headers } : {}), ...(footers ? { footers } : {}), children: children.length ? children : [new d.Paragraph({})] }],
  });
  return converter.charts.finish(await d.Packer.toBlob(doc));
}
