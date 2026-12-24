import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
import { PDF_CELLS, SOURCE_CHARS, pdfExcerpt } from "@gleamsuite/core";
import { readPdf } from "./pdf";

/*
 * Reading a web page for the assistant's research. The server only ever opens public addresses: every name is
 * resolved and checked before connecting, and again on each redirect, so a page on the web cannot point the server
 * at the router, a NAS or this workspace's own services.
 */

const TIMEOUT_MS = 6000;
/** A PDF is larger than a page and takes longer; it is only waited for this long once its download has begun. */
const PDF_TIMEOUT_MS = 14_000;
const PDF_MAX_BYTES = 25 * 1024 * 1024;
/** Raw page size read at most, after decompression; the rest of a long page is not needed. */
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;

/** Addresses that are not on the public internet: loopback, private, link-local, shared, reserved and multicast. */
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 127], ["64:ff9b::", 96], ["2001::", 32], ["2002::", 16], ["64:ff9b:1::", 48], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

/** True for an address the server may connect to. IPv4 written inside IPv6 (::ffff:10.0.0.1) is checked as IPv4. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  const ip = mapped ? mapped[1]! : address;
  const family = isIP(ip);
  if (!family) return false;
  return !blocked.check(ip, family === 4 ? "ipv4" : "ipv6");
}

class Refused extends Error {}

/** Resolves a name like the system does, but refuses it when any address it gives is not public. */
const publicLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return done(err, "", 4);
    const list = addresses as { address: string; family: number }[];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return done(new Refused("not a public address"), "", 4);
    if (options.all) return (done as unknown as (e: null, a: typeof list) => void)(null, list);
    done(null, list[0]!.address, list[0]!.family);
  });
};

/** An address the server may open: http or https on the usual ports, no user name, and not a private IP written out. */
function allowed(raw: string, base?: URL): URL | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !isPublicAddress(host)) return null;
  if (/^localhost$|\.localhost$|\.local$|\.internal$|\.lan$|\.home$/i.test(host)) return null;
  u.hash = "";
  return u;
}

interface Fetched {
  status: number;
  type: string;
  pdf: boolean;
  location: string | null;
  /** Empty when the answer was a redirect, an error or a type that was not asked for. */
  body: Buffer;
}

interface Limits {
  maxBytes: number;
  /** Over the cap: keep what came (a page's first part is useful) or give up (half a picture is not). */
  keepPartial: boolean;
}
interface Want extends Limits {
  accept: string;
  /** The content types worth reading; anything else is left unread. */
  types: RegExp;
  /** Other limits when the answer turns out to be a PDF, and more time for it. */
  pdf?: Limits & { timeoutMs: number };
}

const PAGE: Want = {
  accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9",
  types: /text\/html|application\/xhtml|text\/plain/,
  maxBytes: MAX_BYTES,
  keepPartial: true,
  pdf: { maxBytes: PDF_MAX_BYTES, keepPartial: false, timeoutMs: PDF_TIMEOUT_MS },
};

/** Whether an answer is a PDF. Some sites send one as "any file", and then its address says so. */
export const isPdf = (type: string, url: URL, disposition = ""): boolean =>
  /application\/(x-)?pdf/.test(type) || (/^(application|binary)\/(octet-stream|force-download|download|x-download)|^$/.test(type.split(";")[0]!.trim()) && (/\.pdf$/i.test(url.pathname) || /\.pdf\b/i.test(disposition)));

class TooLarge extends Error {}

/** `more` gives an answer that is worth waiting for more time. */
function request(u: URL, signal: AbortSignal, want: Want, more: (ms: number) => void): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      {
        method: "GET",
        lookup: publicLookup,
        signal,
        headers: {
          "user-agent": "Mozilla/5.0 (compatible; GleamSuite page reader)",
          accept: want.accept,
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en;q=0.9, *;q=0.5",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const type = String(res.headers["content-type"] ?? "").toLowerCase();
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        const pdf = !!want.pdf && isPdf(type, u, String(res.headers["content-disposition"] ?? ""));
        if ((status >= 300 && status < 400) || status >= 400 || !(pdf || want.types.test(type))) {
          // Not worth its bytes, which may be many.
          res.destroy();
          return resolve({ status, type, pdf, location, body: Buffer.alloc(0) });
        }
        const limits: Limits = pdf ? want.pdf! : want;
        if (!limits.keepPartial && Number(res.headers["content-length"] ?? 0) > limits.maxBytes) {
          req.destroy();
          return reject(new TooLarge("too large"));
        }
        if (pdf) more(want.pdf!.timeoutMs);
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
        else if (encoding === "deflate") stream = res.pipe(createInflate());
        else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
        const parts: Buffer[] = [];
        let size = 0;
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > limits.maxBytes) {
            req.destroy();
            if (!limits.keepPartial) {
              done = true;
              return reject(new TooLarge("too large"));
            }
            // Enough of the page: keep what came and stop reading.
            parts.push(chunk.subarray(0, chunk.length - (size - limits.maxBytes)));
            return finish();
          }
          parts.push(chunk);
        });
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve({ status, type, pdf, location, body: Buffer.concat(parts) });
        };
        stream.on("end", finish);
        stream.on("error", (err) => (parts.length && limits.keepPartial ? finish() : reject(err)));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** The named characters of Latin text, in the order of their codes from 160 on. */
