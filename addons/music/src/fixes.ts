import { print } from "./words.ts";

/*
 * Tags and covers that GleamSuite looked up. They are kept there and only lent to this container, which shows them in
 * place of what the files say. No file is touched, and without them everything is as the files have it.
 */

export const TAGS = ["title", "artist", "album", "album_artist", "disc", "track", "year", "genre"] as const;
export type Tag = (typeof TAGS)[number];
type Value = string | number | null;
export type Said = Record<Tag, Value>;
export interface Fix {
  id: string;
  /** What the file said when it was looked up, and what is shown instead. */
  tags: Partial<Record<Tag, [Value, Value]>>;
  /** The name of a found picture. */
  cover: string | null;
  /** Also when there is another picture. */
  over: boolean;
}

export const PICTURE = /^(?:release|release-group)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const numbers = new Set<string>(["disc", "track", "year"]);
const text = (v: unknown) => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 300) : undefined);
const valueOf = (tag: string, v: unknown): Value | undefined => (numbers.has(tag) ? (v === null || (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 10_000) ? v : undefined) : text(v));

/** What came through the door, as far as it makes sense. */
export function fixesIn(body: unknown): { rev: string; songs: Fix[] } | null {
  const { rev, songs } = (body ?? {}) as { rev?: unknown; songs?: unknown };
  if (typeof rev !== "string" || !/^[\w.-]{1,80}$/.test(rev) || !Array.isArray(songs)) return null;
  const out: Fix[] = [];
  for (const s of songs as Record<string, unknown>[]) {
    if (typeof s?.id !== "string" || !/^[0-9a-f]{16}$/.test(s.id)) return null;
    const tags: Fix["tags"] = {};
    for (const tag of TAGS) {
      const both = (s.tags as Record<string, unknown> | undefined)?.[tag];
      if (!Array.isArray(both)) continue;
      const [was, now] = [valueOf(tag, both[0]), valueOf(tag, both[1])];
      if (was !== undefined && now !== undefined && now !== null && now !== "") tags[tag] = [was, now];
    }
    out.push({ id: s.id, tags, cover: typeof s.cover === "string" && PICTURE.test(s.cover) ? s.cover : null, over: s.over === true });
  }
  return { rev, songs: out };
}

/** The tags with what was looked up. A tag that was changed in the file since is left as it is there. */
export const mend = (said: Said, tags: Fix["tags"] = {}): Said => {
  const out = { ...said };
  for (const tag of TAGS) if (tags[tag] && tags[tag][0] === said[tag]) out[tag] = tags[tag][1];
  return out;
};
export const markOf = (songs: { id: string; seconds: number; said: Said }[]): string => print(JSON.stringify(songs.map((s) => [s.id, Math.round(s.seconds), ...TAGS.map((t) => s.said[t])]).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1))));
