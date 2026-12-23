import { createHmac, timingSafeEqual } from "node:crypto";
import { MAX_WEB_PHOTOS, MAX_WEB_VIDEOS, WEB_RESULTS, type WebMedia, type WebResult } from "@gleamsuite/core";
import { config } from "./config";
import { getSetting } from "./db";
import { HttpError } from "./util";

/** The admin's SearXNG connection: where it is, and whether people may use it. */
export interface WebSearchSetting {
  url: string;
  enabled: boolean;
  /** The independent engines Discover asks; unset means the defaults. */
  discover?: string[];
}

/**
 * Independent search engines SearXNG can ask, with their own indexes rather than the big engines' rankings. Discover
 * asks them by name, so they work even when the instance has them switched off for ordinary searches.
 */
export const DISCOVER_ENGINES = ["mojeek", "wiby", "mwmbl", "right dao", "searchmysite", "alexandria", "yep", "marginalia", "stract"];
/** The ones that answered in testing, used until an admin chooses. */
export const DISCOVER_DEFAULT = ["mojeek", "wiby", "mwmbl", "right dao"];

export const discoverEngines = (s: WebSearchSetting | null) => s?.discover ?? DISCOVER_DEFAULT;

const TIMEOUT_MS = 8000;
/** More than a page of JSON results ever needs; anything larger is cut off rather than read. */
const MAX_BYTES = 1024 * 1024;
const TITLE_CHARS = 140;
const SNIPPET_CHARS = 320;

export async function webSearchSetting(): Promise<WebSearchSetting | null> {
  const s = await getSetting<WebSearchSetting>("ai_web");
  return s?.url ? s : null;
}

/** Web search is on for the workspace: an admin connected an instance and switched it on. */
export async function webSearchOn(): Promise<boolean> {
  return !!(await webSearchSetting())?.enabled;
}

/** A SearXNG address an admin may save: http or https, no user name or password in it, no query. */
export function cleanInstanceUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new HttpError(400, "That is not a valid address. It looks like https://search.example.com");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new HttpError(400, "The address must start with http:// or https://");
  if (u.username || u.password) throw new HttpError(400, "Leave the user name and password out of the address");
  u.search = "";
  u.hash = "";
  return u.toString().replace(/\/+$/, "");
}

/** Tags, entities and runs of spaces taken out, so a snippet is plain words of a known length. */
function plain(text: unknown, cap: number): string {
  const s = String(text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Results are wrapped in tags for the model; they must not be able to close them.
    .replace(/<\/?web_results/gi, "")
    // eslint-disable-next-line no-control-regex -- control characters are exactly what this removes
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > cap ? `${s.slice(0, cap - 1).trimEnd()}…` : s;
}

/** Reads a response body up to the cap, then stops. */
async function capped(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new HttpError(502, "The search service sent back far more than expected");
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

/** Calls the instance and returns its parsed JSON, with errors that say what to fix there. */
async function ask<T>(instance: string, query: string, extra: Record<string, string> = {}, path = "/search"): Promise<T> {
  const url = new URL(`${instance}${path}`);
  if (path === "/search") {
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    url.searchParams.set("safesearch", "1");
  }
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { accept: "application/json" },
      // A redirect is reported rather than followed, so the request goes only where the admin pointed it.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = (err as Error).name === "TimeoutError";
    throw new HttpError(502, timedOut ? "The search service did not answer in time" : "The search service could not be reached. Check its address.");
  }
  if (res.status >= 300 && res.status < 400) {
    const to = res.headers.get("location");
    throw new HttpError(502, `The search service sends requests on to another address${to ? ` (${to.slice(0, 120)})` : ""}. Save that address instead.`);
  }
  if (res.status === 403) throw new HttpError(502, "The search service refused JSON. Add json under search > formats in its settings.yml.");
  if (res.status === 429) throw new HttpError(502, "The search service is limiting requests. Let this server through its limiter, or wait a minute.");
  if (!res.ok) throw new HttpError(502, `The search service answered with an error (${res.status})`);
  try {
    return JSON.parse(await capped(res)) as T;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, "The search service did not send JSON. Check that the address points at SearXNG.");
  }
}

