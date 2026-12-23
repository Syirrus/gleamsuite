/** Videos found by a web search: where one can play in the page, and which player address does it. */
import type { WebMedia } from "./ai-tasks";

const YOUTUBE = new Set(["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "youtu.be"]);

const parse = (raw: string): { host: string; path: string[]; url: URL } | null => {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return { host: url.hostname.replace(/^www\./, ""), path: url.pathname.split("/").filter(Boolean), url };
  } catch {
    return null;
  }
};

/** The id of a YouTube video, or null for any other address, a channel or a playlist included. */
export function youtubeId(page: string): string | null {
  const at = parse(page);
  if (!at || !YOUTUBE.has(at.host)) return null;
  const id = at.host === "youtu.be" ? at.path[0] : ["shorts", "embed", "live", "v"].includes(at.path[0] ?? "") ? at.path[1] : at.path[0] === "watch" ? at.url.searchParams.get("v") : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

/** The id of a Vimeo video, and the key an unlisted one needs. */
function vimeoId(page: string): { id: string; key?: string } | null {
  const at = parse(page);
  if (!at || (at.host !== "vimeo.com" && at.host !== "player.vimeo.com")) return null;
  const i = at.path.findIndex((p) => /^\d{5,12}$/.test(p));
  if (i < 0) return null;
  const key = at.path[i + 1] ?? at.url.searchParams.get("h") ?? "";
  return { id: at.path[i]!, ...(/^[0-9a-f]{8,12}$/.test(key) ? { key } : {}) };
}

/**
 * The address of the player for a video that can play in the page: YouTube's without cookies until it plays, or
 * Vimeo's without tracking. It is built from the id alone, so nothing else of a found address gets into the page.
 * Null for a video that plays only on its own site.
 */
export function videoPlayer(page: string): string | null {
  const yt = youtubeId(page);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&rel=0&playsinline=1`;
  const vm = vimeoId(page);
  return vm ? `https://player.vimeo.com/video/${vm.id}?autoplay=1&dnt=1${vm.key ? `&h=${vm.key}` : ""}` : null;
}

/** The same video under any of its addresses, so it is not shown twice. */
export function videoKey(page: string): string {
  const yt = youtubeId(page);
  if (yt) return `youtube:${yt}`;
  const vm = vimeoId(page);
  return vm ? `vimeo:${vm.id}` : page;
}

/** What one request found so far and what its next search found: nothing twice, and one video above the answer. */
export function joinMedia(now: WebMedia[], more: WebMedia[]): WebMedia[] {
  const out = [...now];
  const seen = new Set(now.map((m) => m.kind + videoKey(m.page)));
  for (const m of more) {
    if (seen.has(m.kind + videoKey(m.page))) continue;
    seen.add(m.kind + videoKey(m.page));
    out.push(m.lead && out.some((o) => o.lead) ? { ...m, lead: undefined } : m);
  }
  return out;
}

/** Ways a model writes "nothing" where it was asked to leave a subject empty. */
const NOTHING = /^(none|nothing|null|nil|undefined|no|not? applicable|n a|na|false|empty|empty string|blank|(no|none) (photos?|pictures?|images?|videos?)( needed)?)$/;

/** What to look for photos or videos of, as the model named it; empty when it meant nothing at all. */
export function mediaSubject(raw: unknown): string {
  const subject = (typeof raw === "string" ? raw : "").replace(/\s+/g, " ").trim().replace(/^["'“”‘’`<([]+|["'“”‘’`>)\]]+$/g, "").trim().slice(0, 100);
  const words = subject.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return !words || NOTHING.test(words) ? "" : subject;
}