const LATIN = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const ENTITIES: Record<string, string> = {
  ...Object.fromEntries(LATIN.map((name, i) => [name, String.fromCharCode(160 + i)])),
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", sbquo: "‚", rdquo: "”", ldquo: "“", bdquo: "„", bull: "•", euro: "€", trade: "™", dagger: "†", permil: "‰", prime: "′",
  minus: "−", le: "≤", ge: "≥", ne: "≠", asymp: "≈", infin: "∞", radic: "√", sum: "∑", rarr: "→", larr: "←", uarr: "↑", darr: "↓", harr: "↔", thinsp: " ", ensp: " ", emsp: " ", zwnj: "", zwj: "",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", Delta: "Δ", epsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", tau: "τ", omega: "ω", Omega: "Ω", OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š",
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * A page without comments, scripts and styles, and with every tag bare. Attributes can hold anything, a ">" or a
 * comment included, as Wikipedia's do, so quotes are followed the way a browser does.
 */
function bareTags(html: string): string {
  const start = /<!--|<([a-z][a-z0-9-]*)/gi;
  const ends = { script: /<\/script\s*>/gi, style: /<\/style\s*>/gi };
  let out = "";
  let at = 0;
  for (let m = start.exec(html); m; m = start.exec(html)) {
    out += html.slice(at, m.index);
    let i = start.lastIndex;
    if (!m[1]) {
      const end = html.indexOf("-->", i);
      if (end < 0) return out;
      at = end + 3;
      out += " ";
    } else {
      while (i < html.length && html[i] !== ">") {
        if (html[i] === "=") {
          let q = i + 1;
          while (/\s/.test(html[q] ?? "")) q++;
          const end = html[q] === '"' || html[q] === "'" ? html.indexOf(html[q]!, q + 1) : -1;
          if (end > 0) i = end;
        }
        i++;
      }
      const name = m[1].toLowerCase();
      at = i + 1;
      const close = name === "script" || name === "style" ? ends[name] : null;
      if (close) {
        close.lastIndex = at;
        // Without an end the rest of the page is script.
        if (!close.exec(html)) return out;
        at = close.lastIndex;
        out += " ";
      } else out += `<${name}>`;
    }
    start.lastIndex = at;
  }
  return out + html.slice(at);
}

/**
 * The readable text of a page: the article or main part when the page marks one, without scripts, menus, headers
 * and footers. Lines of one or two words (menu items, buttons) are dropped. Plain text, cut to `cap` characters.
 */
export function pageText(html: string, cap: number): string {
  let s = bareTags(html)
    .replace(/<(noscript|svg|template|iframe|head|nav|footer|header|aside|form|button|select|figure)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const part = (tag: string) => {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}\\s*>`, "i").exec(s);
    return m && m[1]!.replace(/<[^>]*>/g, "").trim().length > 500 ? m[1]! : null;
  };
  s = part("article") ?? part("main") ?? s;
  const lines = decode(
    s
      .replace(/<\/?(p|div|section|li|ul|ol|h[1-6]|tr|table|blockquote|pre|br|hr|dd|dt)\b[^>]*>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    // Results are wrapped in tags for the model; page text must not be able to close them.
    .replace(/<\/?web_results/gi, "")
    // eslint-disable-next-line no-control-regex -- control characters are what this takes out
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.split(" ").length >= 3);
  const out: string[] = [];
  let size = 0;
  for (const l of lines) {
    if (out.at(-1) === l) continue;
    if (size + l.length > cap) {
      const room = cap - size;
      if (room > 80) out.push(`${l.slice(0, room).replace(/\s+\S*$/, "")}…`);
      break;
    }
    out.push(l);
    size += l.length + 1;
  }
  return out.join("\n");
}

/** Opens a public address, following up to a few redirects that are each checked again, or throws a short reason. */
async function open(raw: string, want: Want, timeoutMs: number): Promise<Fetched> {
  let u = allowed(raw);
  if (!u) throw new Error("not a public web address");
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), timeoutMs);
  const more = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), ms);
  };
  try {
    for (let hop = 0; ; hop++) {
      let res: Fetched;
      try {
        res = await request(u, stop.signal, want, more);
      } catch (err) {
        if (err instanceof Refused) throw new Error("it points at an address that is not public", { cause: err });
        if (err instanceof TooLarge) throw new Error("it is too large", { cause: err });
        throw new Error(stop.signal.aborted ? "the page took too long" : "the page could not be reached", { cause: err });
      }
      if (res.status >= 300 && res.status < 400 && res.location) {
        if (hop >= MAX_REDIRECTS) throw new Error("too many redirects");
        const next = allowed(res.location, u);
        if (!next) throw new Error("it redirects to an address that is not public");
        u = next;
        continue;
      }
      if (res.status >= 400) throw new Error(`the site answered ${res.status}`);
      return res;
    }
  } finally {
    clearTimeout(timer);
  }
}

/** A page or PDF that was read. */
export interface ReadPage {
  /** What the model gets: at most `cap` characters. */
  text: string;
  /** All of its readable text, for keeping. */
  whole: string;
  /** The PDF itself, and how many pages it has. */
  pdf?: { body: Buffer; pages: number };
}

/** The text of a file in a results block must not be able to close that block. */
const harmless = (text: string) => text.replace(/<\/?web_results/gi, "");

/**
 * Opens a public web page or PDF and returns its readable text, or throws with a short reason for the model. Of a long
 * PDF come its opening and the parts that have the most to do with `about`, each with its page.
 */
export async function openPage(raw: string, cap: number, about = ""): Promise<ReadPage> {
  const res = await open(raw, PAGE, TIMEOUT_MS);
  if (!res.body.length) throw new Error("it is a file of a kind that cannot be read, not a web page");
  if (res.pdf) {
    const pdf = await readPdf(res.body, PDF_TIMEOUT_MS);
    const { text, cut } = pdfExcerpt(pdf, cap, about);
    const parts = cut ? " Only its opening and the parts that fit the search are given." : "";
    const cite = pdf.total > 1 ? " [page 2] marks where a page begins; to cite one, name the page and add #page=2 to the address in the link." : "";
    return {
      text: `(A PDF of ${pdf.total} ${pdf.total === 1 ? "page" : "pages"}.${parts}${text.includes(" | ") ? ` In it, ${PDF_CELLS}.` : ""}${cite})\n${harmless(text)}`,
      whole: harmless(pdfExcerpt(pdf, SOURCE_CHARS).text),
      pdf: { body: res.body, pages: pdf.total },
    };
  }
  const charset = /charset=([\w-]+)/.exec(res.type)?.[1] ?? "utf-8";
  let html: string;
  try {
    html = new TextDecoder(charset).decode(res.body);
  } catch {
    html = res.body.toString("utf8");
  }
  if (/text\/plain/.test(res.type)) html = html.replace(/</g, " ");
  const text = pageText(html, cap);
  if (text.length < 200) throw new Error("no readable text (the page may need JavaScript)");
  return { text, whole: pageText(html, SOURCE_CHARS) };
}

/** The part of a page or PDF the model gets. */
export const readPage = async (raw: string, cap: number, about = ""): Promise<string> => (await openPage(raw, cap, about)).text;

/** Picture types a browser shows safely as an image. SVG is left out: it can carry scripts. */
const IMAGE_TYPES = /^image\/(jpeg|png|gif|webp|avif)\b/;
const IMAGE: Want = { accept: "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9", types: IMAGE_TYPES, maxBytes: 6 * 1024 * 1024, keepPartial: false };

/** Fetches a picture from a public address for the user to look at, with the same checks as a page. */
export async function fetchImage(raw: string): Promise<{ type: string; body: Buffer }> {
  const res = await open(raw, IMAGE, 8000);
  if (!res.body.length) throw new Error("it is not a picture");
  return { type: IMAGE_TYPES.exec(res.type)![0], body: res.body };
}
