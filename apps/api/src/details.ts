import exifr from "exifr";
import { unzipSync, strFromU8 } from "fflate";
import * as Y from "yjs";
import { SHEETS_CELLS, SLIDES_LIST, extractText, isEditorKind, type FileKind } from "@gleamsuite/core";
import type { FileRow } from "./access";
import { db } from "./db";
import { currentState } from "./rooms";
import { storage } from "./storage";

/**
 * File details for the Drive assistant: what Drive knows about any file (type, size, dates, owner, comments,
 * versions) and, when `inside` is true, what the file itself records: a photo's camera, date taken and size; a PDF's
 * or Office file's title, author and dates. A photo's location is only given when `location` is true.
 */
export async function fileDetails(row: FileRow, opts: { inside: boolean; location: boolean }): Promise<string> {
  const lines: string[] = [];
  const add = (label: string, value: unknown) => {
    const text = clean(value);
    if (text) lines.push(`${label}: ${text}`);
  };
  add("Type", row.kind === "blob" ? `upload${row.mime ? ` (${row.mime})` : ""}` : KIND[row.kind] ?? row.kind);
  if (row.kind !== "folder") add("Size", bytes(Number(row.size)));
  add("Created", when(row.created_at));
  add("Last changed", when(row.updated_at));
  const [owner] = await db.query<{ name: string }>("select name from users where id = $1", [row.owner_id]);
  add("Owner", owner?.name);
  if (row.kind === "folder") {
    const [count] = await db.query<{ files: number; folders: number }>(
      "select count(*) filter (where kind <> 'folder')::int as files, count(*) filter (where kind = 'folder')::int as folders from files where parent_id = $1 and trashed_at is null",
      [row.id],
    );
    add("Inside", `${count?.files ?? 0} files, ${count?.folders ?? 0} folders`);
    return lines.join("\n");
  }
  const [c] = await db.query<{ open: number; resolved: number }>(
    "select count(*) filter (where parent_id is null and not resolved)::int as open, count(*) filter (where parent_id is null and resolved)::int as resolved from comments where file_id = $1",
    [row.id],
  );
  if (c && c.open + c.resolved) add("Comments", `${c.open} open, ${c.resolved} resolved`);
  const [v] = await db.query<{ n: number; last: Date | null }>("select count(*)::int as n, max(created_at) as last from file_versions where file_id = $1", [row.id]);
  if (v?.n) add("Saved versions", `${v.n}, the latest ${when(v.last)}`);

  if (!opts.inside) {
    lines.push("(What the file itself records is not read: reading inside files is switched off for AI services outside this network.)");
    return lines.join("\n");
  }
  try {
    if (isEditorKind(row.kind as FileKind)) lines.push(...(await editorDetails(row)));
    else if (row.blob_key) lines.push(...(await uploadDetails(row, opts.location)));
  } catch {
    lines.push("(What the file itself records could not be read.)");
  }
  return lines.join("\n");
}

const KIND: Record<string, string> = { folder: "folder", doc: "GleamSuite document", sheet: "GleamSuite spreadsheet", slides: "GleamSuite presentation" };

async function editorDetails(row: FileRow): Promise<string[]> {
  const state = await currentState(row.id);
  if (!state) return [];
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(state));
  const out: string[] = [];
  if (row.kind === "doc") {
    const words = extractText("doc", doc).split(/\s+/).filter(Boolean).length;
    out.push(`Words: ${words.toLocaleString("en")}`);
  } else if (row.kind === "sheet") {
    out.push(`Filled cells: ${doc.getMap(SHEETS_CELLS).size.toLocaleString("en")}`);
  } else {
    out.push(`Slides: ${doc.getArray(SLIDES_LIST).length}`);
  }
  doc.destroy();
  return out;
}

const PHOTO = /\.(jpe?g|tiff?|heic|heif|avif|png|webp)$/i;
const OFFICE = /\.(docx|xlsx|pptx|docm|xlsm|pptm|odt|ods|odp)$/i;
const MAX_READ = 60 * 1024 ** 2;

async function uploadDetails(row: FileRow, location: boolean): Promise<string[]> {
  const name = row.name;
  const size = Number(row.size);
  if (PHOTO.test(name) || /^image\//.test(row.mime ?? "")) {
    // Photo details sit at the start of the file; a large picture need not be read whole.
    const head = await readHead(row.blob_key!, 4 * 1024 ** 2);
    return photoDetails(head, location);
  }
  if (/\.pdf$/i.test(name) || row.mime === "application/pdf") {
    if (size > MAX_READ) return ["(The PDF is too large to read its details.)"];
    return pdfDetails(await readHead(row.blob_key!, MAX_READ));
  }
  if (OFFICE.test(name)) {
    if (size > MAX_READ) return ["(The file is too large to read its details.)"];
    return officeDetails(await readHead(row.blob_key!, MAX_READ));
  }
  if (/\.(md|markdown|txt|csv|tsv|html?|json|xml|ya?ml|log)$/i.test(name) && size <= 2 * 1024 ** 2) {
    const text = (await readHead(row.blob_key!, 2 * 1024 ** 2)).toString("utf8");
    return [`Lines: ${text.split("\n").length.toLocaleString("en")}`, `Words: ${text.split(/\s+/).filter(Boolean).length.toLocaleString("en")}`];
  }
  return ["(No further details are read from this type of file.)"];
}

