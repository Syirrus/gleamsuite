/**
 * The anonymizer: words that must not reach the AI service are replaced by labels such as [Person 1] on the way out,
 * and put back exactly as they were on the way in. The server does this in one place for everything (`Cover`); the
 * screens use the same code to show what is hidden. `findPrivate` finds what may have to be hidden in a text.
 * See docs/design/anonymizer.md.
 */
import { FIRST_NAMES, WORDY_NAMES } from "./first-names";

export const HIDDEN_KINDS = ["person", "company", "address", "phone", "email", "account", "code", "detail"] as const;
export type HiddenKind = (typeof HIDDEN_KINDS)[number];

/** The word in a label, and what people read. */
export const HIDDEN_LABEL: Record<HiddenKind, string> = {
  person: "Person", company: "Company", address: "Address", phone: "Phone", email: "Email", account: "Account", code: "Code", detail: "Detail",
};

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
  cannot: "held back: the user's anonymizer is on, and this kind of file cannot be looked through yet",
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

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** A word as a pattern: either way of writing accents and apostrophes. */
function letters(word: string): string {
  const one = (s: string) => escape(s).replace(/['’ʼ`´]/g, "['’ʼ`´]");
  const [c, d] = [word.normalize("NFC"), word.normalize("NFD")];
  return c === d ? one(c) : `(?:${one(c)}|${one(d)})`;
}
const DIGITS: ReadonlySet<HiddenKind> = new Set(["phone", "account"]);
const digitsOf = (s: string) => s.replace(/\D/g, "");
/** The same however it is spaced, joined or written in capitals. */
const nameKey = (s: string) => s.normalize("NFC").toLowerCase().replace(/['’ʼ`´]/g, "'").replace(/[\s._\-\u2010-\u2015,]+/g, " ").trim();
/** With a capital somewhere, as in "van Dyke", or in letters that have none. */
const isCapital = (s: string) => /[\p{Lu}\p{Lo}]/u.test(s);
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

/** The parts of a name that stand for it on their own: "Maria" and "van Dyke" of Maria van Dyke. */
function partsOf(word: HiddenWord): string[] {
  if (word.kind === "company") {
    const core = word.text.replace(FIRM_END, "").trim();
    return core && core !== word.text && core.length > 2 ? [core] : [];
  }
  if (word.kind !== "person") return [];
  const words = word.text.split(/[\s,]+/).filter(Boolean);
  if (words.length < 2 || words.length > 7) return [];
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
  private readonly terms = new Map<string, Term>();
  /** By their first word, or first digit, so that a long list costs nothing where none of it stands. */
  private readonly sought = new Map<string, Sought[]>();
  /** Words in letters without spaces between them, which may begin anywhere. */
  private readonly joined: RegExp | null;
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
      const digits = digitsOf(term.text);
      if (DIGITS.has(term.word.kind) && digits.length >= 5 && !/\p{L}/u.test(term.text)) {
        if (this.terms.has(`#${digits}`)) return;
        this.terms.set(`#${digits}`, term);
        return seek(`#${digits[0]}`, `${[...digits].join(DIGIT_GAP)}(?!\\d)`, digits.length);
      }
      const key = nameKey(term.text);
      if (!key || this.terms.has(key)) return;
      this.terms.set(key, term);
      const gap = term.word.kind === "person" || term.word.kind === "company" ? GAP : "[\\s,]+";
      const source = (text: string) => text.split(/[\s,]+/).filter(Boolean).map(letters).join(gap);
      if (NO_SPACES.test(term.text)) return void joined.push(source(term.text));
      const from = term.text.search(/[\p{L}\p{N}\p{M}]/u);
      if (from < 0) return void joined.push(source(term.text));
      const bare = term.text.slice(from);
      this.terms.set(nameKey(bare), term);
      seek(runKey(/^[\p{L}\p{N}\p{M}]+/u.exec(bare)![0]), `${source(bare)}${/[\p{L}\p{N}\p{M}]$/u.test(bare) ? `(?=s?(?!${LETTER}))` : ""}`, bare.length);
    };
    // Whole names first: "Keller" of one person must not take the place of another who is only called Keller.
    for (const word of words) add({ word, text: word.text, label: `[${HIDDEN_LABEL[word.kind]} ${word.n}]`, capital: (word.kind === "person" || word.kind === "company") && !/[\s\d]/.test(word.text) && isCapital(word.text) });
    for (const word of words) for (const [i, text] of partsOf(word).entries()) add({ word, text, label: `[${HIDDEN_LABEL[word.kind]} ${word.n}${String.fromCharCode(97 + i)}]`, capital: true });
    for (const list of this.sought.values()) list.sort((a, b) => b.length - a.length);
    this.joined = joined.length ? new RegExp(joined.sort((a, b) => b.length - a.length).join("|"), "giu") : null;
  }

  /** Where the hidden words stand, from left to right, the longest first where several begin at one place. */
  private find(text: string): { at: number; end: number; term: Term }[] {
    const out: { at: number; end: number; term: Term }[] = [];
    if (!this.terms.size || !text) return out;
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
        const term = this.termOf(m[0], digits);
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

  private termOf(text: string, digits = false): Term | undefined {
    const term = this.terms.get(digits ? `#${digitsOf(text)}` : nameKey(text));
    return term && (!term.capital || isCapital(text)) ? term : undefined;
  }

  /** The label for exactly this way of writing. */
  private labelFor(term: Term, text: string): string {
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
  hits(text: string): HiddenHit[] {
    return this.find(text).map(({ at, end, term }) => ({ at, end, word: term.word, label: this.labelFor(term, text.slice(at, end)) }));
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

  /** The text as the AI service gets it. */
  cover(text: string): string {
    if (!this.terms.size || !text) return text;
    // What already looks like a label in the text would come back as somebody's name.
    let out = text.includes("[") ? text.replace(LABEL, (m) => this.another(`Word\u0000${m}`, "Word", m)) : text;
    if (/@|:\/\/|www\./i.test(out)) {
      out = out.replace(PAGE, (m) => {
        const end = /[).,;:!?\]}*_]+$/.exec(m)?.[0] ?? "";
        const address = m.slice(0, m.length - end.length);
        const term = address.includes("@") && !address.includes("/") ? this.termOf(address) : undefined;
        if (term) return this.labelFor(term, address) + end;
        return this.tells(address) ? this.another(`Link\u0000${address}`, "Link", address) + end : m;
      });
    }
    let covered = "";
    let done = 0;
    for (const { at, end, term } of this.find(out)) {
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
      out += text.slice(at, m.index) + (json ? JSON.stringify(known).slice(1, -1) : known);
      at = m.index + m[0].length;
    }
    return out + text.slice(at);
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
    const out = this.cover(text).replace(LABEL, "\ue000");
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
const BORN = /\b(?:born(?: on)?|date of birth|d\.?o\.?b\.?|birth ?da(?:y|te)|geboren(?: am)?|geb\.|geburtsdatum|née? le|date de naissance|nacid[oa] el|fecha de nacimiento|geboortedatum)\s*[:.]?\s*((?:\d{1,4}[./-]\d{1,2}[./-]\d{1,4})|(?:\d{1,2}\.? \p{L}{3,10} \d{4})|(?:\p{L}{3,10} \d{1,2}(?:st|nd|rd|th)?,? \d{4}))/giu;

const CAP = "\\p{Lu}[\\p{L}\\p{M}'’.-]*";
const STREET_EN = new RegExp(`(?<![\\p{L}\\p{N}])\\d{1,5}[a-zA-Z]?\\s(?:(?:N|S|E|W|North|South|East|West|NE|NW|SE|SW)\\.?\\s)?(?:(?:${CAP}|\\d{1,3}(?:st|nd|rd|th))\\s){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Place|Pl|Square|Sq|Terrace|Way|Highway|Hwy|Parkway|Pkwy|Circle|Close|Crescent|Row|Walk|Quay|Mews)\\b\\.?(?:,?\\s(?:Apt|Apartment|Suite|Ste|Unit|Flat|Floor|#)\\.?\\s?[\\w-]+)?(?:,\\s${CAP}(?:\\s${CAP}){0,2})?(?:,?\\s[A-Z]{2})?(?:,?\\s(?:\\d{5}(?:-\\d{4})?|[A-Z]{1,2}\\d[A-Z\\d]?\\s?\\d[A-Z]{2})\\b)?`, "gu");
const STREET_DE = new RegExp(`(?<![\\p{L}\\p{N}])(?:(?:${CAP}\\s){0,3}(?:Straße|Strasse|Str\\.|Weg|Platz|Allee|Gasse|Ring|Ufer|Damm|Chaussee)|\\p{Lu}[\\p{L}.-]*(?:straße|strasse|str\\.|weg|platz|allee|gasse|ring|ufer|damm|straat|laan|plein|gracht|kade|dijk|steeg|gatan|vägen|gata|veien|vej|gade))\\s?\\d{1,4}\\s?[a-zA-Z]?(?!\\p{L}|\\d)(?:,?\\s+(?:[A-Z]{1,2}-)?\\d{4,5}(?:\\s?[A-Z]{2}(?!\\p{L}))?\\s${CAP}(?:\\s(?:am|an der|im|bei)\\s${CAP})?)?`, "gu");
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

/** What may have to be hidden in a text, in its order and without overlap. `own` is the person's own name. */
export function findPrivate(text: string, { own = "", sureOnly = false }: { own?: string; sureOnly?: boolean } = {}): Found[] {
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
    each(BORN, "detail", false, 1);
    each(REFERENCED, "code", false, 2, (s) => digitsOf(s).length >= 3 && !/^(?:19|20)\d{2}$/.test(s));
    each(FIRM, "company", false);
    if (own.trim().length > 2) for (const h of new Cover([{ id: "", text: cleanHidden(own), kind: "person", n: 1 }]).hits(text)) add("person", false, h.at, text.slice(h.at, h.end));
    each(TITLED, "person", false, 1, (s) => !NOT_NAMES.has(s.toLowerCase()));
    each(HEADED, "person", false, 1, (s) => /^\p{Lu}/u.test(s) && !NOT_NAMES.has(s.split(/\s/)[0]!.toLowerCase()));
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
    each(MIXED, "code", false, 0, (s) => s.length >= 5 && !COMMON_CODE.test(s));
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
  /** Pages that are pictures: they are not in the text, and stay here. */
  unread?: string;
  /** The name of the person who looks, which is found by itself. */
  own: string;
  /** What is hidden now. What is surely private in the file is on it already. */
  words: HiddenWord[];
}

/** The person's anonymizer, as the screens show it. */
export interface AnonymizerState {
  /** Whose it is: their own name is found by itself, and an admin is told where models are added. */
  own: string;
  admin: boolean;
  on: boolean;
  set: AnonymizerSetting;
  /** The AI service in use is outside the network. */
  outside: boolean;
  words: HiddenWord[];
}

/** Headings of columns whose cells are about people. */
const COLUMNS: [RegExp, HiddenKind, boolean][] = [
  [/^(?:e-?mail|mail)(?: address)?$/i, "email", true],
  [/^(?:phone|tel|telephone|telefon|mobile|mobil|cell|fax|handy)(?:\s?(?:no|nr|number))?\.?$/i, "phone", true],
  [/^(?:(?:home |street |postal |billing |shipping )?address|adresse|anschrift|street|straße|adres|dirección)$/i, "address", true],
  [/^(?:iban|account|konto|ssn|social security|passport|tax id|steuer-?id|insurance|customer|client|employee|patient|member|policy|personal)(?:\s?(?:no|nr|number|nummer|id|#))?\.?$/i, "account", true],
  [/^(?:date of birth|dob|birth ?da(?:y|te)|born|geburtsdatum|geboren)$/i, "detail", false],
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

/** A suggestion the person let stand, as it is remembered: the same words are not asked about again in that file. */
/** What it probably is that somebody marked by hand. They can say otherwise. */
export function guessKind(text: string): HiddenKind {
  const whole = findPrivate(text).find((f) => f.end - f.at >= text.trim().length - 1);
  if (whole) return whole.kind;
  if (/\d/.test(text)) return "code";
  const words = text.trim().split(/\s+/);
  return words.length <= 4 && words.every((w) => /^\p{Lu}/u.test(w) || PARTICLES.has(w.toLowerCase())) ? "person" : "detail";
}

export const leftKey = (text: string): string => nameKey(text).slice(0, 80);
