/**
 * Whether a web search would carry details out of a file the user attached. The model is told to keep them off the
 * web; this checks what it actually wrote, so a slip is caught before the query leaves. What the user typed in their
 * own messages never counts: they chose to say it.
 *
 * It looks for the kinds of detail that identify something, not for shared everyday words:
 * - numbers of three or more characters (amounts, codes, phone numbers), but not years;
 * - names: words the file writes with a capital in the middle of a sentence, or in a table's cells, such as people,
 *   firms and places, unless it mostly writes them in small letters;
 * - folders of one's own, such as /mnt/tank/backup, but not those that every system has, such as /etc/nginx;
 * - wording: four or more words in a row exactly as the file has them.
 */

const MONTHS_AND_DAYS = new Set(
  "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday".split(" "),
);
const SMALL = new Set("the a an and or of to in on at for by with from as is are was were be it its this that these those not no".split(" "));

/** Where people keep what is theirs. */
const OWN_PATH = /^(?:mnt|home|srv|media|data|users|shares?|volumes?\d*)\/[^/]/i;

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}'’.,$%&/-]*[\p{L}\p{N}%])?/gu;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The word or words as whole words, ignoring case and allowing any spacing between them. */
const wholeWords = (words: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])${words.map(escape).join("\\s+")}(?![\\p{L}\\p{N}])`, "iu");

/** So often in small letters and a word is an everyday one. High, so a name that is also a word (Rose, Mark) stays one. */
const EVERYDAY = 8;

/** Words the file writes with a capital where a sentence or a cell does not begin, lower-cased. */
function namesIn(text: string): Set<string> {
  const names = new Set<string>();
  // A sentence, line, list item or cell begins after these.
  const re = /([.!?:;|\n\t•\-–—(#>*]\s*|^\s*)?(\p{Lu}[\p{L}'’-]{2,})/gu;
  for (const m of text.matchAll(re)) if (!m[1]) names.add(m[2]!.toLowerCase());
  // In a table every cell begins with a capital. A short cell of up to three capitalised words is usually a name, of a
  // firm, person or place, so its words count; anything else reads as a sentence and was handled above.
  // The first row holds the column headings, which are not names.
  for (const line of text.matchAll(/^(\d+): (.*)$/gm)) {
    if (Number(line[1]) < 2) continue;
    for (const cell of line[2]!.split(" | ")) {
      const ws = cell.match(/\S+/g) ?? [];
      // "Samsung SDI" and "United States" are names; "Industry consensus" is a note that starts with a capital.
      if (ws.length > 3 || !ws.every((w) => /^[\p{Lu}\p{N}]/u.test(w))) continue;
      for (const w of cell.matchAll(/\p{Lu}[\p{L}'’-]{2,}/gu)) names.add(w[0].toLowerCase());
    }
  }
  // A long file has everyday words with a capital somewhere, in headings such as "Standard Deduction". One that it
  // writes in small letters time and again, and more often than not, is not a name.
  const small = new Map<string, number>();
  const large = new Map<string, number>();
  for (const [w] of text.matchAll(/(?<![\p{L}\p{N}])\p{L}[\p{L}'’-]{2,}/gu)) {
    const lower = w.toLowerCase();
    if (!names.has(lower)) continue;
    const into = w === lower ? small : large;
    into.set(lower, (into.get(lower) ?? 0) + 1);
  }
  for (const [w, n] of small) if (n >= EVERYDAY && n > (large.get(w) ?? 0)) names.delete(w);
  return names;
}

/** The details from `source` that `query` would send, as written in the query; empty when it sends none. */
export function searchLeaks(query: string, source: string, said: string): string[] {
  const words = query.match(WORD) ?? [];
  if (!words.length || !source.trim()) return [];
  const inFile = (w: string[]) => wholeWords(w).test(source);
  const saidIt = (w: string[]) => wholeWords(w).test(said);
  const hits = new Set<string>();
  const names = namesIn(source);
  for (const w of words) {
    const bare = w.replace(/[.,]+$/, "");
    const lower = bare.toLowerCase();
    if (OWN_PATH.test(bare)) {
      if (inFile([bare]) && !saidIt([bare])) hits.add(bare);
    } else if (/\d/.test(bare)) {
      const digits = bare.replace(/\D/g, "");
      if (bare.length < 3 || /^(19|20)\d{2}$/.test(bare) || digits.length < 2) continue;
      if (inFile([bare]) && !saidIt([bare])) hits.add(bare);
    } else if (bare.length >= 3 && names.has(lower) && !MONTHS_AND_DAYS.has(lower) && !SMALL.has(lower)) {
      if (!saidIt([bare])) hits.add(bare);
    }
  }
  for (let i = 0; i + 4 <= words.length; i++) {
    const run = words.slice(i, i + 4);
    if (run.every((w) => SMALL.has(w.toLowerCase()))) continue;
    if (inFile(run) && !saidIt(run)) hits.add(run.join(" "));
  }
  return [...hits];
}