/* ------------------------------ Photos ------------------------------ */

async function photoDetails(buf: Buffer, location: boolean): Promise<string[]> {
  const out: string[] = [];
  const dims = imageSize(buf);
  const meta = (await exifr.parse(buf, { tiff: true, exif: true, gps: true, iptc: true, xmp: false, icc: false, translateValues: true, reviveValues: true }).catch(() => null)) as Record<string, unknown> | null;
  const m = meta ?? {};
  const w = num(m.ExifImageWidth) ?? dims?.w;
  const h = num(m.ExifImageHeight) ?? dims?.h;
  if (w && h) out.push(`Picture size: ${w} × ${h} pixels`);
  const taken = m.DateTimeOriginal ?? m.CreateDate;
  // A camera records the time on its own clock, without a time zone, so it is given as recorded.
  if (taken) out.push(`Taken: ${taken instanceof Date ? wallClock(taken) : clean(taken)}`);
  const camera = [clean(m.Make), clean(m.Model)].filter(Boolean).join(" ");
  if (camera) out.push(`Camera: ${camera}`);
  if (m.LensModel) out.push(`Lens: ${clean(m.LensModel)}`);
  const exposure = [
    num(m.FNumber) ? `f/${num(m.FNumber)}` : "",
    num(m.ExposureTime) ? `${shutter(num(m.ExposureTime)!)} s` : "",
    num(m.ISO) ? `ISO ${num(m.ISO)}` : "",
    num(m.FocalLength) ? `${num(m.FocalLength)} mm` : "",
  ].filter(Boolean);
  if (exposure.length) out.push(`Exposure: ${exposure.join(", ")}`);
  if (m.Flash) out.push(`Flash: ${clean(m.Flash)}`);
  if (m.Software) out.push(`Edited with: ${clean(m.Software)}`);
  if (m.Artist || m.Creator || m.byline) out.push(`Author: ${clean(m.Artist ?? m.Creator ?? m.byline)}`);
  if (m.Copyright) out.push(`Copyright: ${clean(m.Copyright)}`);
  if (m.ImageDescription || m.Caption || m.caption) out.push(`Description: ${clean(m.ImageDescription ?? m.Caption ?? m.caption)}`);
  if (m.Keywords) out.push(`Keywords: ${clean(Array.isArray(m.Keywords) ? m.Keywords.join(", ") : m.Keywords)}`);
  // Not rounded like the other numbers: two decimals would put a photo a kilometre off.
  const exact = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const lat = exact(m.latitude);
  const lon = exact(m.longitude);
  if (lat !== undefined && lon !== undefined) {
    if (location) {
      const alt = num(m.GPSAltitude);
      out.push(`Location: ${lat.toFixed(5)}, ${lon.toFixed(5)}${alt !== undefined ? ` (altitude ${Math.round(alt)} m)` : ""}`);
    } else {
      out.push("Location: recorded in the photo, but not shared with the assistant (an admin can allow it in Settings > AI).");
    }
  }
  if (!meta) out.push("(The picture records no camera details.)");
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const wallClock = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const shutter = (s: number) => (s >= 1 ? String(s) : `1/${Math.round(1 / s)}`);

/** Width and height from the header of a PNG, GIF, JPEG or WebP. */
function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString("latin1", 0, 3) === "GIF") return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

/* ------------------------------- PDFs ------------------------------- */