/** An http or https address from a result, or null. */
function webUrl(raw: unknown): string | null {
  try {
    const u = new URL(String(raw ?? "").startsWith("//") ? `https:${String(raw)}` : String(raw ?? ""));
    return (u.protocol === "http:" || u.protocol === "https:") && u.toString().length <= 2000 ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Picture addresses carry a signature from this server's secret, so the picture route fetches only what a search
 * returned and cannot be used to open any address someone types.
 */
const sign = (url: string) => createHmac("sha256", config.secret).update(`media:${url}`).digest("base64url").slice(0, 32);

export function mediaPath(url: string): string {
  return `/api/ai/media?u=${encodeURIComponent(url)}&s=${sign(url)}`;
}

export function signedMedia(url: string, signature: string): boolean {
  const want = Buffer.from(sign(url));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

interface RawMedia {
  url?: unknown;
  title?: unknown;
  img_src?: unknown;
  thumbnail_src?: unknown;
  thumbnail?: unknown;
  length?: unknown;
  author?: unknown;
}

/** Photos or videos for a query, with their pictures pointed at this server. An instance without them gives none. */
export async function searchMedia(instance: string, query: string, kind: "photo" | "video"): Promise<WebMedia[]> {
  // Pictures are held to strict safe search: they show at once, without anyone choosing to open them.
  const data = await ask<{ results?: RawMedia[] }>(instance, query, { categories: kind === "photo" ? "images" : "videos", safesearch: "2" });
  const max = kind === "photo" ? MAX_WEB_PHOTOS : MAX_WEB_VIDEOS;
  const seen = new Set<string>();
  const out: WebMedia[] = [];
  for (const r of data.results ?? []) {
    const page = webUrl(r.url);
    const full = kind === "photo" ? webUrl(r.img_src) : null;
    const thumb = webUrl(kind === "photo" ? r.thumbnail_src : r.thumbnail) ?? full;
    if (!page || !thumb || seen.has(thumb) || seen.has(page)) continue;
    seen.add(thumb);
    seen.add(page);
    const length = plain(r.length, 12);
    const author = plain(r.author, 60);
    out.push({
      kind,
      title: plain(r.title, TITLE_CHARS) || new URL(page).hostname,
      page,
      thumb: mediaPath(thumb),
      ...(full ? { full: mediaPath(full) } : {}),
      ...(length && length !== "None" ? { length } : {}),
      ...(author && author !== "None" ? { author } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

/** The day out of a result's date, or none when it is missing, not a date, or still to come. */
function dayOf(raw: unknown): string | undefined {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(String(raw ?? ""))?.[0];
  const at = day ? Date.parse(day) : NaN;
  return at <= Date.now() + 86_400_000 ? day : undefined;
}

/**
 * Asks a SearXNG instance and returns its top results as plain text. Errors say what to fix on the instance, since
 * the two usual problems (JSON output not switched on, the rate limiter blocking the server) are both settings there.
 */
export async function searchWeb(instance: string, query: string, engines?: string[], max = WEB_RESULTS): Promise<WebResult[]> {
  const data = await ask<{ results?: { title?: unknown; url?: unknown; content?: unknown; publishedDate?: unknown; pubdate?: unknown }[] }>(instance, query, engines?.length ? { engines: engines.join(",") } : {});
  const seen = new Set<string>();
  const results: WebResult[] = [];
  for (const r of data.results ?? []) {
    let link: URL;
    try {
      link = new URL(String(r.url ?? ""));
    } catch {
      continue;
    }
    if (link.protocol !== "http:" && link.protocol !== "https:") continue;
    const href = link.toString();
    if (seen.has(href)) continue;
    seen.add(href);
    const date = dayOf(r.publishedDate) ?? dayOf(r.pubdate);
    results.push({ title: plain(r.title, TITLE_CHARS) || link.hostname, url: href.slice(0, 500), snippet: plain(r.content, SNIPPET_CHARS), ...(date ? { date } : {}) });
    if (results.length >= max) break;
  }
  return results;
}

const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/**
 * Discover: the independent engines' results without any site the big engines already returned (or a second page
 * of one site), so what is left is what the big engines tend to miss.
 */
/**
 * Sites nearly everyone already knows, left out of Discover even when a search did not happen to return them. Kept
 * short on purpose: the comparison with the usual results does most of the work.
 */
const WELL_KNOWN = [
  "wikipedia.org", "wikimedia.org", "youtube.com", "reddit.com", "facebook.com", "instagram.com", "x.com", "twitter.com",
  "tiktok.com", "pinterest.com", "linkedin.com", "amazon.com", "ebay.com", "nytimes.com", "theverge.com", "cnn.com",
  "bbc.com", "bbc.co.uk", "forbes.com", "medium.com", "quora.com", "microsoft.com", "apple.com", "google.com",
  "theguardian.com", "washingtonpost.com", "imdb.com", "britannica.com", "webmd.com", "healthline.com",
];
const wellKnown = (site: string) => WELL_KNOWN.some((d) => site === d || site.endsWith(`.${d}`));

export function newSites(independent: WebResult[], mainstream: WebResult[], max: number): WebResult[] {
  const known = new Set(mainstream.map((r) => siteOf(r.url)));
  const out: WebResult[] = [];
  for (const r of independent) {
    const site = siteOf(r.url);
    if (known.has(site) || wellKnown(site)) continue;
    known.add(site);
    out.push({ ...r, discovered: true });
    if (out.length >= max) break;
  }
  return out;
}

/** Which independent engines the instance has, and whether each answers a test search now. */
export async function testDiscoverEngines(instance: string): Promise<{ name: string; works: boolean; results: number; problem?: string }[]> {
  const config = await ask<{ engines?: { name?: string }[] }>(instance, "", {}, "/config").catch(() => ({ engines: [] }));
  const have = new Set((config.engines ?? []).map((e) => String(e.name ?? "")));
  const names = DISCOVER_ENGINES.filter((n) => have.has(n));
  return Promise.all(
    names.map(async (name) => {
      try {
        const data = await ask<{ results?: unknown[]; unresponsive_engines?: [string, string][] }>(instance, "sourdough starter", { engines: name });
        const problem = data.unresponsive_engines?.[0]?.[1];
        const results = data.results?.length ?? 0;
        return { name, works: results > 0, results, ...(problem ? { problem } : {}) };
      } catch (err) {
        return { name, works: false, results: 0, problem: (err as Error).message };
      }
    }),
  );
}
