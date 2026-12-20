import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";

/*
 * Reading a web page for the assistant's research. The server only ever opens public addresses: every name is
 * resolved and checked before connecting, and again on each redirect, so a page on the web cannot point the server
 * at the router, a NAS or this workspace's own services.
 */

const TIMEOUT_MS = 6000;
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
  location: string | null;
  body: string;
}

function request(u: URL, signal: AbortSignal): Promise<Fetched> {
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
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en;q=0.9, *;q=0.5",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const type = String(res.headers["content-type"] ?? "").toLowerCase();
        const location = typeof res.headers.location === "string" ? res.headers.location : null;
        if ((status >= 300 && status < 400) || status >= 400 || !/text\/html|application\/xhtml|text\/plain/.test(type)) {
          res.resume();
          return resolve({ status, type, location, body: "" });
        }
        const encoding = String(res.headers["content-encoding"] ?? "").toLowerCase();
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
        else if (encoding === "deflate") stream = res.pipe(createInflate());
        else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
        const parts: Buffer[] = [];
        let size = 0;
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            // Enough of the page: keep what came and stop reading.
            parts.push(chunk.subarray(0, chunk.length - (size - MAX_BYTES)));
            req.destroy();
            return finish();
          }
          parts.push(chunk);
        });
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const charset = /charset=([\w-]+)/.exec(type)?.[1] ?? "utf-8";
          let body: string;
          try {
            body = new TextDecoder(charset).decode(Buffer.concat(parts));
          } catch {
            body = Buffer.concat(parts).toString("utf8");
          }
          resolve({ status, type, location, body });
        };
        stream.on("end", finish);
        stream.on("error", (err) => (parts.length ? finish() : reject(err)));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", eacute: "é" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 31 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The readable text of a page: the article or main part when the page marks one, without scripts, menus, headers
 * and footers. Lines of one or two words (menu items, buttons) are dropped. Plain text, cut to `cap` characters.
 */
export function pageText(html: string, cap: number): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head|nav|footer|header|aside|form|button|select|figure)\b[\s\S]*?<\/\1\s*>/gi, " ");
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

/** Opens a public web page and returns its readable text, or throws with a short reason for the model. */
export async function readPage(raw: string, cap: number): Promise<string> {
  let u = allowed(raw);
  if (!u) throw new Error("not a public web address");
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; ; hop++) {
    let res: Fetched;
    try {
      res = await request(u, signal);
    } catch (err) {
      if (err instanceof Refused) throw new Error("it points at an address that is not public", { cause: err });
      throw new Error((err as Error).name === "TimeoutError" || (err as Error).name === "AbortError" ? "the page took too long" : "the page could not be reached", { cause: err });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop >= MAX_REDIRECTS) throw new Error("too many redirects");
      const next = allowed(res.location, u);
      if (!next) throw new Error("it redirects to an address that is not public");
      u = next;
      continue;
    }
    if (res.status >= 400) throw new Error(`the site answered ${res.status}`);
    if (!res.body) throw new Error("it is not a web page (a PDF or other file)");
    const text = /text\/plain/.test(res.type) ? pageText(res.body.replace(/</g, " "), cap) : pageText(res.body, cap);
    if (text.length < 200) throw new Error("no readable text (the page may need JavaScript)");
    return text;
  }
}
