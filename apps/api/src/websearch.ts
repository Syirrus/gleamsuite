import { WEB_RESULTS, type WebResult } from "@gleamsuite/core";
import { getSetting } from "./db";
import { HttpError } from "./util";

/** The admin's SearXNG connection: where it is, and whether people may use it. */
export interface WebSearchSetting {
  url: string;
  enabled: boolean;
}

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

/**
 * Asks a SearXNG instance and returns its top results as plain text. Errors say what to fix on the instance, since
 * the two usual problems (JSON output not switched on, the rate limiter blocking the server) are both settings there.
 */
export async function searchWeb(instance: string, query: string): Promise<WebResult[]> {
  const url = new URL(`${instance}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("safesearch", "1");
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
  let data: { results?: { title?: unknown; url?: unknown; content?: unknown }[] };
  try {
    data = JSON.parse(await capped(res));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, "The search service did not send JSON. Check that the address points at SearXNG.");
  }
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
    results.push({ title: plain(r.title, TITLE_CHARS) || link.hostname, url: href.slice(0, 500), snippet: plain(r.content, SNIPPET_CHARS) });
    if (results.length >= WEB_RESULTS) break;
  }
  return results;
}