function pdfDetails(buf: Buffer): string[] {
  const s = buf.toString("latin1");
  const out: string[] = [];
  const field = (key: string) => {
    // The last one wins: an edited PDF adds a newer information block at the end.
    const re = new RegExp(`/${key}\\s*(\\((?:\\\\.|[^\\\\)])*\\)|<[0-9A-Fa-f\\s]*>)`, "g");
    let last: string | undefined;
    for (const m of s.matchAll(re)) last = m[1];
    return last === undefined ? undefined : pdfString(last);
  };
  const xmp = (tag: string) => {
    const m = new RegExp(`<${tag}>(?:\\s*<rdf:(?:Alt|Seq|Bag)>\\s*<rdf:li[^>]*>)?([^<]{1,500})`).exec(s);
    return m?.[1] ? xmlText(m[1]) : undefined;
  };
  const pairs: [string, string | undefined][] = [
    ["Title", field("Title") || xmp("dc:title")],
    ["Author", field("Author") || xmp("dc:creator")],
    ["Subject", field("Subject")],
    ["Keywords", field("Keywords")],
    ["Made with", [field("Creator"), field("Producer")].filter(Boolean).join(", ")],
    ["Created in the file", pdfDate(field("CreationDate"))],
    ["Changed in the file", pdfDate(field("ModDate"))],
  ];
  for (const [label, value] of pairs) if (clean(value)) out.push(`${label}: ${clean(value)}`);
  const counts = [...s.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map((m) => Number(m[1] ?? m[2]));
  if (counts.length) out.push(`Pages: ${Math.max(...counts)}`);
  if (/\/Encrypt\b/.test(s)) out.push("Protected: yes, the PDF is encrypted");
  if (!out.length) out.push("(The PDF records no title, author or dates.)");
  return out;
}

function pdfString(raw: string): string {
  let bytes: number[];
  if (raw.startsWith("<")) {
    const hex = raw.slice(1, -1).replace(/\s/g, "");
    bytes = (hex.length % 2 ? `${hex}0` : hex).match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  } else {
    const body = raw.slice(1, -1);
    bytes = [];
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]!;
      if (ch !== "\\") {
        bytes.push(ch.charCodeAt(0));
        continue;
      }
      const n = body[++i] ?? "";
      const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
      if (n in esc) bytes.push(esc[n]!);
      else if (/[0-7]/.test(n)) {
        let oct = n;
        while (oct.length < 3 && /[0-7]/.test(body[i + 1] ?? "")) oct += body[++i];
        bytes.push(parseInt(oct, 8) & 0xff);
      }
    }
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const wide = bytes.slice(2);
    return Buffer.from(wide.slice(0, wide.length - (wide.length % 2))).swap16().toString("utf16le");
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return Buffer.from(bytes.slice(3)).toString("utf8");
  return Buffer.from(bytes).toString("latin1");
}

/** D:20240131093000+01'00' as 2024-01-31 09:30 (+01:00). */
function pdfDate(value: string | undefined): string | undefined {
  const m = value && /D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(value);
  if (!m) return value;
  const tz = /([+-])(\d{2})'?(\d{2})?/.exec(value!.slice(m[0].length));
  return `${m[1]}-${m[2] ?? "01"}-${m[3] ?? "01"}${m[4] ? ` ${m[4]}:${m[5] ?? "00"}` : ""}${tz ? ` (${tz[1]}${tz[2]}:${tz[3] ?? "00"})` : /^Z/.test(value!.slice(m[0].length)) ? " UTC" : ""}`;
}

/* ---------------------------- Office files ---------------------------- */

function officeDetails(buf: Buffer): string[] {
  const wanted = new Set(["docProps/core.xml", "docProps/app.xml", "meta.xml"]);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buf), { filter: (f) => wanted.has(f.name) });
  } catch {
    return ["(The file could not be opened to read its details.)"];
  }
  const xml = Object.values(files).map((f) => strFromU8(f)).join("\n");
  const tag = (...names: string[]) => {
    for (const n of names) {
      const m = new RegExp(`<${n}(?:\\s[^>]*)?>([^<]{1,1000})</${n}>`).exec(xml);
      if (m?.[1]?.trim()) return xmlText(m[1]);
    }
    return undefined;
  };
  const out: string[] = [];
  const pairs: [string, string | undefined][] = [
    ["Title", tag("dc:title")],
    ["Subject", tag("dc:subject")],
    ["Author", tag("dc:creator", "meta:initial-creator")],
    ["Last saved by", tag("cp:lastModifiedBy")],
    ["Keywords", tag("cp:keywords", "meta:keyword")],
    ["Description", tag("dc:description")],
    ["Company", tag("Company")],
    ["Made with", tag("Application", "meta:generator")],
    ["Created in the file", tag("dcterms:created", "meta:creation-date")],
    ["Changed in the file", tag("dcterms:modified", "dc:date")],
    ["Revision", tag("cp:revision", "meta:editing-cycles")],
    ["Pages", tag("Pages")],
    ["Words", tag("Words")],
    ["Slides", tag("Slides")],
  ];
  for (const [label, value] of pairs) if (clean(value)) out.push(`${label}: ${clean(value)}`);
  if (!out.length) out.push("(The file records no title, author or dates.)");
  return out;
}

/* ------------------------------ Helpers ------------------------------ */

/** The first `max` bytes of a stored file, without reading the rest. */
async function readHead(key: string, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  const stream = await storage.get(key);
  for await (const chunk of stream) {
    const b = chunk as Buffer;
    chunks.push(b);
    total += b.length;
    if (total >= max) {
      stream.destroy();
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, max);
}

const xmlText = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .trim();

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined);

/** One line of plain text, at most 300 characters, from whatever a file recorded. */
function clean(v: unknown): string {
  if (v === undefined || v === null) return "";
  // eslint-disable-next-line no-control-regex -- control characters a file recorded are removed on purpose
  const text = (v instanceof Date ? when(v) : String(v)).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function when(d: Date | string | null | undefined): string {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? String(d) : `${t.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function bytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}
