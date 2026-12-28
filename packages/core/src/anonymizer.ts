/**
 * The anonymizer: words that must not reach the AI service are replaced by labels such as [Person 1] on the way out,
 * and put back exactly as they were on the way in. The server does this in one place for everything (`Cover`); the
 * screens use the same code to show what is hidden. `findPrivate` finds what may have to be hidden in a text.
 * See docs/design/anonymizer.md.
 */
import type { PdfTrouble } from "./attached";
import type { ScanProgress, Spotted } from "./scans";
import { EVERYDAY_WORDS } from "./everyday-words";
import { FIRST_NAMES, WORDY_NAMES } from "./first-names";

export const HIDDEN_KINDS = ["person", "company", "place", "address", "phone", "email", "date", "amount", "account", "host", "code", "project", "detail"] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];

/** The word in a label. */
export const HIDDEN_LABEL: Record<HiddenKind, string> = {
  person: "Person", company: "Company", place: "Place", address: "Address", phone: "Phone", email: "Email", date: "Date", amount: "Amount", account: "Account", host: "Host", code: "Code", project: "Project", detail: "Detail",
};
/** What people choose among when they say what something is. */
export const KIND_NAME: Record<HiddenKind, string> = { ...HIDDEN_LABEL, detail: "Something else" };

export interface HiddenWord {
  id: string;
  text: string;
  kind: HiddenKind;
  /** Its number among the words of its kind. Never given to another one. */
  n: number;
}

export const MAX_HIDDEN_CHARS = 300;
/** More would slow every request down, and is hardly a list a person keeps an eye on. */
export const MAX_HIDDEN_WORDS = 2_000;

/** Whether the person wants it: on, off, or by itself where the AI service is outside the network. */
export const ANONYMIZER_SETTINGS = ["auto", "on", "off"] as const;
export type AnonymizerSetting = (typeof ANONYMIZER_SETTINGS)[number];
export const anonymizerOn = (set: AnonymizerSetting | undefined, outside: boolean): boolean => (set === "on" ? true : set === "off" ? false : outside);

/** Why the anonymizer keeps a file back: nobody looked through it, it was changed since, or it cannot be looked through. */
export type HeldBack = "new" | "changed" | "cannot";
export const HELD_BACK: Record<HeldBack, string> = {
  new: "held back: the user's anonymizer is on, and they have not looked through this file yet",
  changed: "held back: the user's anonymizer is on, and this file was changed since they looked through it",
  cannot: "held back: the user's anonymizer is on, and this file cannot be looked through: it is of a kind that cannot be read, or a scan or photo and there is no AI model on their own network that can read it",
};

