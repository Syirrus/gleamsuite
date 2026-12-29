import { createHash } from "node:crypto";

/* What names and titles become, to be put in order and to be found. */

/** Small letters without accents: "Björk" is found with "bjork". */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/ß/g, "ss").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ł/g, "l").replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim();

/** What it is sorted by: "The Beatles" stands under B, and "(What's the story)" under W. */
export const sortKey = (s: string): string => {
  const f = fold(s);
  const bare = f.replace(/^[^\p{L}\p{N}]+/u, "").replace(/^(?:the|an?) (?=.)/, "");
  return bare || f;
};
/** The letter it stands under. Everything that begins with none of the 26 stands under "#", at the end. */
export const letterOf = (key: string): string => (/^[a-z]/.test(key) ? key[0]!.toUpperCase() : "#");

export const print = (s: string | Buffer): string => createHash("sha256").update(s).digest("hex").slice(0, 16);

/** A tag as it is shown: one line, without control characters, and not endless. */
export const clean = (s: unknown, most = 300): string => (typeof s === "string" ? s.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