/** A word as it is kept: one line, without what stands around it. */
export const cleanHidden = (text: string): string =>
  text.normalize("NFC").replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").replace(/^[\s.,;:!?"“”„«»()[\]{}*_|]+|[\s,;:!?"“”„«»()[\]{}*_|]+$/g, "").trim().slice(0, MAX_HIDDEN_CHARS);

/* ---- there and back ---- */

/** Small words inside a name: "van" in Maria van Dyke. They never stand for the person on their own. */
const PARTICLES = new Set("van von de der den del della di da dos das do du la le les el al bin ibn ben af av of the zu zum zur ter ten te y e und and".split(" "));
const FIRMS = "Inc|LLC|L\\.L\\.C|Ltd|Limited|GmbH|mbH|AG|KG|KGaA|OHG|GbR|UG|SE|e\\.K|e\\.V|Corp|Corporation|Company|Co|PLC|LLP|LP|S\\.A|SA|SARL|S\\.A\\.R\\.L|SAS|SpA|S\\.p\\.A|S\\.r\\.l|Srl|B\\.V|BV|N\\.V|NV|Oy|Oyj|AB|ASA|A/S|ApS|Pty|Kft|Sp\\. z o\\.o|s\\.r\\.o|Holding|Holdings|Group";
const FIRM_END = new RegExp(`(?:[\\s,]+(?:${FIRMS}|&)\\.?)+$`, "u");
/** Letters of languages that write without spaces, where a word has no borders to go by. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u;
const LETTER = "[\\p{L}\\p{N}\\p{M}]";
/** What may stand between the parts of a name or a number. */
const GAP = "[\\s._\\-\\u2010-\\u2015]+";
const DIGIT_GAP = "[\\s()./\\-\\u2010-\\u2015]*";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** A word as a pattern: either way of writing accents and apostrophes. */
function letters(word: string): string {
  const one = (s: string) => escape(s).replace(/['’ʼ`´]/g, "['’ʼ`´]");
  const [c, d] = [word.normalize("NFC"), word.normalize("NFD")];
  return c === d ? one(c) : `(?:${one(c)}|${one(d)})`;
}
/** A word of the list as a pattern. The parts of a name may be joined by spaces, hyphens and the like. */
const patternOf = (text: string, kind: HiddenKind): string =>
  kind === "person" || kind === "company" ? text.split(/[\s,\-\u2010-\u2015]+/).filter(Boolean).map(letters).join(GAP) : text.split(/[\s,]+/).filter(Boolean).map(letters).join("[\\s,]+");
const DIGITS: ReadonlySet<HiddenKind> = new Set(["phone", "account"]);
/** What a spreadsheet may show in another way than it was typed. */
const VALUES: ReadonlySet<HiddenKind> = new Set(["date", "amount", "detail"]);
const digitsOf = (s: string) => s.replace(/\D/g, "");
/** Without the zeros in front, which a spreadsheet takes away from a number. */
const numberOf = (s: string) => digitsOf(s).replace(/^0+(?=\d{5})/, "");
/** The same however it is spaced, joined or written in capitals. */
const nameKey = (s: string) => s.normalize("NFC").toLowerCase().replace(/['’ʼ`´]/g, "'").replace(/[\s._\-\u2010-\u2015,]+/g, " ").trim();
/** With a capital somewhere, as in "van Dyke", or in letters that have none. */
const isCapital = (s: string) => /[\p{Lu}\p{Lo}]/u.test(s);
/** Without its capital a name still counts in what people type, unless it is a word that means something else: "keller", but not "mark". */
const isTypedName = (s: string) => {
  const key = nameKey(s);
  return key.length > 2 && !EVERYDAY_WORDS.has(key) && !WORDY_NAMES.has(key) && !NOT_NAMES.has(key);
};
const RUN = /[\p{L}\p{N}\p{M}]+/gu;
const runKey = (s: string) => s.normalize("NFC").toLowerCase();

interface Term {
  word: HiddenWord;
  /** As it is written on the list; what its label stands for. */
  text: string;
  label: string;
  /** Only counts with a capital: "Mark" is a person, "mark" is not. */
  capital: boolean;
}
/** A term as it is looked for from its first letter or digit on. Made into a pattern when that is met. */
interface Sought {
  source: string;
  length: number;
  pattern?: RegExp;
}

/** Other ways to write the letters of a word: "Mueller" and "Muller" for "Müller", "Gross" for "Groß". */
function spellings(text: string): string[] {
  const swap = (s: string, with_: Record<string, string>) => s.normalize("NFC").replace(/\p{L}/gu, (c) => with_[c.toLowerCase()] ?? c);
  const bare = (s: string) => swap(s, { ß: "ss", ø: "o", æ: "ae", œ: "oe", ł: "l", đ: "d", ð: "d", þ: "th" }).normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
  const out = new Set([swap(text, { ä: "ae", ö: "oe", ü: "ue", ß: "ss", ø: "oe", æ: "ae", å: "aa" }), bare(text)]);
  if (/[aou]e/i.test(text)) out.add(text.replace(/([aou])e/gi, (_, c: string) => ({ a: "ä", o: "ö", u: "ü" })[c.toLowerCase()]!));
  if (/ss/i.test(text)) out.add(text.replace(/ss/gi, "ß"));
  out.delete(text);
  return [...out];
}

const STREETS: [RegExp, string][] = [
  [/str\.(?=\s?\d)/i, "straße"], [/str\.(?=\s?\d)/i, "strasse"], [/str(?:aße|asse)(?=\s?\d)/i, "str."], [/str(?:aße|asse)(?=\s?\d)/i, "str"], [/\bStreet\b/, "St"], [/\bSt\b/, "Street"], [/\bRoad\b/, "Rd"], [/\bRd\b/, "Road"],
  [/\bAvenue\b/, "Ave"], [/\bAve\b/, "Avenue"], [/\bLane\b/, "Ln"], [/\bLn\b/, "Lane"], [/\bDrive\b/, "Dr"], [/\bDr\b/, "Drive"], [/\bBoulevard\b/, "Blvd"], [/\bBlvd\b/, "Boulevard"],
];
/** An address with its street written out, or shortened. */
const streetWays = (text: string): string[] => STREETS.flatMap(([from, to]) => (from.test(text) ? [text.replace(from, to)] : []));

const MONTHS = "January February March April May June July August September October November December".split(" ");
/** The other ways a date is written, as a spreadsheet does by itself: 12.03.1985 is shown as 1985-03-12. */
function dateWays(text: string): string[] {
  const iso = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(text);
  const own = /^(\d{1,2})([-./])(\d{1,2})[-./](\d{4})$/.exec(text);
  const [y, a, b] = iso ? [iso[1]!, Number(iso[2]), Number(iso[3])] : own ? [own[4]!, Number(own[3]), Number(own[1])] : ["", 0, 0];
  if (!y) return [];
  const two = (n: number) => String(n).padStart(2, "0");
  const ways = (m: number, d: number) =>
    m < 1 || m > 12 || d < 1 || d > 31 ? []
    : [`${y}-${two(m)}-${two(d)}`, `${two(d)}.${two(m)}.${y}`, `${d}.${m}.${y}`, `${two(d)}/${two(m)}/${y}`, `${d}/${m}/${y}`, `${two(m)}/${two(d)}/${y}`, `${m}/${d}/${y}`, `${MONTHS[m - 1]} ${d}, ${y}`, `${d} ${MONTHS[m - 1]} ${y}`, `${MONTHS[m - 1]!.slice(0, 3)} ${d}, ${y}`, `${d} ${MONTHS[m - 1]!.slice(0, 3)} ${y}`];
  // With slashes, either may be the month.
  return [...new Set([...ways(a, b), ...(own && own[2] !== "." ? ways(b, a) : [])])].filter((w) => w !== text);
}

/** The other ways an amount is written: what shows as "$5,200.00" is 5200 in a spreadsheet. */
function amountWays(text: string): string[] {
  const n = /^(?:\p{Sc}|[A-Z]{3})?\s*(\d[\d.,'’ \u00a0\u202f]*)\s*(?:\p{Sc}|[A-Z]{3})?$/u.exec(text.trim())?.[1]?.trim();
  if (!n || dateWays(text).length) return [];
  const cents = /[.,](\d{1,2})$/.exec(n);
  const whole = digitsOf(cents ? n.slice(0, cents.index) : n).replace(/^0+(?=\d)/, "");
  if (whole.length < 3 || whole.length > 15) return [];
  const rest = cents && Number(cents[1]) ? cents[1]!.padEnd(2, "0") : "";
  const ends = rest ? [rest, ...(rest.endsWith("0") ? [rest[0]!] : [])].flatMap((r) => [`.${r}`, `,${r}`]) : ["", ".00", ",00"];
  return [...new Set(["", ",", ".", "'", " "].flatMap((g) => ends.map((e) => whole.replace(/\B(?=(?:\d{3})+$)/g, g) + e)))].filter((w) => w !== n).sort((a, b) => b.length - a.length);
}

/** Codes of countries, to know a number that is written without its own. */
const COUNTRY = /^(?:1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|\d{3})/;

/* ---- text with something in between ---- */

/** A text without what stands between its letters, and where each piece of it was. */
interface View {
  text: string;
  /** Where a match lies in the text it was made from. */
  range(at: number, end: number): [number, number];
}
function viewOf(text: string, noise: RegExp, put: (m: RegExpMatchArray) => string): View | null {
  /** For each piece: where it begins here and there, and how long it was there; -1 for one that was only copied. */
  const pieces: { here: number; there: number; was: number }[] = [];
  let out = "";
  let done = 0;
  for (const m of text.matchAll(noise)) {
    if (m.index > done) {
      pieces.push({ here: out.length, there: done, was: -1 });
      out += text.slice(done, m.index);
    }
    const now = put(m);
    if (now) {
      pieces.push({ here: out.length, there: m.index, was: m[0].length });
      out += now;
    }
    done = m.index + m[0].length;
  }
  if (!pieces.length && !done) return null;
  if (done < text.length) {
    pieces.push({ here: out.length, there: done, was: -1 });
    out += text.slice(done);
  }
  const pieceAt = (i: number) => {
    let [low, high] = [0, pieces.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (pieces[mid]!.here <= i) low = mid;
      else high = mid - 1;
    }
    return pieces[low]!;
  };
  return {
    text: out,
    range(at, end) {
      const [first, last] = [pieceAt(at), pieceAt(end - 1)];
      return [first.was < 0 ? first.there + at - first.here : first.there, last.was < 0 ? last.there + end - last.here : last.there + last.was];
    },
  };
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "" };
/**
 * What may stand inside a name without being part of it: the marks of Markdown and HTML, a line break as JSON writes
 * it, a word that is divided at the end of a line, and characters nobody sees.
 */
const NOISE =
  /(?<=\p{L})[-\u2010](?:\r?\n|\\+n)[ \t]*(?=\p{Ll})|\\+u([0-9a-fA-F]{4})|\\+([nrt])|\\+(?=[^\p{L}\p{N}\s\\])|<\/?(?:strong|em|b|i|u|s|a|span|code|mark|sub|sup|font|small|del|ins)(?:\s[^<>]{0,400})?>|<br\s*\/?>|&(amp|lt|gt|quot|apos|nbsp|shy|#\d{1,6});|\[(?=[^[\]\n]{1,200}\]\([^()\s]{1,500}\))|\]\([^()\s]{1,500}\)|[*~`]+|[\u00ad\u200b-\u200f\u2060\ufeff]/gu;
const HAS_NOISE = /[\\<&*~`\u00ad\u200b-\u200f\u2060\ufeff]|\]\(|[-\u2010]\r?\n/;
const INVISIBLE = /^[\u00ad\u200b-\u200f\u2060\ufeff]$/;
const unmarked = (text: string): View | null =>
  !HAS_NOISE.test(text) ? null
  : viewOf(text, NOISE, (m) => {
      const code = m[1] ? parseInt(m[1], 16) : m[3]?.startsWith("#") ? Number(m[3].slice(1)) : 0;
      if (code) {
        const c = code <= 0x10ffff ? String.fromCodePoint(code) : "";
        return INVISIBLE.test(c) ? "" : c;
      }
      return m[2] || m[0].startsWith("<br") ? "\n" : m[3] ? (ENTITIES[m[3]] ?? "") : "";
    });
/** Words that were joined, as in the name of a file: "KellerLease2024". Not the ones that are names as they are: "McDonald". */
const JOINED = /(?<=\p{Ll})(?<!(?<!\p{L})(?:Mc|Mac|De|Di|La|Le|Van|Von|Fitz))(?=\p{Lu})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/gu;
const unjoined = (text: string): View | null => (/\p{Ll}\p{Lu}|\p{L}\p{N}|\p{N}\p{L}/u.test(text) ? viewOf(text, JOINED, () => " ") : null);

/** A match together with the other half of the marks it holds one half of: all of "harbour **project**". */
function withMarks(text: string, at: number, end: number): [number, number] {
  const inner = text.slice(at, end);
  if (((inner.match(/[*~`]+/g)?.length ?? 0) & 1) === 1) {
    const after = /^[*~`]+/.exec(text.slice(end, end + 6))?.[0].length;
    if (after) return [at, end + after];
    return [at - (/[*~`]+$/.exec(text.slice(Math.max(0, at - 6), at))?.[0].length ?? 0), end];
  }
  const open = (inner.match(/<[a-z]/g)?.length ?? 0) - (inner.match(/<br/g)?.length ?? 0) - (inner.match(/<\//g)?.length ?? 0);
  if (open > 0) end += /^(?:<\/[a-z]+>)+/.exec(text.slice(end, end + 60))?.[0].length ?? 0;
  if (open < 0) at -= /<[a-z][^<>]{0,400}>$/.exec(text.slice(Math.max(0, at - 420), at))?.[0].length ?? 0;
  return [at, end];
}
/** As it was before it was put into JSON. */
const written = (text: string) => (text.includes("\\") ? text.replace(/\\+([nrt"])/g, (_, c: string) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c) : text);

/** The parts of a name that stand for it on their own: "Maria" and "van Dyke" of Maria van Dyke. */
function partsOf(word: HiddenWord): string[] {
  if (word.kind === "company") {
    const core = word.text.replace(FIRM_END, "").trim();
    return core && core !== word.text && core.length > 2 ? [core] : [];
  }
  if (word.kind === "address") {
    // The street without the town, and the other way round.
    const each = word.text.split(",").map((p) => p.trim()).filter((p) => /\d/.test(p) && /\p{L}{3}/u.test(p));
    return each.length && each[0] !== word.text ? each : [];
  }
  if (word.kind !== "person") return [];
  const words = word.text.split(/[\s,]+/).filter(Boolean);
  if (words.length > 7) return [];
  if (words.length < 2) return /\p{L}{3,}[-\u2010]\p{L}{3,}/u.test(word.text) ? word.text.split(/[-\u2010]/).filter((p) => /^\p{Lu}[\p{L}\p{M}]{2,}$/u.test(p)) : [];
  const parts: string[] = [];
  let small: string[] = [];
  for (const w of words) {
    if (PARTICLES.has(w.toLowerCase())) {
      small.push(w);
      continue;
    }
    // An initial says too little to be found by itself.
    if (w.replace(/[^\p{L}]/gu, "").length >= 2) {
      if (small.length) parts.push([...small, w].join(" "));
      parts.push(w);
    }
    small = [];
  }
  // "Müller" of Müller-Lüdenscheidt. After the others, whose letters stay as they are.
  for (const w of words) if (/\p{L}{3,}[-\u2010]\p{L}{3,}/u.test(w)) parts.push(...w.split(/[-\u2010]/).filter((p) => /^\p{Lu}[\p{L}\p{M}]{2,}$/u.test(p)));
  return [...new Set(parts)].slice(0, 26);
}

const KIND_WORDS = [...Object.values(HIDDEN_LABEL), "Link", "Word"];
const KINDS = KIND_WORDS.join("|");
/** A label as the model writes it back, with or without the backslashes of Markdown. */
const LABEL = new RegExp(`\\\\?\\[(${KINDS})\\s(\\d{1,6})([a-z]?)(?:\\.(\\d{1,5}))?\\\\?\\]`, "gi");
const keyOf = (kind: string, n: string, part = "", way = "") => `${kind} ${Number(n)}${part}${way ? `.${Number(way)}` : ""}`.toLowerCase();
/** The end of a text that may still become a label. */
const HALF = new RegExp(`\\\\?\\[(?:(${KINDS})(?:\\s(?:\\d{1,6}(?:[a-z]?(?:\\.\\d{0,5})?\\\\?)?)?)?|[a-z]{0,7})$`, "i");
const starts = (s: string) => KIND_WORDS.some((k) => k.toLowerCase().startsWith(s.toLowerCase()));

/** Where the address of a page begins. A label inside one stays a label, or a link could carry a name out. */
const ADDRESS = /(?:[a-z][a-z0-9+.-]*:)?[\\/]{2}|\b(?:https?|ftp|wss?):|\bwww\./gi;
/** Where in a line the address begins that is still open at its end; -1 when there is none. */
function openAddress(line: string, json: boolean): number {
  let at = -1;
  for (const m of line.matchAll(ADDRESS)) {
    // The first one that is still open counts: "//" may come again inside it.
    if (at < 0 || !stillOpen(line.slice(0, m.index), at, json)) at = m.index;
  }
  return at >= 0 && stillOpen(line, at, json) ? at : -1;
}
function stillOpen(line: string, at: number, json: boolean): boolean {
  // One that was opened with < or a quote may hold spaces, up to where that is closed.
  const open = json ? "" : line[at - 1];
  const rest = line.slice(at).replace(LABEL, "x");
  if (open === "<") return !rest.includes(">");
  if (open === '"' || open === "'") return !rest.includes(open);
  return !(json ? /[\s"]/ : /\s/).test(rest);
}
/** Enough of what came before to see an address that begins over two pieces. */
const BEFORE = 16;

const PAGE = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)[^\s<>"'`|]+|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/giu;

interface Hit {
  at: number;
  end: number;
  term: Term;
}
const between = ([at, end]: [number, number]) => ({ at, end });

/** Numbers for words that are covered without being on anyone's list begin here. */
export const LOOSE_FROM = 100_001;
/** A word that was covered without asking. The answer it came back in keeps it, so it stays covered in what follows. */
export type LooseWord = Pick<HiddenWord, "text" | "kind">;
/** A word as the AI service got it: by its label. */
export type LabelledWord = Pick<HiddenWord, "text" | "kind" | "n">;

export interface HiddenHit {
  at: number;
  end: number;
  word: HiddenWord;
  /** What the AI gets instead. */
  label: string;
}

/** Replaces hidden words by labels and back. One is made for each request, and keeps the ways of writing it came across. */
export class Cover {
  /** What each label stands for. */
  private readonly texts = new Map<string, string>();
  private readonly labelled = new Map<string, HiddenWord>();
  private readonly terms = new Map<string, Term>();
  /** By their first word, or first digit, so that a long list costs nothing where none of it stands. */
  private readonly sought = new Map<string, Sought[]>();
  /** Words in letters without spaces between them, which may begin anywhere. */
  private readonly joined: RegExp | null;
  private readonly returned = new Set<string>();
  /** Everything that is looked for, in the order of the alphabet, to know the beginning of a word that was cut off. */
  private readonly keys: string[];
  /** Ways of writing that differ from the list, and addresses of pages, by their exact text. */
  private readonly ways = new Map<string, string>();
  private readonly counts = new Map<string, number>();

  constructor(readonly words: readonly HiddenWord[]) {
    const joined: string[] = [];
    const seek = (first: string, source: string, length: number) => {
      const list = this.sought.get(first);
      if (list) list.push({ source, length });
      else this.sought.set(first, [{ source, length }]);
    };
    const add = (term: Term) => {
      this.texts.set(term.label.slice(1, -1).toLowerCase(), term.text);
      this.labelled.set(term.label.slice(1, -1).toLowerCase(), term.word);
      const digits = numberOf(term.text);
      if (DIGITS.has(term.word.kind) && digits.length >= 5 && !/\p{L}/u.test(term.text)) {
        const abroad = /^\s*(?:\+|00)/.test(term.text) ? COUNTRY.exec(digits)?.[0].length : 0;
        for (const own of [digits, ...(abroad && digits.length - abroad >= 7 ? [digits.slice(abroad)] : [])]) {
          if (this.terms.has(`#${own}`)) continue;
          this.terms.set(`#${own}`, term);
          const source = `${[...own].join(DIGIT_GAP)}(?!\\d)`;
          seek(`#${own[0]}`, source, own.length);
          // With its zeros in front, and the way a spreadsheet shows a number.
          seek("#0", `0(?:${DIGIT_GAP}0)*${DIGIT_GAP}${source}`, own.length + 1);
          seek(`#${own[0]}`, `${own.replace(/\B(?=(?:\d{3})+$)/g, "[,'’]")}(?!\\d)`, own.length);
        }
        return;
      }
      const key = nameKey(term.text);
      if (!key || this.terms.has(key)) return;
      this.terms.set(key, term);
      const source = (text: string) => patternOf(text, term.word.kind);
      if (NO_SPACES.test(term.text)) return void joined.push(source(term.text));
      const from = term.text.search(/[\p{L}\p{N}\p{M}]/u);
      if (from < 0) return void joined.push(source(term.text));
      const bare = term.text.slice(from);
      this.terms.set(nameKey(bare), term);
      seek(runKey(/^[\p{L}\p{N}\p{M}]+/u.exec(bare)![0]), `${source(bare)}${/[\p{L}\p{N}\p{M}]$/u.test(bare) ? `(?=s?(?!${LETTER}))` : ""}`, bare.length);
    };
    /** What stands for the same without a label of its own; never in the place of a word of the list. */
    const alike = (term: Term) => {
      if (VALUES.has(term.word.kind)) for (const text of [...dateWays(term.text), ...amountWays(term.text)]) more.push({ term, text, capital: false });
      if (!/\p{L}/u.test(term.text) || NO_SPACES.test(term.text) || term.word.kind === "email" || term.word.kind === "code") return;
      const others = term.text.length > 2 ? spellings(term.text) : [];
      if (term.word.kind === "address") for (const text of [term.text, ...others]) others.push(...streetWays(text));
      for (const text of others) more.push({ term, text, capital: term.capital });
      if ((term.word.kind !== "person" && term.word.kind !== "company") || term.capital) return;
      // "@mariakeller", "keller-maria.pdf" and the like.
      for (const text of [term.text, ...others]) {
        const each = text.split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);
        if (each.length < 2 || each.join("").length < 6) continue;
        more.push({ term, text: each.join(""), capital: false });
        if (each.length === 2 && term.word.kind === "person") for (const with_ of ["", " "]) more.push({ term, text: `${each[1]}${with_}${each[0]}`, capital: false });
      }
    };
    const more: { term: Term; text: string; capital: boolean }[] = [];
    // Whole names first: "Keller" of one person must not take the place of another who is only called Keller.
    for (const word of words) add({ word, text: word.text, label: `[${HIDDEN_LABEL[word.kind]} ${word.n}]`, capital: (word.kind === "person" || word.kind === "company") && !/[\s\d]/.test(word.text) && isCapital(word.text) });
    for (const word of words) for (const [i, text] of partsOf(word).entries()) add({ word, text, label: `[${HIDDEN_LABEL[word.kind]} ${word.n}${String.fromCharCode(97 + i)}]`, capital: true });
    for (const term of [...new Set(this.terms.values())]) alike(term);
    for (const { term, text, capital } of more) {
      const key = nameKey(text);
      const first = /^[\p{L}\p{N}\p{M}]+/u.exec(text)?.[0];
      const known = key ? this.terms.get(key) : undefined;
      // "5,200.00" and "5.200,00" are one to look up, but two to look for.
      if (!key || !first || (known && known.label !== term.label)) continue;
      if (!known) this.terms.set(key, { ...term, capital });
      seek(runKey(first), `${patternOf(text, term.word.kind)}(?=s?(?!${LETTER}))`, text.length);
    }
    this.keys = [...this.terms.keys()].sort();
    for (const list of this.sought.values()) list.sort((a, b) => b.length - a.length);
    this.joined = joined.length ? new RegExp(joined.sort((a, b) => b.length - a.length).join("|"), "giu") : null;
  }

  /** Where the hidden words stand, from left to right, also with something in between, joined, or cut off. */
  private find(text: string, typed: boolean): Hit[] {
    if (!this.terms.size || !text) return [];
    const all = this.scan(text, typed);
    const plain = unmarked(text);
    if (plain) for (const h of this.scan(plain.text, typed)) all.push({ ...h, ...between(withMarks(text, ...plain.range(h.at, h.end))) });
    const apart = unjoined(plain?.text ?? text);
    if (apart) {
      for (const h of this.scan(apart.text, typed)) {
        const [at, end] = apart.range(h.at, h.end);
        all.push({ ...h, ...between(plain ? withMarks(text, ...plain.range(at, end)) : [at, end]) });
      }
    }
    if (text.includes("…")) all.push(...this.cutOff(text));
    all.sort((a, b) => a.at - b.at || b.end - a.end);
    const out: Hit[] = [];
    for (const h of all) {
      const last = out.at(-1);
      if (!last || h.at >= last.end) out.push(h);
      else if (h.end > last.end) {
        // Two that overlap go together, so that no piece of either is left.
        if (h.end - h.at > last.end - last.at) last.term = h.term;
        last.end = h.end;
      }
    }
    return out;
  }

  /** The beginnings of hidden words before "…", where a text was shortened in the middle of one. */
  private cutOff(text: string): Hit[] {
    const out: Hit[] = [];
    for (let dots = text.indexOf("…"); dots >= 0; dots = text.indexOf("…", dots + 1)) {
      const from = Math.max(0, dots - MAX_HIDDEN_CHARS);
      const before = text.slice(from, dots).replace(/\\+[nrt]|[*~`]/g, (m) => " ".repeat(m.length));
      if (/\s$/.test(before)) continue;
      for (const run of before.matchAll(RUN)) {
        // Most words begin nothing that is hidden; no more is worked out for those.
        if (!/^\d/.test(run[0]) && !this.beginning(runKey(run[0]))) continue;
        const piece = before.slice(run.index);
        const digits = numberOf(piece);
        const key = /^[\d\s()./\-\u2010-\u2015]+$/.test(piece) && digits.length >= 5 ? `#${digits}` : nameKey(piece);
        if (key.length < 4) break;
        const term = this.beginning(key);
        if (!term || ((term.word.kind === "person" || term.word.kind === "company") && !/[\s\d]/.test(key) && !isCapital(piece))) continue;
        out.push({ at: from + run.index, end: dots, term });
        break;
      }
    }
    return out;
  }
  private beginning(key: string): Term | undefined {
    let [low, high] = [0, this.keys.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.keys[mid]! < key) low = mid + 1;
      else high = mid;
    }
    return this.keys[low]?.startsWith(key) ? this.terms.get(this.keys[low]!) : undefined;
  }

  /** Where they stand just as they are written, the longest first where several begin at one place. */
  private scan(text: string, typed: boolean): Hit[] {
    const out: Hit[] = [];
    let end = 0;
    const from = (key: string, start: number): boolean => {
      for (const s of this.sought.get(key) ?? []) {
        s.pattern ??= new RegExp(s.source, "iuy");
        s.pattern.lastIndex = start;
        const m = s.pattern.exec(text);
        if (!m) continue;
        let at = start;
        const digits = key[0] === "#";
        if (digits) while (at > end && /[+(]/.test(text[at - 1]!)) at--;
        const term = this.termOf(m[0], digits, typed);
        if (!term) continue;
        // Only what belongs to the number as it is on the list: "(" may as well open a remark.
        while (at < start && !term.text.startsWith(text.slice(at, start))) at++;
        end = start + m[0].length;
        out.push({ at, end, term });
        return true;
      }
      return false;
    };
    if (this.sought.size) {
      for (const run of text.matchAll(RUN)) {
        if (run.index < end) continue;
        const key = runKey(run[0]);
        if (from(key, run.index)) continue;
        // "Müllers": the word with an ending.
        if (key.endsWith("s") && from(key.slice(0, -1), run.index)) continue;
        if (/^\d/.test(key)) from(`#${key[0]}`, run.index);
      }
    }
    if (this.joined) {
      for (const m of text.matchAll(this.joined)) {
        const term = this.termOf(m[0]);
        if (term && !out.some((o) => m.index < o.end && o.at < m.index + m[0].length)) out.push({ at: m.index, end: m.index + m[0].length, term });
      }
      out.sort((a, b) => a.at - b.at);
    }
    return out;
  }

  private termOf(text: string, digits = false, typed = false): Term | undefined {
    const term = this.terms.get(digits ? `#${numberOf(text)}` : nameKey(text));
    return term && (!term.capital || isCapital(text) || (typed && isTypedName(text))) ? term : undefined;
  }

  /** The label for exactly this way of writing. */
  /** The words that a label was put in the place of. */
  private readonly went = new Set<HiddenWord>();
  private readonly told = new Set<HiddenWord>();
  private note(word: HiddenWord): void {
    if (this.told.has(word)) return;
    this.told.add(word);
    this.went.add(word);
  }

  private labelFor(term: Term, raw: string): string {
    const text = written(raw);
    if (text === term.text) return term.label;
    const bare = term.label.slice(1, -1);
    return this.another(`${bare}\u0000${text}`, bare, text);
  }
  private another(key: string, bare: string, text: string): string {
    const known = this.ways.get(key);
    if (known) return known;
    const way = (this.counts.get(bare) ?? 0) + 1;
    this.counts.set(bare, way);
    const label = bare === "Link" || bare === "Word" ? `[${bare} ${way}]` : `[${bare}.${way}]`;
    this.ways.set(key, label);
    this.texts.set(label.slice(1, -1).toLowerCase(), text);
    return label;
  }

  /** The hidden words in a text, in their order. Addresses of pages are left out: they are covered as a whole. */
  hits(text: string, typed = false): HiddenHit[] {
    return this.find(text, typed).map(({ at, end, term }) => ({ at, end, word: term.word, label: this.labelFor(term, text.slice(at, end)) }));
  }

  /** Whether part of a name would still go out: "Mario Keller" while only "Mario" is hidden. */
  halfHidden(name: string): boolean {
    let rest = name;
    for (const h of this.hits(name).reverse()) rest = `${rest.slice(0, h.at)} ${rest.slice(h.end)}`;
    return rest !== name && rest.split(/\s+/).some((w) => /^\p{Lu}[\p{L}'’-]+/u.test(w) && !NOT_NAMES.has(w.toLowerCase()) && !/^(?:jr|sr|mr|mrs|ms|dr|prof|herr|frau)\b/i.test(w));
  }

  /** Whether an address of a page or for mail gives a hidden word away, however it is joined. */
  private tells(address: string): boolean {
    let plain = address;
    try {
      plain = decodeURIComponent(address);
    } catch {
      /* not encoded, or badly */
    }
    const loose = ` ${plain.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
    const tight = loose.replace(/ /g, "");
    return this.words.some((w) => {
      const flat = w.text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (!flat) return false;
      if (loose.includes(` ${flat} `)) return true;
      const whole = flat.replace(/ /g, "");
      if (whole.length >= 6 && tight.includes(whole)) return true;
      const last = partsOf(w).at(-1)?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      return !!last && last.length >= 4 && (loose.includes(` ${last} `) || new RegExp(`(?:^|[^\\p{L}])\\p{L}?${escape(last)}(?:[^\\p{L}]|$)`, "u").test(loose));
    });
  }

  /** The text as the AI service gets it. `aside`: what is hidden in it is only worth telling once the model uses it. */
  cover(text: string, typed = false, aside = false): string {
    if (!this.terms.size || !text) return text;
    // What already looks like a label in the text would come back as somebody's name.
    let out = text.includes("[") ? text.replace(LABEL, (m) => this.another(`Word\u0000${m}`, "Word", m)) : text;
    if (/@|:\/\/|www\./i.test(out)) {
      out = out.replace(PAGE, (m) => {
        const end = /[).,;:!?\]}*_]+$/.exec(m)?.[0] ?? "";
        const address = m.slice(0, m.length - end.length);
        const term = address.includes("@") && !address.includes("/") ? this.termOf(address) : undefined;
        if (term) {
          if (!aside) this.note(term.word);
          return this.labelFor(term, address) + end;
        }
        return this.tells(address) ? this.another(`Link\u0000${address}`, "Link", address) + end : m;
      });
    }
    let covered = "";
    let done = 0;
    for (const { at, end, term } of this.find(out, typed)) {
      if (!aside) this.note(term.word);
      covered += out.slice(done, at) + this.labelFor(term, out.slice(at, end));
      done = end;
    }
    return covered + out.slice(done);
  }

  /** The text with the real words back in it. `json`: it is part of a JSON text, so they are written as in one. */
  uncover(text: string, json = false): string {
    return this.back(text, 0, json);
  }
  private back(text: string, from: number, json: boolean): string {
    if (!this.texts.size || text.indexOf("[", from) < 0) return text.slice(from);
    let out = "";
    let at = from;
    // Up to here no address is open.
    let clear = 0;
    for (const m of text.matchAll(LABEL)) {
      if (m.index < from) continue;
      const known = this.texts.get(keyOf(m[1]!, m[2]!, m[3], m[4])) ?? (m[4] ? this.texts.get(keyOf(m[1]!, m[2]!, m[3])) : undefined);
      if (known === undefined) continue;
      const before = text.slice(clear, m.index);
      const line = before.lastIndexOf("\n") + 1;
      if (openAddress(before.slice(line), json) >= 0) {
        clear += line;
        continue;
      }
      clear = m.index;
      const word = this.labelled.get(keyOf(m[1]!, m[2]!));
      if (word) this.note(word);
      if (Number(m[2]) >= LOOSE_FROM) this.returned.add(keyOf(m[1]!, m[2]!));
      out += text.slice(at, m.index) + (json ? JSON.stringify(known).slice(1, -1) : known);
      at = m.index + m[0].length;
    }
    return out + text.slice(at);
  }

  /** The words that went to the AI service as labels since this was asked last, in the order they came up. */
  takeWent(): LabelledWord[] {
    const out = [...this.went].map(({ text, kind, n }) => ({ text, kind, n }));
    this.went.clear();
    return out;
  }

  /** The words that are on no list and came back in what the model wrote, each of them once. */
  takeLoose(): LooseWord[] {
    if (!this.returned.size) return [];
    const out = this.words.filter((w) => this.returned.has(keyOf(HIDDEN_LABEL[w.kind], String(w.n)))).map(({ text, kind }) => ({ text, kind }));
    this.returned.clear();
    return out;
  }

  /** Puts the words back in everything the model hands to a tool. */
  deep<T>(value: T): T {
    if (typeof value === "string") return this.uncover(value) as T;
    if (Array.isArray(value)) return value.map((v) => this.deep(v)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.uncover(k), this.deep(v)])) as T;
    return value;
  }

  /** For what goes out to the web: without the hidden words, and without labels, which would mean nothing there. */
  strip(text: string): string {
    const out = this.cover(text, true).replace(LABEL, "\ue000");
    return out.includes("\ue000") ? out.replace(/["“”'‘’(]*\ue000(?:['’]s?\b)?["“”'‘’)]*/g, " ").replace(/\s+([,.;:?!])/g, "$1").replace(/\s+/g, " ").replace(/^[\s,.;:&-]+|[\s,;:&-]+$/g, "").trim() : text;
  }
  /** The same for everything the model hands to a tool that goes out to the web. A link of the text it may open as it is. */
  deepStrip<T>(value: T): T {
    if (typeof value === "string") {
      const link = /^\s*\[(Link) (\d{1,6})\]\s*$/i.exec(value);
      return ((link && this.texts.get(keyOf(link[1]!, link[2]!))) || this.strip(value)) as T;
    }
    if (Array.isArray(value)) return value.map((v) => this.deepStrip(v)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.deepStrip(v)])) as T;
    return value;
  }

  /** Puts words back in a text that arrives in pieces. Half a label is held back until the rest is there. */
  stream(json = false): { push: (piece: string) => string; end: () => string } {
    // The end of what went out, as the model wrote it: from where an address is open, to tell whether a label stands in one.
    let last = "";
    let held = "";
    const pass = (piece: string) => {
      const raw = last + piece;
      const out = this.back(raw, last.length, json);
      const line = raw.slice(raw.lastIndexOf("\n") + 1);
      const open = openAddress(line, json);
      last = open < 0 ? line.slice(-BEFORE) : line.slice(Math.max(0, open - 1));
      return out;
    };
    return {
      push: (piece) => {
        const all = held + piece;
        const half = HALF.exec(all);
        const cut = half && (half[1] || starts(half[0].replace(/^\\?\[/, ""))) ? half.index : /\\$/.test(all) ? all.length - 1 : all.length;
        held = all.slice(cut);
        return cut ? pass(all.slice(0, cut)) : "";
      },
      end: () => {
        const rest = held;
        held = "";
        return rest ? pass(rest) : "";
      },
    };
  }
}

/** What the model is told about the labels. */
export const ANONYMIZER_NOTE = `Names and other private words in this conversation are replaced by labels in square brackets, such as [Person 1], [Company 2] or [Address 1]. The app puts the real words back before the user reads your answer and before a tool runs, so everything works as if you had written them.
- Write a label exactly as it stands, with its brackets, wherever you mean what it stands for: in answers, in tool calls and in text for a file. Add endings outside of it: [Person 1]'s.
- [Person 1a] and [Person 1b] are parts of the name [Person 1], such as the first and the last name. [Person 1.1] is the same name written in another way, such as in capitals. [Link 1] is the address of a page or for mail.
- Never make up a label, and never guess or ask what one stands for. Do not mention the labels: to the user they are the names themselves.
- Labels do not work on the web. Search for the subject without them.`;

/* ---- finding what may have to be hidden ---- */

export interface Found {
  at: number;
  end: number;
  text: string;
  kind: HiddenKind;
  /** Surely private, such as a phone number: hidden without asking. The others are for the person to decide. */
  sure: boolean;
}

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;
const CARD = /(?<![\d.,-])[2-6]\d{3}(?:[ -]?\d{3,6}){2,4}(?![\d.,-]?\d)/g;
const SSN = /(?<![\d-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g;
const SECRET = /\b(?:sk|pk|rk|ghp|gho|ghs|glpat|xox[abps]|AKIA)[-_]?[A-Za-z0-9_-]{16,}\b/g;
const PASSWORD = /\b(?:password|passwort|passcode|kennwort|mot de passe|contraseña|wachtwoord)\s*(?:is|ist|=|:)\s*(\S{4,60})/giu;
const PHONES = [
  /(?<![\p{L}\p{N}+])(?:\+|00)[1-9]\d{0,2}[\s()./-]*\d(?:[\s()./-]{0,3}\d){5,12}(?!\d)/gu,
  /(?<![\p{L}\p{N}.,/-])(?:1[\s.-])?\(?[2-9]\d{2}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d-])/gu,
  /(?<![\p{L}\p{N}.,/-])\(?0[1-9]\d{1,4}\)?[\s/-]\d(?:[\s-]?\d){4,9}(?![\d.,-]?\d)/gu,
  /(?<=\b(?:tel|telephone|telefon|phone|mobile|mobil|cell|handy|fax|téléphone|teléfono|telefoon)\b\.?(?:\s*(?:no|nr|number))?\.?\s*[:.]?\s*)[+(]?\d(?:[\s()./-]{0,3}\d){5,14}(?!\d)/giu,
];
/** Numbers a word before them gives away. The first group identifies a person; the second a matter or a paper. */
const NUMBERED = /\b(account|acct|konto(?:nummer)?|kontonr|customer|kunden(?:nummer|nr)?|client|member(?:ship)?|mitglied(?:snummer)?|policy|police|passport|reisepass(?:nummer)?|driver'?s licen[cs]e|licen[cs]e|führerschein(?:nummer)?|tax(?:payer)?(?: id)?|steuer(?:-?id|nummer)|ssn|social security|sozialversicherung(?:snummer)?|insurance|versicherung(?:snummer|snr)?|patient(?:en)?(?:nummer|nr)?|personal(?:nummer|nr)|personnel|employee|national id|id card|ausweis(?:nummer)?|bsn|nif|dni|siret|vat|ust-?id)\b[\s.:#-]*(?:no|nr|number|nummer|num|id|n°)?[\s.:#°-]*((?=[A-Z0-9/. -]*\d)[A-Z0-9](?:[A-Z0-9/-]| (?=\d)){3,24})(?![\p{L}\p{N}])/giu;
const REFERENCED = /\b(case|file|docket|matter|aktenzeichen|az|reference|ref|referenz|invoice|rechnung(?:snummer|snr)?|order|bestell(?:nummer|nr)|contract|vertrag(?:snummer|snr)?|claim|ticket|project|projekt|serial|vin|dossier)\b[\s.:#-]*(?:no|nr|number|nummer|id|n°)?[\s.:#°-]*((?=[A-Z0-9/.-]*\d)[A-Z0-9][A-Z0-9/.-]{3,29})(?![\p{L}\p{N}])/giu;
const IPV4 = /(?<![\d.])(?<!(?:Chrome|Chromium|CriOS|Edge?|EdgA|OPR|Version|Safari|Browser|Vivaldi)\/)(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?!\.?\d)/g;
/** The machine itself, no address at all, netmasks, and name servers that everybody uses. */
const EVERYONES_IP = /^(?:127\.|0\.|255\.|169\.254\.169\.254$|1\.1\.1\.1$|1\.0\.0\.1$|8\.8\.[84]\.[84]$|9\.9\.9\.9$)/;
const IPV6 = /(?<![\w:.])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:.])(?=[0-9a-f:]*\d)(?:[0-9a-f]{1,4}:){0,6}(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}(?![\w:])/gi;
const MAC = /(?<![\w:-])(?:[0-9a-f]{2}([:-]))(?:[0-9a-f]{2}\1){4}[0-9a-f]{2}(?![\w:-])/gi;
/** Names that only mean something inside a network: "nas.local", "db-1.internal", "laptop.tail1234.ts.net". */
const INSIDE = /(?<![\w.-])(?<!(?:^|[^/])\/)(?!(?:localhost|jail|fail2ban)\.)(?:[a-z0-9_](?:[\w-]*[a-z0-9])?\.)+(?:local|localdomain|internal|intranet|lan|corp|home\.arpa|ts\.net)(?![\w-]|\.\w)/gi;
/** A line of a private key, or a long token: 40 characters and more, with capitals, small letters and digits. */
const LONG_KEY = /(?<![A-Za-z0-9+/_-])(?=[A-Za-z0-9+/_-]*[a-z])(?=[A-Za-z0-9+/_-]*[A-Z])(?=[A-Za-z0-9+/_-]*\d)(?![A-Za-z0-9+/_-]*\/[a-z]+[/.])[A-Za-z0-9+/_-]{40,300}={0,2}(?![A-Za-z0-9+/_-])/g;
/** In what a server says, every name of a site may tell whose server it is. Endings that are those of files as well are left out. */
const SITE = /(?<![\w.@-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|dev|app|cloud|info|biz|online|site|store|shop|tech|xyz|me|tv|eu|gov|edu|agency|digital|studio|systems|solutions|services|software|company|group|team|network|host|website|space|blog|news|live|world|life|today|media|design|consulting|email|health|care|law|legal|bank|finance|berlin|hamburg|koeln|cologne|bayern|wien|swiss|london|paris|amsterdam|nyc|de|at|ch|fr|nl|be|lu|uk|ie|es|pt|it|dk|se|no|fi|pl|cz|sk|hu|ro|bg|gr|hr|si|rs|ee|lv|lt|ua|tr|us|ca|mx|br|ar|cl|co|pe|au|nz|jp|kr|cn|hk|tw|sg|th|vn|id|ph|za|ng|ke|eg|il|ae|sa|ir|pk)(?![\w-]|\.\w)/gi;
/** Sites that everybody's servers talk to, and that say nothing about whose this is. */
const EVERYONES_SITE = /(?:^|\.)(?:ubuntu|debian|canonical|launchpad|centos|fedoraproject|redhat|rockylinux|almalinux|alpinelinux|archlinux|kernel|gnu|docker|ghcr|quay|gcr|github|githubusercontent|gitlab|npmjs|pypi|pythonhosted|python|rubygems|golang|rust-lang|nodejs|nodesource|php|sury|composer|packagist|wordpress|nginx|apache|caddyserver|traefik|haproxy|postgresql|mysql|mariadb|mongodb|redis|elastic|letsencrypt|sectigo|digicert|zerossl|cloudflare|cloudfront|amazonaws|googleapis|gstatic|google|googlebot|googleusercontent|bing|msn|microsoft|azure|duckduckgo|yandex|baidu|apple|semrush|ahrefs|mj12bot|openai|anthropic|facebook|w3|ietf|iana|icann|openssl|openssh|systemd|freedesktop|debian-security|digitalocean|hetzner|linode|vultr|ovh|tailscale|grafana|prometheus|example)\.(?:com|org|net|io|dev|app|cloud|de|ru|fr|eu|me|ai|co)$/i;
/** The name of the machine, as each line of its log begins with it: "Dec 22 10:11:12 web-1 sshd[41]:". */
const LOG_HOST = /^(?:\p{L}{3}\s+\d{1,2} \d\d:\d\d:\d\d|\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d[\d.,:+Z-]*) ([\w.-]{2,63}) [\w./()@-]{1,80}(?:\[\d+\])?:/gmu;
/** Who signs in on a server. */
const LOGINS = [
  /(?<=(?:^|[\s"'=:(])\/(?:home|Users)\/)([a-z_][\w.-]{1,31})(?=[/\s"':,)]|$)/gim,
  /\b(?:accepted|failed|postponed) [\w/-]+ for (?:invalid user )?([\w.@-]{2,32})(?= from\b)/gi,
  /\b(?:session (?:opened|closed) for user|(?:invalid|authenticating|new|to|by) user|removed session \S+ of user|sudo:)\s+([a-z_][\w.-]{1,31})\b/gi,
  /\b(?:user|logname|ruser)=([a-z_][\w.-]{1,31})\b/gi,
];
/** Accounts that nearly every server has, or that strangers try everywhere. */
const EVERYONES_LOGIN = new Set(
  "root admin administrator ubuntu debian centos fedora ec2-user opc user users guest test tester deploy deployer git docker nginx apache apache2 httpd caddy www www-data http postgres mysql mariadb mongodb mongo redis elasticsearch rabbitmq nobody daemon bin sys sync mail postfix dovecot news uucp proxy backup list irc gnats sshd messagebus systemd systemd-network systemd-resolve systemd-timesync syslog tss uuidd landscape pollinate lxd snapd ntp chrony cron node pi vagrant oracle hadoop jenkins ftp ftpuser anonymous support service server web app dev default from with for and the in on not on failure session pam_unix".split(" "),
);
const BORN = /\b(?:born(?: on)?|date of birth|d\.?o\.?b\.?|birth ?da(?:y|te)|geboren(?: am)?|geb\.|geburtsdatum|née? le|date de naissance|nacid[oa] el|fecha de nacimiento|geboortedatum)\s*[:.]?\s*((?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4})|(?:\d{1,2}\.? \p{L}{3,10} \d{4})|(?:\p{L}{3,10} \d{1,2}(?:st|nd|rd|th)?,? \d{4}))/giu;

const CAP = "\\p{Lu}[\\p{L}\\p{M}'’.-]*";
const STREET_EN = new RegExp(`(?<![\\p{L}\\p{N}])\\d{1,5}[a-zA-Z]?\\s(?:(?:N|S|E|W|North|South|East|West|NE|NW|SE|SW)\\.?\\s)?(?:(?:${CAP}|\\d{1,3}(?:st|nd|rd|th))\\s){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Place|Pl|Square|Sq|Terrace|Way|Highway|Hwy|Parkway|Pkwy|Circle|Close|Crescent|Row|Walk|Quay|Mews)\\b\\.?(?:,?\\s(?:Apt|Apartment|Suite|Ste|Unit|Flat|Floor|#)\\.?\\s?[\\w-]+)?(?:,\\s${CAP}(?:\\s${CAP}){0,2})?(?:,?\\s[A-Z]{2})?(?:,?\\s(?:\\d{5}(?:-\\d{4})?|[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2})\\b)?`, "gu");
const STREET_DE = new RegExp(`(?<![\\p{L}\\p{N}-])(?:(?:(?:${CAP}\\s){0,3}|\\p{Lu}[\\p{L}.-]*-)(?:Straße|Strasse|Str\\.|Weg|Platz|Allee|Gasse|Ring|Ufer|Damm|Chaussee)|\\p{Lu}[\\p{L}.-]*(?:straße|strasse|str\\.|weg|platz|allee|gasse|ring|ufer|damm|straat|laan|plein|gracht|kade|dijk|steeg|gatan|vägen|gata|veien|vej|gade))\\s?\\d{1,4}\\s?[a-zA-Z]?(?!\\p{L}|\\d)(?:,?\\s+(?:[A-Z]{1,2}-)?\\d{4,5}(?:\\s?[A-Z]{2}(?!\\p{L}))?\\s${CAP}(?:\\s(?:am|an der|im|bei)\\s${CAP})?)?`, "gu");
const STREET_FR = new RegExp(`(?<![\\p{L}\\p{N}])(?:\\d{1,4}(?:\\s?(?:bis|ter))?,?\\s(?:rue|avenue|boulevard|place|quai|impasse|allée|chemin|route)|(?:Calle|Avenida|Plaza|Paseo|Via|Viale|Piazza|Corso|Rua))\\s(?:(?:de|du|des|la|le|les|del|della|di|l['’]|d['’])\\s?){0,3}${CAP}(?:\\s(?:(?:de|la|le|du)\\s)?${CAP}){0,3}(?:,?\\s\\d{1,4}(?!\\d))?(?:,?\\s\\d{5}\\s${CAP})?`, "gu");
const TOWN = new RegExp(`^\\s*(?:[A-Z]{1,2}-)?\\d{4,5}(?:\\s?[A-Z]{2})?\\s${CAP}(?:\\s${CAP}){0,2}\\s*$|^\\s*${CAP}(?:\\s${CAP}){0,2},\\s[A-Z]{2}\\s\\d{5}(?:-\\d{4})?\\s*$`, "u");
const FIRM = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${CAP}|\\p{Lu}+|\\d{1,3}[A-Z]\\p{L}*)(?:\\s(?:&|and|und|et|y)\\s|\\s|,\\s)){1,5}(?:Inc|LLC|Ltd|Limited|GmbH(?:\\s&\\sCo\\.?\\sKG)?|mbH|AG|KG|KGaA|OHG|GbR|UG|SE|Corp|Corporation|PLC|LLP|SARL|SAS|SpA|S\\.p\\.A|S\\.r\\.l|Srl|B\\.V|BV|N\\.V|Oyj?|AB|ASA|A/S|ApS|Pty|e\\.K|e\\.V|S\\.A)(?!\\p{L})\\.?`, "gu");
const TITLE = "(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Professor|Sir|Lady|Judge|Herrn?|Frau|Hr|Fr|Mme|Mlle|Monsieur|Madame|Sr|Sra|Señora?|Dhr|Mevr|Mevrouw|Sig|Signora?|Dott|Rev|Capt|Sgt|Lt)\\.?";
const NAME_WORD = "\\p{Lu}[\\p{L}\\p{M}]*(?:['’-]\\p{L}[\\p{L}\\p{M}]*)*";
const NAME_REST = `(?:\\s(?:\\p{Lu}\\.\\s)?(?:(?:van|von|de|der|den|del|della|di|da|dos|du|la|le|el|al|bin|zu|zum|ter|ten|af)\\s){0,3}${NAME_WORD})`;
const TITLED = new RegExp(`(?<![\\p{L}\\p{N}])(?:${TITLE}\\s){1,3}(${NAME_WORD}${NAME_REST}{0,3})`, "gu");
const HEADED = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:full |last |first )?names?|patient|client|tenant|landlord|lessor|lessee|employee|customer|contact(?: person)?|attn|attention|buyer|seller|applicant|witness|plaintiff|defendant|borrower|insured|beneficiary|signed(?: by)?|written by|author|assignee|manager|name des \\p{L}+|vor- und nachname|mieter(?:in)?|vermieter(?:in)?|kunde|kundin|ansprechpartner(?:in)?|patientin|mandant(?:in)?|nom|nombre|cliente|naam|klant)\\s?:\\s*(?:${TITLE}\\s){0,2}(${NAME_WORD}${NAME_REST}{0,3})`, "giu");
const LISTED = new RegExp(`(?<![\\p{L}\\p{N}'’-])(${NAME_WORD})(${NAME_REST}{0,3})`, "gu");
const MIXED = /(?<![\p{L}\p{N}/.-])(?=[A-Z0-9/-]*\d[A-Z0-9/-]*\d[A-Z0-9/-]*\d)(?=[A-Z0-9/-]*[A-Z])[A-Z0-9]+(?:[/-][A-Z0-9]+)*(?![\p{L}\p{N}/-])/gu;
/** Standards, quarters and models rather than somebody's number. */
const COMMON_CODE = /^(?:ISO|DIN|EN|IEC|IEEE|RFC|ASTM|ANSI|GDPR|COVID|MP|HTTP|UTF|USB|WPA|AES|SHA|Q[1-4]|H[12]|FY|CY|KW|RAL|IP|GPT|RTX|CO|PM|BMI|USD|EUR|CHF|GBP)[-/]?\d+(?:[-/:]\d+)*$|^\d+(?:ST|ND|RD|TH|GB|MB|TB|KB|KG|KM|MM|CM|MHZ|GHZ|KWH|MWH|W|V|A|K|M|X|D|S|PX|PT|H)$|^(?:19|20)\d{2}[-/]?(?:Q[1-4]|H[12])$/;
/** Capitalised words that follow a first name without being part of it. */
const NOT_NAMES = new Set(
  "january february march april may june july august september october november december monday tuesday wednesday thursday friday saturday sunday januar februar märz mai juni juli oktober dezember montag dienstag mittwoch donnerstag freitag samstag sonntag street avenue road lane drive court square boulevard straße strasse platz weg allee inc llc ltd gmbh corp company university college school hospital church street bank hotel airport station park river lake island county city state north south east west english french german spanish italian dutch american european i we you they he she it the this that these those and but or if when while after before because as at by for from in into of on to with is are was were will would can could should has have had do does did not no yes please thank thanks dear hello hi best kind regards sincerely ceo cfo cto coo hr it pm am der die das ein eine und oder ist sind wir sie er es ich".split(" "),
);
const MAX_FOUND = 2_000;

const mod97 = (iban: string): boolean => {
  const s = iban.replace(/\s/g, "");
  if (s.length < 15 || s.length > 34) return false;
  let rest = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) rest = Number(`${rest}${c >= "A" ? c.charCodeAt(0) - 55 : c}`) % 97;
  return rest === 1;
};
const luhn = (card: string): boolean => {
  const s = digitsOf(card);
  if (s.length < 13 || s.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[s.length - 1 - i]);
    sum += i % 2 ? (d > 4 ? d * 2 - 9 : d * 2) : d;
  }
  return sum % 10 === 0;
};

/**
 * What may have to be hidden in a text, in its order and without overlap. `own` is the person's own name. With `server`
 * the text is what a server said: names of sites and accounts count too, and what only looks private in a letter does not.
 */
export function findPrivate(text: string, { own = "", sureOnly = false, server = false }: { own?: string; sureOnly?: boolean; server?: boolean } = {}): Found[] {
  // A line break as JSON writes it is one here too, or the word after it would begin with an "n".
  if (text.includes("\\")) text = text.replace(/(\\+)([nrt])/g, (_, b: string, c: string) => `${" ".repeat(b.length)}${c === "n" ? "\n" : " "}`);
  const all: (Found & { rank: number })[] = [];
  const add = (kind: HiddenKind, sure: boolean, at: number, raw: string) => {
    if (all.length >= MAX_FOUND) return;
    // Without the spaces and commas around it, so that the mark fits the words.
    const lead = /^[\s,;:]+/.exec(raw)?.[0].length ?? 0;
    const body = raw.slice(lead).replace(/[\s,;:]+$/, "").replace(kind === "address" || kind === "company" || kind === "person" ? /(?<!\b(?:St|Ave|Rd|Str|str|Inc|Ltd|Co|Corp|Jr|Sr|e\.K|e\.V|S\.A|B\.V|N\.V|S\.p\.A|S\.r\.l|Blvd|Dr|Ln|Pl|Ct|Hwy|Sq|Pkwy))\.$/ : /\.$/, "");
    if (body.length < 2) return;
    all.push({ at: at + lead, end: at + lead + body.length, text: body, kind, sure, rank: all.length });
  };
  const each = (re: RegExp, kind: HiddenKind, sure: boolean, group = 0, fits: (s: string) => boolean = () => true) => {
    for (const m of text.matchAll(re)) {
      const s = m[group];
      if (s && fits(s)) add(kind, sure, group ? m.index + m[0].lastIndexOf(s) : m.index, s);
    }
  };
  // What comes first wins where two overlap.
  each(EMAIL, "email", true);
  each(SECRET, "code", true);
  each(PASSWORD, "code", true, 1);
  each(IBAN, "account", true, 0, mod97);
  each(CARD, "account", true, 0, luhn);
  each(SSN, "account", true);
  each(NUMBERED, "account", true, 2, (s) => digitsOf(s).length >= 3 && !/^(?:19|20)\d{2}$/.test(s));
  // "1.2.3.4" may as well be the number of a section, so in a letter the person is asked.
  const section = (s: string) => !server && s.split(".").filter((n) => n.length > 1).length < 2;
  each(IPV4, "host", true, 0, (s) => !EVERYONES_IP.test(s) && !section(s));
  if (!sureOnly) each(IPV4, "host", false, 0, (s) => !EVERYONES_IP.test(s) && section(s));
  each(IPV6, "host", true, 0, (s) => !/^(?:::1?|::ffff:?)$/i.test(s));
  each(MAC, "host", true, 0, (s) => !/^(?:00[:-]?|ff[:-]?)+$/i.test(s));
  each(INSIDE, "host", true);
  each(LONG_KEY, "code", true);
  if (server) {
    each(SITE, "host", true, 0, (s) => !EVERYONES_SITE.test(s));
    each(LOG_HOST, "host", true, 1, (s) => !/^(?:localhost|kernel|systemd)$/i.test(s));
    for (const re of LOGINS) each(re, "account", true, 1, (s) => !EVERYONES_LOGIN.has(s.toLowerCase()));
  }
  for (const re of PHONES) each(re, "phone", true, 0, (s) => digitsOf(s).length >= 7 && digitsOf(s).length <= 15 && !/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(s));
  for (const re of [STREET_EN, STREET_DE, STREET_FR]) each(re, "address", true);
  if (all.some((f) => f.kind === "address")) {
    // The town on the line below the street.
    let at = 0;
    let after = false;
    for (const row of text.split("\n")) {
      if (after && TOWN.test(row)) add("address", true, at, row);
      after = all.some((f) => f.kind === "address" && f.end >= at && f.end <= at + row.length);
      at += row.length + 1;
    }
  }
  if (!sureOnly) {
    if (!server) {
      each(BORN, "date", false, 1);
      each(REFERENCED, "code", false, 2, (s) => digitsOf(s).length >= 3 && !/^(?:19|20)\d{2}$/.test(s));
      each(FIRM, "company", false);
    }
    if (own.trim().length > 2) for (const h of new Cover([{ id: "", text: cleanHidden(own), kind: "person", n: 1 }]).hits(text)) add("person", false, h.at, text.slice(h.at, h.end));
    each(TITLED, "person", false, 1, (s) => !NOT_NAMES.has(s.toLowerCase()));
    if (!server) each(HEADED, "person", false, 1, (s) => /^\p{Lu}/u.test(s) && !NOT_NAMES.has(s.split(/\s/)[0]!.toLowerCase()));
    for (const m of text.matchAll(LISTED)) {
      // The first name may come after other capitalised words: "Yesterday Maria Keller called".
      const words = [...m[0].matchAll(/\S+/g)];
      const first = words.findIndex((w) => {
        const bare = w[0].toLowerCase();
        const known = FIRST_NAMES.has(bare) || bare.split("-").every((p) => FIRST_NAMES.has(p));
        const next = words[words.indexOf(w) + 1]?.[0];
        const before = text.slice(Math.max(0, m.index + w.index - 8), m.index + w.index);
        return known || (WORDY_NAMES.has(bare) && !!next && /^\p{Lu}/u.test(next) && !NOT_NAMES.has(next.toLowerCase()) && !/(?:^|[.!?\n]\s*|\b(?:the|a|an|this|that|our|your|der|die|das) )$/i.test(before));
      });
      if (first < 0) continue;
      let last = first;
      for (let i = first + 1; i < words.length && i <= first + 5; i++) {
        const bare = words[i]![0].toLowerCase().replace(/\.$/, "");
        if (PARTICLES.has(bare) || /^\p{L}$/u.test(bare)) continue;
        if (NOT_NAMES.has(bare)) break;
        last = i;
        if (last - first >= 3) break;
      }
      const at = words[first]!.index;
      add("person", false, m.index + at, m[0].slice(at, words[last]!.index + words[last]![0].length));
    }
    if (!server) each(MIXED, "code", false, 0, (s) => s.length >= 5 && !COMMON_CODE.test(s));
  }
  const taken: typeof all = [];
  // Surely private before likely, then the order above. A longer name wins over a shorter one inside it.
  for (const f of all.sort((a, b) => Number(b.sure) - Number(a.sure) || (a.kind === b.kind ? b.end - b.at - (a.end - a.at) : a.rank - b.rank))) {
    if (!taken.some((t) => f.at < t.end && t.at < f.end)) taken.push(f);
  }
  return taken.sort((a, b) => a.at - b.at).map(({ rank: _rank, ...f }) => f);
}

/* ---- looking through a file ---- */

/** A piece of a file as it is shown to look through: a paragraph, a heading, or a row of a table. */
export interface LookBlock {
  as: "title" | "h1" | "h2" | "h3" | "p" | "li" | "row" | "part" | "note";
  text: string;
  /** The cells of a row, in place of its text. */
  cells?: string[];
  /** It was not there, or was different, when the person looked last. */
  fresh?: boolean;
}

/** A file that was kept back. */
export interface HeldFile {
  id: string;
  name: string;
  state: HeldBack;
}

/** What the person reads when files were kept back: `look` are those they can look through. */
export function heldNote(files: readonly HeldFile[]): { text: string; look?: HeldFile[] }[] {
  const names = (list: readonly HeldFile[]) => (list.length > 3 ? `${list.length} files` : list.map((f) => `“${f.name}”`).join(", ").replace(/, ([^,]*)$/, " and $1"));
  const never = files.filter((f) => f.state === "cannot");
  const look = files.filter((f) => f.state !== "cannot");
  const were = (list: readonly HeldFile[]) => (list.length === 1 ? "was" : "were");
  return [
    ...(look.length ? [{ text: `${names(look)} ${were(look)} left out: ${look.every((f) => f.state === "changed") ? `${look.length === 1 ? "it has" : "they have"} changed since you looked` : "you have not looked through " + (look.length === 1 ? "it" : "them") + " yet"}.`, look }] : []),
    ...(never.length ? [{ text: `${names(never)} ${were(never)} left out: the anonymizer cannot cover ${never.length === 1 ? "this kind of file" : "these kinds of files"} yet.` }] : []),
  ];
}

/** What the server gives of a file to look through. */
export interface FileLook {
  id: string;
  name: string;
  kind: string;
  /** Its name first, then its text. */
  blocks: LookBlock[];
  /** Stands for exactly this text: it is said back when the person is done, so that nothing slips in meanwhile. */
  mark: string;
  state: HeldBack | "ready";
  /** What was marked before and the person let stand, as `leftKey` writes it. */
  kept: string[];
  /** For a PDF that cannot be looked through: what is wrong with it. */
  why?: PdfTrouble;
  /** Pages that are pictures: they are not in the text, and stay here. */
  unread?: string;
  /** Its pages, or the photo itself, that a model on the own network can still read, and how far that is. */
  scan?: ScanProgress;
  /** What that model named as private in it: asked about like the names that are found by their form. */
  spotted?: Spotted[];
  /** It is a photo, put into words. */
  photo?: boolean;
  /** The name of the person who looks, which is found by itself. */
  own: string;
  /** What is hidden now. What is surely private in the file is on it already. */
  words: HiddenWord[];
  files: HiddenIn[];
}

/** A file the person looked through, and which of their hidden words stand in it. */
export interface HiddenIn {
  id: string;
  name: string;
  words: string[];
}
/** What is hidden, and where it was found. */
export interface HiddenList {
  words: HiddenWord[];
  files: HiddenIn[];
}
/** The words that a file has for itself: they stand in no other one that was looked through. */
export function onlyIn(fileId: string, { words, files }: HiddenList): HiddenWord[] {
  const own = new Set(files.find((f) => f.id === fileId)?.words);
  const others = new Set(files.flatMap((f) => (f.id === fileId ? [] : f.words)));
  return words.filter((w) => own.has(w.id) && !others.has(w.id));
}

/** The person's anonymizer, as the screens show it. */
export interface AnonymizerState extends HiddenList {
  /** Whose it is: their own name is found by itself, and an admin is told where models are added. */
  own: string;
  admin: boolean;
  on: boolean;
  set: AnonymizerSetting;
  /** The AI service in use is outside the network. */
  outside: boolean;
  /** There is a model on the own network that may read scans and photos, so these can be looked through as well. */
  reads: boolean;
}

/** Headings of columns whose cells are about people. */
const COLUMNS: [RegExp, HiddenKind, boolean][] = [
  [/^(?:e-?mail|mail)(?: address)?$/i, "email", true],
  [/^(?:phone|tel|telephone|telefon|mobile|mobil|cell|fax|handy)(?:\s?(?:no|nr|number))?\.?$/i, "phone", true],
  [/^(?:(?:home |street |postal |billing |shipping )?address|adresse|anschrift|street|straße|adres|dirección)$/i, "address", true],
  [/^(?:iban|account|konto|ssn|social security|passport|tax id|steuer-?id|insurance|customer|client|employee|patient|member|policy|personal)(?:\s?(?:no|nr|number|nummer|id|#))?\.?$/i, "account", true],
  [/^(?:date of birth|dob|birth ?da(?:y|te)|born|geburtsdatum|geboren)$/i, "date", false],
  [/^(?:(?:full |first |last |middle |given |family |employee |customer |client |patient |contact |tenant |guest )?name|surname|vorname|nachname|name, vorname|employee|patient|tenant|contact(?: person)?|assignee|owner|manager|student|teacher|salesperson|mitarbeiter(?:in)?|ansprechpartner|kunde|kundin|customer|client|nom|prénom|nombre|apellidos?|naam)$/i, "person", false],
  [/^(?:company|firm|firma|supplier|vendor|lieferant|unternehmen|organi[sz]ation|employer|société|empresa|bedrijf)(?: name)?$/i, "company", false],
];

/** What stands in such a column without being anyone. */
const NOBODY = /^(?:sub-?total|total|sum|average|count|none|unknown|open|vacant|tbd|n\/?a|various|others?|yes|no|summe|gesamt|keine|unbekannt|totaal|somme)$/i;

export interface BlockFound extends Found {
  block: number;
  /** The cell of a row it stands in. */
  cell?: number;
}

/** What may have to be hidden in a file. In a table, the headings of the columns tell what the cells are. */
export function findInBlocks(blocks: readonly LookBlock[], own = ""): BlockFound[] {
  const out: BlockFound[] = [];
  // Neighbouring pieces are read together: the town stands below the street.
  let from = 0;
  const flush = (to: number) => {
    if (to <= from) return;
    const starts: number[] = [];
    let text = "";
    for (let i = from; i < to; i++) {
      starts.push(text.length);
      text += `${blocks[i]!.text}\n`;
    }
    for (const f of findPrivate(text, { own })) {
      let i = starts.findLastIndex((s) => s <= f.at);
      // Marks do not cross pieces: an address over two lines becomes two.
      for (; i < starts.length && starts[i]! < f.end; i++) {
        const piece = blocks[from + i]!.text;
        const at = Math.max(0, f.at - starts[i]!);
        const end = Math.min(f.end - starts[i]!, piece.length);
        const lead = /^\s*/.exec(piece.slice(at, end))![0].length;
        if (end - at - lead > 1) out.push({ ...f, block: from + i, at: at + lead, end, text: piece.slice(at + lead, end) });
      }
    }
  };
  let columns: ((typeof COLUMNS)[number] | undefined)[] | null = null;
  blocks.forEach((b, i) => {
    if (!b.cells) {
      columns = null;
      return;
    }
    flush(i);
    from = i + 1;
    if (!columns) {
      columns = b.cells.map((c) => COLUMNS.find(([re]) => re.test(c.trim())));
      if (columns.some(Boolean)) return;
      // Without such headings the first row is a row like the others.
    }
    b.cells.forEach((cell, c) => {
      const column = columns?.[c];
      const bare = cell.trim();
      const at = cell.indexOf(bare);
      if (column && bare.length > 1 && !NOBODY.test(bare) && bare.length <= 120 && !bare.startsWith("=")) {
        const [, kind, sure] = column;
        const fits = kind === "person" || kind === "company" ? /^\p{L}/u.test(bare) && !/\d/.test(bare) && bare.split(/\s+/).length <= 6 : kind === "account" ? /\d/.test(bare) : true;
        if (fits) {
          const firm = kind === "person" && [...bare.matchAll(FIRM)].some((m) => m[0].length >= bare.length - 1);
          // "Customer" may hold a name or a number: a name is for the person to decide.
          return void out.push({ block: i, cell: c, at, end: at + bare.length, text: bare, kind: firm ? "company" : kind, sure });
        }
        if (kind === "account" && /^\p{Lu}/u.test(bare) && bare.split(/\s+/).length <= 5) return void out.push({ block: i, cell: c, at, end: at + bare.length, text: bare, kind: [...bare.matchAll(FIRM)].length ? "company" : "person", sure: false });
      }
      for (const f of findPrivate(cell, { own })) out.push({ ...f, block: i, cell: c });
    });
  });
  flush(blocks.length);
  return out.sort((a, b) => a.block - b.block || (a.cell ?? 0) - (b.cell ?? 0) || a.at - b.at);
}

const LETTERS = /[\p{L}\p{N}]/u;
/** What was found in a file, and what a model that read it named besides, wherever it stands. Of two that overlap the longer one counts. */
export function withSpotted(blocks: readonly LookBlock[], found: readonly BlockFound[], spotted: readonly Spotted[] = []): BlockFound[] {
  if (!spotted.length) return [...found];
  const flat = (s: string) => s.replace(/\s+/g, " ").toLowerCase();
  const wanted = spotted.map((s) => {
    const all = flat(s.text).trim();
    return { ...s, at: new RegExp(s.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "giu"), all, first: all.split(" ")[0]! };
  });
  const extra: BlockFound[] = [];
  blocks.forEach((b, block) => {
    if (b.as === "part") return;
    (b.cells ?? [b.text]).forEach((text, n) => {
      const cell = b.cells ? { cell: n } : {};
      const bare = flat(text.trim());
      for (const w of wanted) {
        // Most names are not in most lines.
        for (const m of bare.includes(w.first) ? text.matchAll(w.at) : []) {
          const end = m.index + m[0].length;
          // "Ann" is not in "Annual".
          if ((LETTERS.test(m[0][0]!) && LETTERS.test(text[m.index - 1] ?? "")) || (LETTERS.test(m[0].at(-1)!) && LETTERS.test(text[end] ?? ""))) continue;
          extra.push({ block, ...cell, at: m.index, end, text: m[0], kind: w.kind, sure: false });
        }
        // An address over several lines: each line is a part of it.
        if (w.kind === "address" && bare.length > 3 && bare.length < w.all.length && w.all.includes(bare)) extra.push({ block, ...cell, at: text.indexOf(text.trim()), end: text.indexOf(text.trim()) + text.trim().length, text: text.trim(), kind: w.kind, sure: false });
      }
    });
  });
  const placed = new Map<string, BlockFound[]>();
  // What is surely private stays as it was found; of the rest the longest first.
  for (const f of [...found, ...extra].sort((a, b) => Number(b.sure) - Number(a.sure) || b.end - b.at - (a.end - a.at))) {
    const line = `${f.block} ${f.cell ?? ""}`;
    const there = placed.get(line) ?? [];
    if (!there.some((o) => f.at < o.end && o.at < f.end)) placed.set(line, [...there, f]);
  }
  return [...placed.values()].flat().sort((a, b) => a.block - b.block || (a.cell ?? 0) - (b.cell ?? 0) || a.at - b.at);
}

const MONTH = "(?:jan|feb|f[ée]v|mar|m[äa]r|apr|avr|abr|ma[iy]|mei|jun|juin|jul|juil|aug|ao[uû]|ago|se[pt]|o[ck]t|nov|de[cz]|dic|ene)\\p{L}{0,7}\\.?";
/** "14 May 2026", "May 14th", "Mai 2026". */
const DATED = new RegExp(`^(?:\\d{1,2}(?:st|nd|rd|th|\\.)? ${MONTH}(?:,? \\d{2,4})?|${MONTH} (?:\\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{4}))$`, "iu");
/** "$5,200.00", "1.234,50 €", "12 %" and, without a sign, a number written like one of them. */
const PRICED = /^[-+−]?\s?(?:(?:\p{Sc}|[A-Z]{3}\s)\s?\d[\d.,'’\s]*|\d[\d.,'’\s]*(?:\p{Sc}|\s?%|\s[A-Z]{3}|\s?(?:k|m|mio\.?|million|euros?|dollars?|pounds?))|\d{1,3}(?:[.,'’]\d{3})+(?:[.,]\d{1,2})?|\d+[.,]\d{2})$/u;

/** Words that stand in the headings and cells of tables with a capital, and are nobody's name. */
const HEADINGS = new Set(
  "actual amount annual annually asset balance bonus budget capital cash category client code cost costs date debt department description discount expense expenses fee forecast fund gross growth income inventory invoice item items launch loan loss margin market marketing monthly net number operating order orders paid payment payments payroll phase plan planned plans price prices product products profit project projects purchase quantity quarter quarterly rate region release rent report revenue salaries salary saving savings share shipping staff status stock strategy supplier supplies target task team tax taxes total type unit units vendor wage wages weekly yearly".split(" "),
);

/** What it probably is that somebody marked by hand. They can say otherwise. */
export function guessKind(text: string): HiddenKind {
  text = text.trim();
  const whole = findPrivate(text).find((f) => f.end - f.at >= text.length - 1);
  if (whole) return whole.kind;
  if (dateWays(text).length || DATED.test(text)) return "date";
  if (PRICED.test(text)) return "amount";
  if (/\d/.test(text)) return "code";
  const words = text.split(/\s+/);
  if (words.length > 4 || !words.every((w) => /^\p{Lu}/u.test(w) || PARTICLES.has(w.toLowerCase()))) return "detail";
  const known = words.map((w) => w.toLowerCase());
  // "Quarterly Revenue" is nobody, "Mark Baker" is.
  if (known.some((w, i) => FIRST_NAMES.has(w) || (WORDY_NAMES.has(w) && i < words.length - 1))) return "person";
  return known.some((w) => EVERYDAY_WORDS.has(w) || HEADINGS.has(w)) ? "detail" : "person";
}

/** A suggestion the person let stand, as it is remembered: the same words are not asked about again in that file. */
export const leftKey = (text: string): string => nameKey(text).slice(0, 80);
