import { languageOf } from "./language";
import { searchTerms as wordsOf } from "./pdf-text";

/*
 * Compares an answer with the texts it was written from, so a person can check it quickly. No model takes part: the
 * sentences are matched with passages by their words, and figures and quotes are looked up. It says whether something
 * was found, never whether it is true.
 */

/** The words of a text, with "recovery" and "recovered", or "infection" and "infected", as one. */
const searchTerms = (text: string): string[] => wordsOf(text).map((w) => w.replace(/(?<=^\p{L}{4,})(?:ions?|ed|ly|li|y|i)$/u, ""));

/** A text the answer may come from: a web page or PDF that was read, or a file. */
export interface FactSource {
  title: string;
  url?: string;
  fileId?: string;
  /** The day a page was published, when that is known. */
  date?: string;
  /** Pages of a PDF begin with a line such as [page 3]. */
  text: string;
  /** Only the search result's short description, because the page itself was not read. */
  partial?: boolean;
  /** Where the copy kept with the research opens, when the PDF itself was kept. */
  copy?: string;
  /** What the person wrote themselves: figures, names and quotes from it are not made up, but it proves nothing. */
  own?: boolean;
  /** What the person wrote as a correction. Unlike `own`, it settles what it is about: they looked into it. */
  yours?: boolean;
}

/**
 * - `found`: every figure and quote of the sentence is in a passage about the same thing
 * - `similar`: a passage about the same thing, and nothing in the sentence that can be looked up word for word
 * - `missing`: a figure or quote that is in none of the sources
 * - `none`: no passage about it
 * - `skip`: nothing to check, such as a heading or a question
 */
export type FactState = "found" | "similar" | "missing" | "none" | "skip";

export interface FactPlace {
  /** Which of the sources, counted from 0. */
  source: number;
  start: number;
  end: number;
  page?: number;
}

export interface FactLine {
  text: string;
  state: FactState;
  /** Figures and quotes as written, and whether they were found. `elsewhere`: in the sources, beside something else. */
  figures: { text: string; found: boolean; elsewhere?: boolean }[];
  /** Where to read, the best place first. */
  places: FactPlace[];
  /** The passage may say the opposite: one has a "not", or a "rare" where the other has "common". */
  opposite?: boolean;
  /** Figures that stand beside something else in the passage, and the figure that stands beside what the sentence says. */
  mixed?: { text: string; instead: string }[];
  /** The source is in this other language, so only figures could be compared and not the words around them. */
  language?: string;
  /** Nothing was found, and some sources are in this other language, whose words could not be compared. */
  unlike?: string;
  /** Words of the sentence that are in none of the sources. */
  strange?: string[];
  /** Names of people, places and organisations in the sentence that are in none of the sources. */
  names?: string[];
  /** Pages it links to that nobody read or found: such an address is easily made up. */
  links?: string[];
  /** Worth a person's look before the others. */
  look: boolean;
}

export interface FactBlock {
  kind: "heading" | "text" | "item" | "row";
  /** Indexes into the lines. */
  lines: number[];
}

export interface FactCheck {
  blocks: FactBlock[];
  lines: FactLine[];
  /** How many sentences were checked, and how many need a look. */
  checked: number;
  look: number;
}

/* ------------------------------ sentences ------------------------------ */

const ABBREVIATION = /(?:^|[\s(*_"“„])(?:\p{Lu}|e\.g|i\.e|etc|vs|dr|mr|mrs|ms|prof|st|no|nr|fig|approx|ca|al|inc|ltd|co|jr|sr|dept|est|vol|pp|p|z\.b|d\.h|bzw|usw|ggf|u\.a|max|min|abs|art|sog|env|p\.ex|sra?|srta|ej|núm)$/iu;
const MONTH = /^(?:jan|feb|mär|mar|apr|mai|may|jun|jul|aug|sep|okt|oct|nov|dez|dec)/iu;

/** Where the sentences of a text are. Line breaks always end one. */
export function sentenceRanges(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const push = (start: number, end: number) => {
    while (start < end && /\s/.test(text[start]!)) start++;
    while (end > start && /\s/.test(text[end - 1]!)) end--;
    if (end > start) out.push({ start, end });
  };
  let from = 0;
  const stop = /\n+|[.!?…]+["”’»')\]*_]*(?=\s+)|[。！？]+[」』”]*/gu;
  for (const m of text.matchAll(stop)) {
    const at = m.index;
    const end = at + m[0].length;
    if (!m[0].startsWith("\n") && !/[。！？]/u.test(m[0])) {
      const before = text.slice(Math.max(from, at - 12), at);
      const after = /^\s+(\S*)/u.exec(text.slice(end, end + 40))?.[1] ?? "";
      if (m[0] === "." && (ABBREVIATION.test(before) || (/(?:^|\s)\d{1,2}$/.test(before) && MONTH.test(after)))) continue;
      // A sentence begins with a capital, a digit or an opening mark; anything else goes on.
      if (after && !/^[\p{Lu}\p{Lo}\p{N}"“„«‘'([¿¡*_•–—-]/u.test(after)) continue;
      // So does what stands in brackets or behind a dash: You added "Ask two clinics." (at 12:23), and …
      if (/^\s+(?:\(|[–—-]\s)\s*\p{Ll}/u.test(text.slice(end, end + 40))) continue;
    }
    push(from, end);
    from = end;
  }
  push(from, text.length);
  return out;
}

/* ------------------------------ figures ------------------------------ */

interface Figure {
  /** As written, for showing. */
  text: string;
  /** What it may stand for: "1.500" is one and a half, or fifteen hundred. Empty for a name such as COVID-19. */
  values: number[];
  /** Decimals given, to accept a figure that was rounded. */
  decimals: number;
  unit?: string;
  /** Where in the text it begins. */
  at: number;
  /** "about 40" may stand for 39. */
  loose?: boolean;
  name?: string;
  /** For a length of time or an age, the days in one of what it counts: "2 weeks" has 7. */
  days?: number;
  /** It counts something that is no length of time: "two varieties". */
  things?: boolean;
}

/** What a length of time is counted in, and how many days that is. */
const SPANS: [RegExp, number][] = [
  [/^(?:seconds|secs?|sekunden?|secondes?|segundos?)$/iu, 1 / 86_400],
  [/^(?:minutes?|mins?|minuten?|minutos?)$/iu, 1 / 1440],
  [/^(?:hours?|hrs?|h|stunden?|heures?|horas?)$/iu, 1 / 24],
  [/^(?:days?|tage?n?|jours?|d[ií]as?)$/iu, 1],
  [/^(?:weeks?|wks?|wochen?|semaines?|semanas?)$/iu, 7],
  [/^(?:months?|monate?n?|mois|mes(?:es)?)$/iu, 365.25 / 12],
  [/^(?:years?|yrs?|jahre?n?|ans|années?|años?|anos?)$/iu, 365.25],
];
/** Behind a figure, also the first of two or with a word between: "3 to 4 weeks", "two or three days", "four-week", "two full days". */
const SPAN_AFTER = /^[\s\u00a0-]{0,2}(?:(?:to|or|and|bis|oder|und|à|ou|et|a|o|y|[-–—])[\s\u00a0-]{0,2}[\p{L}\p{N}.,]+[\s\u00a0-]{1,2})?(\p{L}+)/iu;
/** "a week or two": what is counted stands in front. */
const SPAN_BEFORE = /(?:^|\s)(?:an?|eine?|une?|una?) (\p{L}+) (?:or|oder|ou|o) $/iu;
/** Words that go with any length of time, whatever it is about, as searchTerms gives them. */
const TIMING = new Set("after before within about around until during over under least first next last long time every nach vor binnen etwa rund bis während über ungefähr après avant pendant environ dans durant después antes durante unos cerca hasta".split(" "));
const daysIn = (word: string | undefined): number | undefined => (word ? SPANS.find(([re]) => re.test(word))?.[1] : undefined);
/** A word right behind that is what is counted, and not one that leads on to more. */
const THING_AFTER = /^[\s\u00a0](?!(?:to|or|and|of|in|per|for|at|from|the|bis|oder|und|von|pro|für|à|ou|et|de|par|por|y|x)\s)\p{Ll}{3,}/u;
const spanOf = (text: string, at: number, end: number): Pick<Figure, "days" | "things"> => {
  const after = text.slice(end, end + 40);
  const days = daysIn(SPAN_AFTER.exec(after)?.[1]) ?? daysIn(/^[\s\u00a0]\p{Ll}+[\s\u00a0](\p{L}+)/u.exec(after)?.[1]) ?? daysIn(SPAN_BEFORE.exec(text.slice(Math.max(0, at - 24), at))?.[1]);
  return days ? { days } : THING_AFTER.test(after) ? { things: true } : {};
};

const UNITS: Record<string, string> = {
  "%": "%", percent: "%", "per cent": "%", prozent: "%", "pour cent": "%", "por ciento": "%", "per cento": "%", procent: "%",
  "$": "$", usd: "$", "us$": "$", dollar: "$", dollars: "$", "€": "€", eur: "€", euro: "€", euros: "€", "£": "£", gbp: "£", pound: "£", pounds: "£", "¥": "¥", yen: "¥",
};
const TIMES: Record<string, number> = {
  thousand: 1e3, tausend: 1e3, mille: 1e3, mil: 1e3, k: 1e3,
  million: 1e6, millions: 1e6, millionen: 1e6, millones: 1e6, mio: 1e6, mn: 1e6, m: 1e6,
  billion: 1e9, billions: 1e9, milliarde: 1e9, milliarden: 1e9, milliard: 1e9, milliards: 1e9, mrd: 1e9, bn: 1e9,
};
/** Letters that may stand right behind a figure without making it a name, as in 5mg, 1960s or 2nd. */
const SUFFIX = /^(?:%|k|m|bn|mn|mg|µg|mcg|g|kg|t|ml|cl|dl|l|mm|cm|km|nm|in|ft|yd|mi|h|hr|hrs|min|s|sec|ms|w|kw|mw|gw|wh|kwh|mwh|v|a|ma|mah|hz|khz|mhz|ghz|gb|mb|tb|kb|px|pt|x|st|nd|rd|th|er|e|ème|º|ª|°c|°f|°|am|pm|usd|eur)$/iu;
const LOOSE = /(?:about|around|roughly|approximately|approx\.?|nearly|almost|some|over|under|more than|less than|up to|at least|at most|~|≈|circa|ca\.?|etwa|rund|ungefähr|fast|über|knapp|environ|près de|presque|plus de|unos|unas|casi|alrededor de|más de|quase|cerca de|quasi)\s*[$€£¥]?$/iu;
const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  half: 0.5, twice: 2, double: 2, triple: 3,
  eins: 1, ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, zwanzig: 20, dreißig: 30,
  deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, vingt: 20,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, veinte: 20,
};

/** What a written number may mean, with either way of marking thousands and decimals. */
function readings(raw: string): { values: number[]; decimals: number } {
  const s = raw.replace(/[\s\u00a0\u202f'’]/g, "");
  const marks = s.match(/[.,]/g) ?? [];
  if (!marks.length) return { values: [Number(s)], decimals: 0 };
  const last = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  const tail = s.length - last - 1;
  const plain = Number(s.replace(/[.,]/g, ""));
  const decimal = Number(`${s.slice(0, last).replace(/[.,]/g, "")}.${s.slice(last + 1)}`);
  const kinds = new Set(marks);
  // 1,822.78 uses both marks, so the last is the decimal one; 1,234,567 repeats one, so it marks thousands.
  if (kinds.size === 2) return { values: [decimal], decimals: tail };
  if (marks.length > 1) return { values: tail === 3 ? [plain] : [decimal], decimals: 0 };
  // 1,500 and 1.500 can be either.
  return tail === 3 && last <= 3 && !/^0/.test(s) ? { values: [plain, decimal], decimals: 0 } : { values: [decimal], decimals: tail };
}

const NUMBER = /[$€£¥]?\s?\p{Nd}+(?:[\u00a0\u202f'’ ]\p{Nd}{3}(?!\p{Nd}))*(?:[.,]\p{Nd}+)*/gu;

/** "1 in 50" is one figure, and says the same as 2%. */
const ONE_IN = /(?<![\p{L}\p{N}.,])(?:1|one|an?|eine?[rsm]?|une?|un[oa]?|uma?) (?:in|out of|in every|von|aus|sur|(?:de|em) cada) $/iu;

/** The figures in a text. `words` also reads "three" as 3, which is right for a source and too eager for an answer. */
export function figuresIn(text: string, words = false): Figure[] {
  const out: Figure[] = [];
  // A date in digits is its year and day: the month is often written as a word elsewhere.
  const dates: [number, number][] = [];
  for (const m of text.matchAll(/(?<![\d.,/-])(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./](\d{1,2})[./](\d{4}))(?![\d/-])/g)) {
    dates.push([m.index, m.index + m[0].length]);
    const days = m[1] ? [Number(m[3])] : [Number(m[4]), Number(m[5])];
    out.push({ text: m[0], at: m.index, values: [Number(m[1] ?? m[6])], decimals: 0 }, { text: m[0], at: m.index, values: days, decimals: 0 });
  }
  // One third as 1/3.
  for (const m of text.matchAll(/(?<![\d.,/])([1-9])\/([2-9]|10)(?![\d/])/g)) {
    dates.push([m.index, m.index + m[0].length]);
    out.push({ text: m[0], at: m.index, values: [Number(m[1]) / Number(m[2])], decimals: 0 });
  }
  for (const m of text.matchAll(NUMBER)) {
    const lead = /^[$€£¥]?\s?/u.exec(m[0])![0];
    const at = m.index + lead.length;
    if (dates.some(([a, b]) => at >= a && at < b)) continue;
    let raw = m[0].slice(lead.length);
    const symbol = lead.trim();
    let end = at + raw.length;
    const before = text.slice(Math.max(0, at - 1), at);
    const joined = /[\p{L}\p{N}_]*[\p{L}_][-–]?$/u.exec(text.slice(Math.max(0, at - 24), at))?.[0] ?? "";
    const glued = /^[\p{L}°µ%º]+/u.exec(text.slice(end, end + 12))?.[0] ?? "";
    // B12, GPT-4, COVID-19 and 3D are names: they are looked up as they are written.
    if ((/[\p{L}_]$/u.test(before) && !symbol) || (/^[\p{Lu}\d][\p{L}\d]*[-–]$/u.test(joined) && !/^(?:Mid|Under|Over|Pre|Post|Non|Age|Until|Since)[-–]$/i.test(joined)) || (glued && !SUFFIX.test(glued))) {
      const name = `${joined}${raw}${glued}`;
      out.push({ text: name, at, values: [], decimals: 0, name: name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") });
      continue;
    }
    // "in 2024 100 people" is two numbers, not 2,024,100.
    const spaced = /^(\d{4,})[\s\u00a0\u202f]/u.exec(raw);
    if (spaced) {
      raw = spaced[1]!;
      end = at + raw.length;
    }
    const { values, decimals } = readings(raw);
    if (values.some((v) => !Number.isFinite(v))) continue;
    const after = text.slice(end, end + 24);
    const oneIn = ONE_IN.exec(text.slice(Math.max(0, at - 24), at))?.[0];
    if (oneIn && !symbol && values[0]! >= 2 && !/^(?:19|20)\d\d$/.test(raw)) {
      // The 1 in front was taken for a figure of its own.
      if (out.at(-1)?.at === at - oneIn.length) out.pop();
      out.push({ text: `${oneIn}${raw}`, at: at - oneIn.length, values, decimals, unit: "one in" });
      continue;
    }
    const times = TIMES[/^\s?(\p{L}+)/u.exec(after)?.[1]?.toLowerCase() ?? ""];
    // A bare "m" after a space is metres as often as millions; both are kept.
    const all = times ? [...values, ...values.map((v) => v * times)] : values;
    const word = /^\s?(?:\p{L}+\s)?(%|percent|per cent|prozent|pour cent|por ciento|per cento|procent|us\$|usd|eur|euros?|gbp|pounds?|dollars?|yen|[$€£¥])/iu.exec(after)?.[1];
    // The first figure of "10–17%" is a percentage too.
    const range = /^\s?(?:[-–—]|to|bis|à|a)\s?\p{Nd}+(?:[.,]\p{Nd}+)?\s?(?:%|percent|prozent)/iu.test(after);
    const unit = range ? "%" : symbol ? UNITS[symbol] : /^\s?(?:%|percent|per cent|prozent|pour cent|por ciento|per cento|procent)/iu.test(after) ? "%" : word && word !== "%" ? UNITS[word.toLowerCase()] : undefined;
    out.push({ text: `${symbol}${raw}${unit === "%" ? "%" : ""}`, at, values: [...new Set(all)], decimals, ...(unit ? { unit } : spanOf(text, at, end)), ...(LOOSE.test(text.slice(Math.max(0, at - symbol.length - 18), at - symbol.length)) ? { loose: true } : {}) });
  }
  if (words) {
    for (const m of text.toLowerCase().matchAll(/\p{L}+/gu)) {
      const v = Object.hasOwn(WORD_NUMBERS, m[0]) ? WORD_NUMBERS[m[0]] : undefined;
      if (v === undefined) continue;
      out.push({ text: m[0], at: m.index, values: [v], decimals: 0, ...spanOf(text, m.index, m.index + m[0].length) });
    }
  }
  return out;
}

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function sameFigure(said: Figure, there: Figure): boolean {
  if (said.name || there.name) return said.name === there.name;
  if (said.unit === "one in" && there.unit === "%") return there.values.some((p) => said.values.some((n) => close(100 / n, p)));
  if (said.unit === "%" && there.unit === "one in") return said.values.some((p) => there.values.some((n) => close(100 / n, p)));
  if (said.unit && there.unit && said.unit !== there.unit) return false;
  if ((said.days && there.things) || (said.things && there.days)) return false;
  // "2 weeks" is not confirmed by "two or three days", but it is by "14 days".
  if (said.days && there.days && said.days !== there.days) {
    return said.values.some((a) => there.values.some((b) => close(a * said.days!, b * there.days!)));
  }
  return said.values.some((a) =>
    there.values.some(
      (b) =>
        close(a, b) ||
        // 44.8 may be given as 45.
        (there.decimals > said.decimals && close(a, Number(b.toFixed(said.decimals)))) ||
        (!!said.loose && Math.abs(a - b) <= Math.abs(b) * 0.05),
    ),
  );
}

/* ------------------------------ the answer ------------------------------ */

interface Said {
  text: string;
  /** Pages the sentence itself links to. */
  urls: string[];
  /** Its words with links and page numbers taken out, which are not claims. */
  claim: string;
}

const LINK = /!?\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** "page 4" in brackets or behind a link says where to look and is no claim. */
const PAGE_NUMBERS = /(?<=[[(【,;]\s*)(?:pages?|pp?\.|seiten?|s\.|páginas?|págs?\.)\s*\d+(?:\s*[-–,]\s*\d+)*(?=\s*[\])】,;])|(?<=\b(?:on|its|own|see|from|and|the|that|auf|siehe|sur|en|la)\s)(?:pages?|seiten?|páginas?)\s\d{1,4}(?:\s?(?:[-–,]|and|und|et|y)\s?\d{1,4})*(?![\d.,]*\d|\s?%)/giu;

/** "Section 7 Recovery and Aftercare": where to look, as a page number is. */
const SECTION_NUMBERS = /(?<!\p{L})(?:sections?|chapters?|abschnitt|kapitel|chapitre|sección|capítulo)\s\d{1,2}(?:\.\d{1,2})*(?![\d.,]*\d|\s?%)/giu;

/** A sentence without its markup, and what it links to. */
function plain(markdown: string): Said {
  const urls: string[] = [];
  const keep = (_all: string, label: string, url: string) => {
    urls.push(url);
    return label;
  };
  const strip = (s: string) =>
    s
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/(\*\*|__|~~|`)/g, "")
      .replace(/(^|[\s(])[*_](?=\S)/g, "$1")
      .replace(/(\S)[*_](?=[\s).,;:!?]|$)/g, "$1")
      .replace(/\\([\\`*_{}[\]()#+.!|-])/g, "$1")
      .replace(/\s+/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .trim();
  // A link in brackets is where it comes from; one in the sentence is part of what is said.
  const cited = markdown.replace(/\((?:[^()[\]]*\[[^\]]*\]\([^)]*\))+[^()]*\)/g, (all) => {
    const rest = all.replace(LINK, "").replace(PAGE_NUMBERS, "").replace(/\b(?:source|see|via|from|and|quelle|siehe|und|voir|et|fuente|y)s?\b/giu, "");
    return /[\p{L}\p{N}]/u.test(rest) ? all : "";
  });
  const text = strip(markdown.replace(LINK, keep));
  const claim = strip(cited.replace(LINK, "$1"))
    .replace(/https?:\/\/\S+/g, (u) => {
      urls.push(bareUrl(u));
      return "";
    })
    .replace(PAGE_NUMBERS, "")
    .replace(SECTION_NUMBERS, "")
    .replace(/[([]\s*[\])]/g, "")
    .replace(/[[【]\d+(?:[†:,\s–-]+[^\]】]*)?[\]】]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return { text, claim, urls: [...new Set(urls)] };
}

/** An address in running text, without the punctuation after it. A bracket stays when it was opened in the address. */
const bareUrl = (u: string): string => {
  let url = u;
  for (;;) {
    const next = url.replace(/[.,;:!?'"”’»*_]+$/, "").replace(/\)$/, (all, at: number, whole: string) => (whole.slice(0, at).split("(").length > whole.slice(0, at).split(")").length ? all : ""));
    if (next === url) return url;
    url = next;
  }
};

/** Waiting for the person's yes is about the app, not about the subject. */
const ASKS_YES = /\b(?:awaits?|awaiting|(?:is|are)? ?(?:waiting for|ready for|pending)|needs?|for) your (?:approval|review|ok(?:ay)?|go-ahead)\b/iu;

/** What follows a figure that is a length of time or an age. */
const TIME_AFTER = /^[\s-]{0,2}(?:to \S+ )?(?:years?|months?|weeks?|days?|hours?|minutes?|jahre?n?|monate?n?|wochen?|tage?n?|stunden?|minuten?|ans|années?|mois|semaines?|jours?|heures?|años?|mes(?:es)?|semanas?|días?|horas?)(?!\p{L})/iu;
const isTime = (text: string, f: { at: number; text: string }) => TIME_AFTER.test(text.slice(f.at + f.text.length, f.at + f.text.length + 24));

/** How its own slides or pages look, and what is in the speaker notes. */
const HOW_IT_LOOKS = /\bspeaker notes\b|\b(?:no )?(?:overlap(?:s|ping)?|cut[- ]off text)\b|\bno (?:corrections?|changes|fixes) (?:is|are|were) needed\b|\b(?:slides?|title|text|layout) (?:looks?|fits?|reads?) (?:\p{L}+ )?(?:correct|good|fine|right|clean(?:ly)?|well)\b/iu;

/** What the assistant is about to do to the file itself. */
const ON_THE_FILE = /\b(?:I(?:['’]ll| will)|let me) (?:\p{L}+ )?(?:add|remove|delete|replace|fill|set|turn|change|update|use|keep|split|move|clear)\b[^.!?]{0,60}\b(?:slides?|deck|presentation|document|report|sheet|table|file|placeholders?|title|heading|section|layout)\b/iu;

const TALK = /^(?:(?:one|two|three|four|a few|some)(?: \p{L}+)? (?:notes?|remarks?|caveats?|corrections?|warnings?)\b|here(?:'s|’s| is| are)|below (?:is|are)|let me know|would you like|do you want|want me|if you(?:'d|’d| would) like|if you(?:'re|’re| are)|your (?:own )?(?:doctor|surgeon|lawyer|advis[eo]r)|(?:always )?(?:talk to|ask|consult) (?:a|your)|i(?:'ve| have|’ve)? (?:found|searched|looked|could(?:n't| not)|can(?:'t|not)|did(?:n't| not)|checked)|(?:please )?note that (?:\p{L}+ ){0,3}(?:vary|varies|differs?|depends?)\b|(?:(?:these|the|exact|all) )*(?:figures|numbers|rates|estimates|prices) (?:can |may |will )?(?:vary|differ)\b|(?:it|the (?:report|document|deck|presentation|table|file|spreadsheet|sheet)) covers\b|the (?:report|document|deck|presentation|table|file|spreadsheet|sheet) is (?:now )?(?:ready|proposed|drafted|waiting|prepared|set up)\b|this (?:report|document|deck|presentation|summary|table|file|spreadsheet) (?:is|was|covers|includes|gives|lists|brings|draws|compares|does)\b|diese[rs]? (?:bericht|dokument|präsentation|tabelle|zusammenfassung) (?:ist|fasst|enthält|ersetzt)\b|(?:ce|cette) (?:rapport|document|présentation|tableau|résumé) (?:est|contient|ne)\b|est[ea] (?:informe|documento|presentación|tabla|resumen) (?:es|contiene|no)\b|sources?:|references?:|quellen:|hier (?:ist|sind)|voici|aquí)/iu;

/** The assistant about itself or about what it did not find: nothing a source could confirm. */
const SELF = /\bI (?:(?:also|still|really|just|simply) )?(?:do not|don['’]t|cannot|can['’]t|could not|couldn['’]t|did not|didn['’]t|should not|shouldn['’]t|will not|won['’]t|was not able|wasn['’]t able|am not|have not|haven['’]t)\b|^(?:you(?:['’]re| are) right|sorry|my apologies|I apologi[sz]e|thank(?:s| you))|\bmy (?:(?:first|earlier|last|previous) )?(?:answer|reply|mistake|error)\b|\b(?:I(?:['’]ll| will)|let me) (?:(?:now|first|also|just|quickly) )?(?:look|search|check|read|find|see|start|go|pull|get|gather|write|make|create|put|save|draft|prepare|build|propose)\b|\b(?:in|from|during|by) (?:this|my) search\b|\b(?:deeper|further|separate) (?:web )?search\b|\b(?:slides?|changes?|edits?|rows?|sections?|paragraphs?|lines?|cells?) (?:is|are|has been|have been) (?:now |all )?(?:proposed|recorded|staged|added|in place|ready)\b|\bich (?:suche|schaue|sehe|prüfe|lese) (?:\p{L}+ ){0,3}nach\b|\bich (?:kann|konnte|habe) (?:\p{L}+ ){0,3}(?:nicht|kein)|\bje n['’]ai pas\b|\bno (?:pude|puedo|he) (?:encontrar|encontrado)\b/iu;

/** The assistant about its own earlier wording. A figure or a quote beside it is still looked up. */
const ON_ITS_WORDING =
  /\bmy (?:own )?(?:\p{L}+ )?(?:framing|wording|phrasing|sentence|claim|statement|summary|bullet points?|points?)\b|\b(?:that|this|the) (?:\p{L}+ )?(?:sentence|wording|phrasing) (?:was |is )?(?:too |slightly |somewhat )?(?:overstate[sd]?|understate[sd]?|overconfident|confident|strong|broad|vague|imprecise|inaccurate|went too far)\b|\bI (?:\p{L}+ )?(?:overstated|understated|dropped|left out|glossed over|misread|mixed up|conflated|exaggerated)\b|\bwhat I (?:wrote|said|claimed)\b|\bnot from (?:a|any) source\b/iu;
/** "A more accurate version would be: …" The quotation marks hold its own proposal, which is checked as a statement. */
const PROPOSES = /^(?:[^"“„«:]{0,40}\b)?(?:accurate|better|corrected|revised|precise|careful|cautious|new) (?:version|wording|sentence|phrasing|statement)\b[^"“„«:]{0,30}:\s*(?=["“„«])/iu;

/** What the assistant has just done. The title it gives a file in quotes is its own. */
const DONE = /^(?:I(?:['’]ve| have)?|ich habe|j['’]ai|he) (?:(?:now|also|just|nun|jetzt) )?(?:\p{L}+ (?:the|a|an|your|den|die|das|einen?|le|la|une?|el) )?(?:\p{L}+ ){0,8}?(?:written|wrote|created|made|saved|added|updated|prepared|put|built|drafted|proposed|geschrieben|erstellt|gespeichert|angelegt|écrit|créé|enregistré|préparé|escrito|creado|guardado|preparado)(?!\p{L})/iu;

/** Says what a text was made from. Nothing of it can be looked up but the names, and those matter. */
const MADE_FROM = /^(?:(?:an?|the|this) (?:[\p{L}-]+ ){0,3}(?:report|summary|overview|document|deck|presentation) (?:is )?)?(?:prepared|compiled|put together|written|drawn up|based|summari[sz]ed|erstellt|zusammengestellt|préparé|rédigé|preparado|elaborado) (?:from|on|with|using|aus|anhand|mit|auf|à partir|a partir|con)(?!\p{L})/iu;

/** "Prepared December 2026." */
const MADE_ON = /^(?:prepared|written|compiled|created|updated|erstellt|stand|rédigé|préparé|elaborado|preparado)(?: (?:on|in|by|am|im|en|le|el))?:? (?:\d{1,2}(?:st|nd|rd|th|\.)? )?(?:\p{L}+ )?(?:\d{1,2}, )?(?:de )?(?:19|20)\d\d\.?$/iu;

/**
 * What the sources do not say. No source could confirm it, and the assistant is asked to say so. A figure or a quote
 * in such a sentence is still looked up.
 */
const ABSENT =
  /\b(?:none|neither|not one|not any) of (?:the|them|these|those|your|my|this)\b|\bno (?:single )?(?:sources?|leaflets?|pages?|stud(?:y|ies)|documents?|articles?|reports?|results?)\b|\b(?:nothing|silent) (?:about|on)\b|\b(?:sources?|leaflets?|pages?|documents?|articles?|files?|reports?|texts?|stud(?:y|ies)|booklets?|guidelines?|they|it)\b[^.!?]{0,40}\b(?:(?:do|does|did|wo|is|are)n['’]t|(?:do|does|did|will) not|stops? (?:at|short)|nowhere) (?:\p{L}+ )?(?:say|mention|give|cover|address|discuss|name|state|tell|answer|provide|include|contain|list|specify|explain)|\b(?:keine[rs]?|nichts) (?:der|von|zu|über|in) (?:den |diesen |ihren |deinen )?(?:quellen|seiten|dokumente\w*)\b|\baucune (?:des |de vos )?sources?\b|\bninguna (?:de las )?fuentes?\b/iu;

/** "… but gives no percentage": the end of a sentence that says what a source leaves out. The rest can be checked. */
const LEAVES_OUT =
  /[,;]?\s+(?:but|though|although|and|aber|und|mais|et|pero|y)\s+(?:it\s+|they\s+|sie\s+|es\s+|elle\s+)?(?:(?:gives?|has|have|contains?|lists?|names?|mentions?|quotes?|offers?|provides?|states?) no|(?:nennt|gibt|enthält|macht|hat) keine?n?|ne (?:donne|cite|contient) (?:pas de|aucune?)|no (?:da|cita|indica) (?:ningún|ninguna)?)\s+(?:\p{L}+ )?(?:figures?|percentages?|rates?|numbers?|counts?|details?|data|dates?|prices?|costs?|zahl(?:en)?|prozent\w*|angaben?|chiffres?|pourcentages?|taux|cifras?|porcentajes?|datos)(?!\p{L})[^.!?]*(?=[.!?]?$)|\s+(?:without|ohne|sans|sin) (?:giving |any |nähere |weitere )*(?:figures?|percentages?|rates?|numbers?|details?|zahlen|angaben|chiffres?|cifras?|datos)(?=[.!?]?$)/iu;

function split(markdown: string): { kind: FactBlock["kind"]; said: Said[] }[] {
  const out: { kind: FactBlock["kind"]; said: Said[] }[] = [];
  let open: string[] = [];
  const sentences = (text: string): Said[] => {
    // Links are kept out of the way, so a dot in an address does not end a sentence.
    const links: string[] = [];
    const held = text.replace(LINK, (all) => `\ue000${links.push(all) - 1}\ue000`);
    return sentenceRanges(held)
      .map(({ start, end }) => plain(held.slice(start, end).replace(/\ue000(\d+)\ue000/g, (_m, n: string) => links[Number(n)]!)))
      .filter((s) => s.text);
  };
  const add = (kind: FactBlock["kind"], text: string) => {
    const said = kind === "heading" || kind === "row" ? [plain(text)].filter((s) => s.text) : sentences(text);
    if (said.length) out.push({ kind, said });
  };
  const flush = () => {
    if (open.length) add("text", open.join(" "));
    open = [];
  };
  let fence = false;
  let item: string[] | null = null;
  const endItem = () => {
    if (item) add("item", item.join(" "));
    item = null;
  };
  for (const raw of markdown.replace(/\r/g, "").split("\n")) {
    const l = raw.trim();
    if (/^(?:```|~~~)/.test(l)) {
      flush();
      endItem();
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const bullet = /^(?:[-*+•]|\d{1,3}[.)])\s+(.*)$/.exec(l);
    if (!l || /^(?:[-*_]\s*){3,}$/.test(l)) {
      flush();
      endItem();
    } else if (/^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l)) {
      flush();
      endItem();
      add("heading", l.replace(/^#{1,6}\s+/, "").replace(/\s+#+$/, ""));
    } else if (l.startsWith("|")) {
      flush();
      endItem();
      if (!/^\|?[\s:|-]+\|?$/.test(l)) add("row", l.replace(/^\||\|$/g, "").split("|").map((c) => c.trim()).filter(Boolean).join(" | "));
    } else if (bullet) {
      flush();
      endItem();
      item = [bullet[1]!];
    } else if (item && /^\s{2,}/.test(raw)) item.push(l);
    else {
      endItem();
      open.push(l.replace(/^>\s?/, ""));
    }
  }
  flush();
  endItem();
  return out;
}

/* ------------------------------ matching ------------------------------ */

interface Piece {
  source: number;
  start: number;
  end: number;
  page?: number;
  terms: Set<string>;
  figures: Figure[];
}

/** A passage is up to this many sentences side by side. */
const SIDE = 1;
/** How much of what a sentence is about a passage must share to count as being about the same thing. */
const ABOUT = 0.34;
/** For a figure, how much of the words that are in the sources at all: the figure itself says much. */
const NEAR = 0.3;
const NEGATIVE = /(?:^|[^\p{L}])(?:not|no|never|without|cannot|neither|nor|none|nicht|kein\p{L}*|ohne|nie|niemals|pas|jamais|sans|aucune?|nunca|sin|ningun\p{L}*|não|sem|non|senza|niet|geen|zonder)(?=$|[^\p{L}])|n['’]t(?=$|[^\p{L}])/iu;

/** Words that turn a statement around when one side has them and the other does not. */
const OPPOSITES: [RegExp, RegExp][] = [
  [/\b(?:rare|rarely|uncommon|infrequent\w*|seldom|selten\w*|raros?|raras?|raramente|rarement)\b/iu, /\b(?:common|commonly|frequent\w*|often|häufig\w*|oft|fréquent\w*|souvent|frecuente\w*|común|comunes)\b/iu],
  [/\b(?:increas\w*|r(?:ise|ises|ising|ose|isen)|grew|gr(?:ow|ows|owing|own)|gestiegen|steig\w*|augment\w*|aument\w*)\b/iu, /\b(?:decreas\w*|reduc\w*|f(?:all|alls|alling|ell|allen)|declin\w*|gesunken|sink\w*|diminu\w*|disminu\w*)\b/iu],
  [/\b(?:higher|highest|höher\w*|höchst\w*)\b/iu, /\b(?:lower|lowest|niedriger\w*|niedrigst\w*)\b/iu],
  [/\b(?:safe|safely|sicher|sûre?s?|seguro?a?s?)\b/iu, /\b(?:unsafe|dangerous|gefährlich\w*|dangereu\w*|peligros\w*)\b/iu],
];

/** A sentence without what follows the last part that is about the same thing: a "not" behind that is about something else. */
function upToShared(text: string, other: string): string {
  const theirs = new Set(searchTerms(other));
  const cuts = [...text.matchAll(/[,;:()–—]\s|\n/g)].map((m) => m.index);
  for (let k = cuts.length - 1; k >= 0; k--) {
    if (searchTerms(text.slice(cuts[k])).some((t) => theirs.has(t))) return text.slice(0, cuts[k + 1] ?? text.length);
  }
  return cuts.length ? text.slice(0, cuts[0]) : text;
}

/** Whether two sentences about the same thing seem to say the opposite of each other. */
function turned(first: string, second: string): boolean {
  // These are no "not".
  const [a, b] = [upToShared(first, second), upToShared(second, first)].map((s) => s.replace(/\b(?:if not|not only|not just|whether or not|why not|nicht nur|non seulement|no solo|no sólo)\b/giu, " ")) as [string, string];
  // "One leaflet says after 24 hours; another says no washing for 4 days" holds both already.
  const sides = new Set(a.split(/;|\b(?:while|whereas|another|während|tandis que|mientras)\b/iu).filter((s) => /\p{L}{3}/u.test(s)).map((s) => NEGATIVE.test(s)));
  if (sides.size < 2 && NEGATIVE.test(a) !== NEGATIVE.test(b)) return !OPPOSITES.some(([x, y]) => (x.test(a) && y.test(b) && !x.test(b)) || (y.test(a) && x.test(b) && !y.test(b)));
  return OPPOSITES.some(([x, y]) => (x.test(a) && !y.test(a) && y.test(b) && !x.test(b)) || (y.test(a) && !x.test(a) && x.test(b) && !y.test(b)));
}

/** Where one part of a sentence ends and the next begins. */
const PART = /[,;:()|\n]|\s[–—]\s|\s(?:and|than|versus|vs\.?|while|whereas|but|compared|und|als|während|aber|et|tandis|mais|y|pero|e|ma|mas|en|dan)\s/giu;

/** Words that say how a figure is meant rather than what it is about: "under 0.5%" is "fewer than 0.5%". */
const MEASURE = new Set(
  "about around roughly approximately approx nearly almost some over under below above more less fewer than most least exceed exceeding up down only just total altogether typically usually generally circa etwa rund ungefähr fast über unter mehr weniger als knapp höchstens mindestens insgesamt environ près presque plus moins unos unas casi alrededor más menos quase cerca mais quasi circa più meno".split(" ").flatMap((w) => [w, ...searchTerms(w)]),
);

/** Who a figure is about in nearly every sentence, so it does not tell one from another. */
const ANYONE = new Set("people person persons patients patient cases case adults adult everyone personen menschen patienten fälle personnes gens cas adultes personas gente pacientes casos adultos".split(" ").flatMap((w) => [w, ...searchTerms(w)]));

/** Words that say that a source says something, and nothing of what. */
const SAYING = new Set("lists listed list among says said mentions mentioned names named gives given states stated notes noted includes included covers both also leaflet leaflets booklet source sources page article nennt genannt auch merkblatt quelle cite cités aussi menciona también".split(" ").flatMap((w) => [w, ...searchTerms(w)]));

/** Words that only speak of a figure: "a lower figure: 0.5%". */
const OF_FIGURES = new Set("figure figures rate rates number numbers percentage value estimate lower higher low high same similar different zahl wert niedriger höher chiffre taux cifra tasa".split(" ").flatMap((w) => [w, ...searchTerms(w)]));

const isYear = (f: Figure) => !f.unit && f.values.length === 1 && f.values[0]! >= 1900 && f.values[0]! < 2100 && Number.isInteger(f.values[0]!);

/** What a figure belongs to: the words of its part of the sentence, and of the part before when it stands alone or in brackets. */
function beside(text: string, at: number): Set<string> {
  let from = 0;
  let before = 0;
  let to = text.length;
  let bracket = false;
  for (const m of text.matchAll(PART)) {
    if (m.index >= at) {
      to = m.index;
      break;
    }
    before = from;
    from = m.index + m[0].length;
    bracket = m[0] === "(";
  }
  const about = (s: string) => searchTerms(s).filter((w) => !/\d/.test(w) && !MEASURE.has(w));
  const own = about(text.slice(from, to));
  return new Set(bracket || !own.length ? [...own, ...about(text.slice(before, from))] : own);
}

/** An address without what makes no difference to where it leads. */
const address = (u: string) => u.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
const same = (a: string, b: string) => address(a) === address(b);

/** "Don't drive" quotes a page that says "DO NOT drive". */
const flatten = (s: string) => s.toLowerCase().replace(/\bcan['’]t\b|\bcannot\b/g, "can not").replace(/\bwon['’]t\b/g, "will not").replace(/n['’]t\b/g, " not").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function pieces(sources: FactSource[]): Piece[] {
  const out: Piece[] = [];
  sources.forEach((s, source) => {
    if (s.own) return;
    let page: number | undefined;
    for (const { start, end } of sentenceRanges(s.text)) {
      let from = start;
      const mark = /^\[page (\d+)\]\s*/.exec(s.text.slice(start, end));
      if (mark) {
        page = Number(mark[1]);
        from += mark[0].length;
      }
      if (from >= end || (start === 0 && s.text.startsWith("(A PDF of "))) continue;
      const text = s.text.slice(from, end);
      out.push({ source, start: from, end, ...(page ? { page } : {}), terms: new Set(searchTerms(text)), figures: figuresIn(text, true) });
    }
  });
  return out;
}

/* ------------------------------ names ------------------------------ */

/** Written with a capital, but no more telling than any other word, and often translated. */
const EVERYDAY = new Set(
  "january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday januar februar märz juni juli oktober dezember montag dienstag mittwoch donnerstag freitag samstag sonntag christmas easter europe european asia asian africa african america american americas australia australian england english britain british scotland scottish wales welsh ireland irish france french germany german austria austrian switzerland swiss italy italian spain spanish portugal portuguese netherlands dutch belgium belgian luxembourg denmark danish sweden swedish norway norwegian finland finnish poland polish greece greek turkey turkish russia russian ukraine ukrainian china chinese japan japanese korea korean india indian canada canadian mexico mexican brazil brazilian israel egypt united kingdom states union vienna munich cologne brussels internet google wikipedia word excel powerpoint gleamsuite drive latin arabic western eastern northern southern other some many most several both each every these those this that their your there here when while although because however only about after before with without under over between during since until".split(" "),
);
/** "Verlust der Sehkraft" is no name: in German, only capitals side by side can be one. */
const NAME_SIDE_BY_SIDE = /(?<![\p{L}\p{N}'’&-])\p{Lu}[\p{L}'’-]*\.?(?:(?:\s+|\s*[&/]\s*)\p{Lu}[\p{L}'’-]*\.?)+/gu;
const NAME = /(?<![\p{L}\p{N}'’&-])\p{Lu}[\p{L}'’-]*\.?(?:(?:\s+(?:(?:of|and|the|for|de|du|des|del|della|di|da|la|le|von|van|der|den|zu|am|und|et|y|e|&)\s+){0,2}|\s*[&/]\s*)\p{Lu}[\p{L}'’-]*\.?)*/gu;

/** Whether a sentence names the site a page is on, as in "consumer advice (Verbraucherzentrale)" or "says dak.de". */
function namesSite(claim: string, url: string): boolean {
  const labels = address(url).split("/")[0]!.split(".").slice(0, -1);
  const site = labels.sort((a, b) => b.length - a.length)[0] ?? "";
  if (site.length < 3) return false;
  // Many a site is called like an everyday word, so without its ending it has to be written as a name.
  return [...claim.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${site.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])(\\.\\p{L}{2,})?`, "giu"))].some((m) => !!m[1] || /^\p{Lu}/u.test(m[0]));
}

/**
 * Names in a sentence with a word that `known` does not know. Every sentence begins with a capital, and in German every
 * noun has one, so a word there only counts beside another.
 */
export function strangeNames(claim: string, known: (word: string) => boolean, language: string | null): string[] {
  const out: string[] = [];
  for (const m of claim.matchAll(language === "German" ? NAME_SIDE_BY_SIDE : NAME)) {
    const words = [...m[0].matchAll(/\p{L}[\p{L}'’-]*/gu)].map((w) => w[0]).filter((w) => /^\p{Lu}/u.test(w));
    const opens = !m.index || /(?:[.!?:;•(|"“„«–—]|\s-)\s*$/u.test(claim.slice(0, m.index));
    const counted = opens && (language === "German" || words.length < 2) ? words.slice(1) : words;
    if (counted.length < (language === "German" ? 2 : 1)) continue;
    // Abbreviations are often the model's own short form of something the source writes out.
    const odd = counted.filter((w) => w.length >= 4 && !/^\p{Lu}+s?$/u.test(w) && !EVERYDAY.has(w.toLowerCase()) && !known(w));
    if (odd.length) out.push((opens ? m[0].replace(/^(?:(?:In|At|On|By|From|For|With|The|A|An|Im|Am|Bei|Nach|Laut|Le|La|Les|El|Il|De|Het)\s+)+(?:the\s+)?/u, "") : m[0]).replace(/[\s.]+$/, ""));
  }
  return [...new Set(out)];
}

/** Parts of an address that many sites share. */
const SHARED_LABELS = new Set("www com org net gov edu nhs".split(" "));

/**
 * Names whose initials are the address of a source, as in Aneurin Bevan University Health Board for abuhb.nhs.wales. A
 * page often does not write out whose it is, and such a name is not made up. Returns the words of these names.
 */
function namesByInitials(answer: string, sources: FactSource[]): Set<string> {
  const labels = new Set(sources.flatMap((s) => (s.url ? address(s.url).split("/")[0]!.split(".").slice(0, -1) : [])).filter((l) => /^\p{L}{3,8}$/u.test(l) && !SHARED_LABELS.has(l)));
  const out = new Set<string>();
  if (!labels.size) return out;
  for (const m of answer.matchAll(NAME)) {
    const words = [...m[0].matchAll(/\p{Lu}[\p{L}'’]*/gu)].map((w) => w[0].toLowerCase());
    for (const label of labels) {
      for (let i = 0; i + label.length <= words.length; i++) {
        const run = words.slice(i, i + label.length);
        if (run.map((w) => w[0]).join("") === label) run.forEach((w) => out.add(w));
      }
    }
  }
  return out;
}

/** Words that may stand beside a name when brackets only say where something is from: (Aneurin Bevan leaflet; Healthline). */
const POINTING = new Set(
  "a an the of for from by and both see via per source sources leaflet leaflets booklet booklets brochure guide guides guideline guidelines page pages website site study report article paper pdf patient information hospital siehe laut und der die das des von aus quelle quellen selon voir et de du des la le les según ver y del el fuente fuentes".split(" "),
);
const onlyPoints = (claim: string) => /^[([][^()[\]]*[)\]]\.?$/.test(claim) && (claim.match(/\p{L}[\p{L}'’-]*/gu) ?? []).every((w) => /^\p{Lu}/u.test(w) || POINTING.has(w));

/** "Another surgeon's leaflet quotes": who says it, and nothing of what is said. */
const WHO_SAYS =
  /(?:\p{L}+ )?(?:\p{L}+['’]s )?(?<!\p{L})(?:leaflets?|booklets?|brochures?|guides?|sources?|pages?|sites?|stud(?:y|ies)|reports?|articles?|hospitals?|clinics?) (?:quotes?|says?|gives?|states?|mentions?|cites?|names?|reports?|found|finds?|puts? it(?: at)?)(?!\p{L})|(?:\p{L}+ )?(?<!\p{L})(?:merkblatt|quelle|seite|studie|klinik) (?:nennt|gibt|sagt|schreibt|fand)(?!\p{L})|(?:\p{L}+ )?(?<!\p{L})(?:source|brochure|page|étude|clinique) (?:indique|donne|cite|dit)(?!\p{L})|(?:\p{L}+ )?(?<!\p{L})(?:fuente|folleto|página|estudio|clínica) (?:indica|da|dice|cita)(?!\p{L})/giu;

/** Quotes long enough to be meant as someone's words rather than as a name or a term. */
const quotesIn = (text: string) =>
  [...text.matchAll(/"([^"]+)"|“([^”]+)”|„([^“”]+)[“”]|«([^»]+)»/gu)].map((m) => (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").trim()).filter((q) => (q.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 4);

/** Checks an answer, written in Markdown, against the texts it was given. */
export function checkFacts(answer: string, sources: FactSource[]): FactCheck {
  const parts = pieces(sources);
  const where = new Map<string, number[]>();
  parts.forEach((p, i) => p.terms.forEach((t) => (where.get(t) ?? where.set(t, []).get(t)!).push(i)));
  const rare = (t: string) => Math.log(1 + (parts.length + 1) / (1 + (where.get(t)?.length ?? 0)));
  const textOf = (i: number) => sources[parts[i]!.source]!.text.slice(parts[i]!.start, parts[i]!.end);
  const lines: FactLine[] = [];
  const blocks: FactBlock[] = [];

  const titles = sources.map((s) => new Set(searchTerms(s.title)));
  const names = sources.map((s) => flatten(s.title)).filter((t) => t.split(" ").length >= 3);
  const mine = languageOf(plain(answer.slice(0, 20_000)).claim);
  /** The language of each source that is not in the answer's own: their words cannot be matched, their figures can. */
  const foreign = sources.map((s) => {
    const theirs = mine && !s.own ? languageOf(s.text) : null;
    return theirs && theirs !== mine ? theirs : null;
  });
  /** Titles and addresses in one piece, for "Golden Jubilee" in nhsgoldenjubilee.co.uk. */
  const addresses = flatten(sources.map((s) => `${s.title} ${s.url ?? ""}`).join(" ")).replace(/\s/g, "");
  const written = sources.filter((s) => s.own).map((s) => s.text).join("\n\n");
  /** What the person wrote: said again, it is not made up. */
  const asked = { figures: written ? figuresIn(written, true) : [], flat: flatten(written) };
  const ofSources = new Set(sources.filter((s) => !s.own).flatMap((s) => searchTerms(`${s.title} ${s.url ?? ""}`)));
  const inTitles = new Set([...ofSources, ...searchTerms(written)]);
  const initials = namesByInitials(answer, sources);
  const lower = new Set(answer.match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}'’-]*/gu) ?? []);
  /** Whether a word with a capital is in a source, its title or its address, or is used as any other word in the answer. */
  const knownWord = (word: string): boolean =>
    word.split(/[-'’]/).filter((w) => w.length > 2).every((w) => {
      const terms = searchTerms(w);
      return !terms.length || terms.every((t) => where.has(t) || inTitles.has(t)) || lower.has(w.toLowerCase()) || initials.has(w.toLowerCase()) || addresses.includes(w.toLowerCase());
    });
  /** How many places have a figure that size, so a "2" is not taken for proof as easily as a "3,500". */
  const counts = new Map<number, number>();
  for (const p of parts) for (const v of new Set(p.figures.flatMap((f) => f.values))) counts.set(v, (counts.get(v) ?? 0) + 1);
  const few = (f: Figure) => f.values.some((v) => v >= 13 || !Number.isInteger(v)) && f.values.reduce((n, v) => n + (counts.get(v) ?? 0), 0) <= 3;

  /**
   * A figure that is in the passage but beside something else there, while another figure stands beside what the
   * sentence says: "hematoma 22%" when the source has "hematoma (27%), neurapraxia (22%)". Only said when no place
   * fits, so a figure given twice in different words is left alone.
   */
  const swapped = (f: Figure, claim: string, figures: Figure[], under: string, at: number[]): string | null => {
    // With one such figure the whole sentence is about it; with several, each has its part.
    const several = figures.some((o) => o !== f && !o.name && o.unit === f.unit);
    const mine = several ? beside(claim, f.at) : new Set(searchTerms(claim).filter((w) => !/\d/.test(w)));
    const about = [...(mine.size > 1 ? mine : new Set([...mine, ...searchTerms(under)]))].filter((t) => where.has(t) && !ANYONE.has(t));
    const part = [...beside(claim, f.at)].join();
    /** How much of what stands beside a figure is in the sentence too. */
    const cover = (part: Set<string>) => {
      const all = [...part].reduce((n, t) => n + rare(t), 0);
      return all ? about.reduce((n, t) => n + (part.has(t) ? rare(t) : 0), 0) / all : 0;
    };
    /** Every figure of the sentence, so the "two" of "two years after" is not taken for one it left out. */
    const stated = figuresIn(claim, true).filter((o) => o.at !== f.at);
    let instead: string | null = null;
    for (const i of at) {
      const own = parts[i]!.figures.filter((x) => sameFigure(f, x));
      if (!own.length) continue;
      // A year is no size that a number of people could be mixed up with.
      // Nor is a length of time: "605 people" and "two years after" are both right in one sentence.
      const alike = (j: number) => parts[j]!.figures.filter((x) => !x.name && x.unit === own[0]!.unit && (isYear(f) || !isYear(x)) && isTime(textOf(j), x) === isTime(claim, f));
      // Lines of a list have one figure each, so the lines beside it are looked at too.
      const lines = alike(i).length > 1 ? [i] : [i - 1, i, i + 1].filter((j) => parts[j]?.source === parts[i]!.source && alike(j).length === 1);
      for (const g of own) {
        const its = beside(textOf(i), g.at);
        const fit = cover(its);
        const other = lines
          .flatMap((j) => alike(j).map((x) => ({ x, by: beside(textOf(j), x.at) })))
          .filter(({ x }) => x !== g && !sameFigure(f, x) && !stated.some((o) => sameFigure(o, x) && [...beside(claim, o.at)].join() === part))
          .find(({ by }) => cover(by) > (fit ? fit + 0.2 : 0.1) && about.some((t) => by.has(t) && !its.has(t)));
        if (!other) return null;
        instead ??= other.x.text;
      }
    }
    return instead;
  };

  /** "It lists stiffness, instability and pain": where one source has nearly all of it within a dozen lines. */
  const gathered = (claim: string, wanted: string[]): FactPlace | null => {
    if ((claim.match(/[,;]|\s(?:and|or|und|oder|et|ou|y|o)\s/giu)?.length ?? 0) < 2) return null;
    const content = wanted.filter((t) => !SAYING.has(t) && (where.has(t) || !ofSources.has(t)));
    if (content.length < 3) return null;
    for (let i = 0; i < parts.length; i++) {
      if (!content.some((t) => parts[i]!.terms.has(t))) continue;
      const got = new Set<string>();
      for (let j = i; j < Math.min(parts.length, i + 12) && parts[j]!.source === parts[i]!.source; j++) {
        for (const t of content) if (parts[j]!.terms.has(t)) got.add(t);
        if (got.size >= Math.max(3, content.length * 0.75)) return { source: parts[i]!.source, start: parts[i]!.start, end: parts[j]!.end, ...(parts[i]!.page ? { page: parts[i]!.page } : {}) };
      }
    }
    return null;
  };

  /** `under` is the heading or the column names above, which say what a short line is about. */
  const check = (all: Said, kind: FactBlock["kind"], under: string): FactLine => {
    const proposed = PROPOSES.exec(all.claim)?.[0];
    const claim = proposed ? all.claim.slice(proposed.length).replace(/^["“„«]|["”“»]$/gu, "") : all.claim;
    const said = { ...all, claim: claim.replace(LEAVES_OUT, "") };
    const skip: FactLine = { text: said.text, state: "skip", figures: [], places: [], look: false };
    if (kind === "heading" || !said.claim) return skip;
    // A line in a list of sources is only the name of one.
    if (said.urls.length || kind === "item") {
      const flat = flatten(said.text);
      if (names.some((t) => flat === t || (flat.length >= 20 && t.startsWith(flat)))) return skip;
      // "Aneurin Bevan University Health Board – Patient Information: Total Knee Replacement (leaflet)".
      const start = names.map((t) => t.split(" ").slice(0, 5).join(" ")).find((t) => t.length >= 20 && flat.includes(t));
      if (start && flat.length <= start.length + 80 && said.urls.length && !/\d/.test(said.claim)) {
        const made = strangeNames(said.claim, knownWord, mine);
        return made.length ? { ...skip, state: "missing", names: made.slice(0, 4), look: true } : skip;
      }
    }
    const quotes = quotesIn(said.claim);
    const figures = figuresIn(said.claim).filter((f, i, all) => all.findIndex((o) => o.text === f.text && o.values.join() === f.values.join()) === i);
    // Figures are looked up by themselves: they say nothing about what a passage is about.
    const words = (s: string) => searchTerms(s).filter((w) => !/\d/.test(w) && !MEASURE.has(w));
    const own = new Set(words(said.claim));
    const wanted = [...new Set([...own, ...(own.size < 3 && (figures.length || quotes.length) ? words(under) : [])])];
    if (/[?？]\s*$/.test(said.claim) || SELF.test(said.claim) || ON_THE_FILE.test(said.claim) || (!figures.length && !quotes.length && ON_ITS_WORDING.test(said.claim)) || (!figures.length && DONE.test(said.claim)) || MADE_ON.test(said.claim)) return skip;
    if (!figures.length && !quotes.length && (own.size < 3 || TALK.test(said.claim) || ASKS_YES.test(said.claim) || HOW_IT_LOOKS.test(said.claim) || ABSENT.test(said.claim) || /[:：]\s*$/.test(said.claim))) return skip;

    // Brackets with nothing but where it is from. The name in them still has to belong to a source.
    if (!quotes.length && (figures.length ? figures.every(isYear) && MADE_FROM.test(said.claim) : onlyPoints(said.claim) || MADE_FROM.test(said.claim))) {
      const made = sources.length ? strangeNames(said.claim, knownWord, mine) : [];
      return made.length ? { ...skip, state: "missing", names: made.slice(0, 4), look: true } : skip;
    }

    // A word that is in no source counts as much as the others do on average, not as the rarest of all.
    const known = wanted.filter((t) => where.has(t));
    const there = known.reduce((n, t) => n + rare(t), 0);
    // The name of a source does not count against it: a page rarely says its own.
    const unknown = wanted.filter((t) => !where.has(t) && !ofSources.has(t)).length;
    const total = there + unknown * (known.length ? there / known.length : 1) || 1;
    /** From a share of all the words to a share of those that are in the sources. */
    const scale = there ? total / there : 1;
    /** What each passage shares with the sentence; a passage is named by the sentence in its middle. */
    const shared = new Map<number, number>();
    const alone = new Map<number, number>();
    for (const t of wanted) {
      const w = rare(t) / total;
      const hit = new Set<number>();
      for (const i of where.get(t) ?? []) {
        alone.set(i, (alone.get(i) ?? 0) + w);
        for (let j = i - SIDE; j <= i + SIDE; j++) if (parts[j]?.source === parts[i]!.source) hit.add(j);
      }
      for (const j of hit) shared.set(j, (shared.get(j) ?? 0) + w);
    }
    const around = (i: number) => {
      const out: number[] = [];
      for (let j = i - SIDE; j <= i + SIDE; j++) if (parts[j]?.source === parts[i]!.source) out.push(j);
      return out;
    };
    const linked = (i: number) => {
      const url = sources[parts[i]!.source]!.url;
      return !!url && said.urls.some((u) => same(u, url));
    };
    const has = (i: number, f: Figure) => around(i).some((j) => parts[j]!.figures.some((g) => sameFigure(f, g)));
    const terms = new Map<number, number>();
    for (const t of known) for (const i of where.get(t)!) terms.set(i, (terms.get(i) ?? 0) + 1);
    /** Whether a passage is near enough to what is said for a figure in it to count. */
    const near = (i: number, share: number) => {
      const words = around(i).reduce((n, j) => n + (terms.get(j) ?? 0), 0);
      if (words < Math.min(2, known.length)) return false;
      if (share * scale >= NEAR) return true;
      // "The Golden Jubilee leaflet says …" names the source, and a page does not say its own name in every sentence.
      const name = known.filter((t) => titles[parts[i]!.source]!.has(t) && !around(i).some((j) => parts[j]!.terms.has(t)));
      return name.length > 1 && share * scale >= NEAR * (1 - Math.min(0.75, name.reduce((n, t) => n + rare(t), 0) / total * scale));
    };
    /**
     * For a small length of time, what the passage shares besides "week" itself. That word is part of the figure, so it
     * does not show that both are about the same: "ready after 2 weeks" is not proved by "sow again a week or two later".
     */
    const alongside = (i: number, f: Figure) => {
      if (!f.days || telling(f)) return true;
      // "3 to 4 weeks", with both there as well.
      if (figures.some((o) => o !== f && o.days === f.days && around(i).some((j) => parts[j]!.figures.some((g) => g.days && sameFigure(o, g))))) return true;
      const rest = known.filter((t) => !daysIn(t) && !TIMING.has(t));
      // With one word to go by, mostly what the whole page is about, it has to be in the sentence with the figure.
      const by = around(i).filter((j) => rest.length > 1 || parts[j]!.figures.some((g) => sameFigure(f, g)));
      const shares = rest.filter((t) => by.some((j) => parts[j]!.terms.has(t))).length;
      return shares >= Math.min(2, rest.length);
    };
    /** Whether a word right beside the figure in the sentence is right beside it there too. */
    const next = (i: number, f: Figure) => {
      const part = beside(said.claim, f.at);
      return around(i).some((j) => parts[j]!.figures.some((g) => sameFigure(f, g) && [...beside(textOf(j), g.at)].some((t) => part.has(t))));
    };
    /** With a single word to go by, "95 places" near it is no proof of "95 €". */
    const thin = (i: number, f: Figure) => known.length < 2 && !!f.unit && !around(i).some((j) => parts[j]!.figures.some((g) => g.unit && sameFigure(f, g))) && !next(i, f);
    /** In a long sentence, the part a figure stands in may fit a passage the rest has nothing to do with. */
    const fits = (i: number, f: Figure) => {
      const part = [...beside(said.claim, f.at)].filter((t) => where.has(t));
      const got = part.filter((t) => around(i).some((j) => parts[j]!.terms.has(t)));
      // A figure that stands in one or two places only, such as 3,500, is hardly there by chance.
      const words = around(i).reduce((n, j) => n + (terms.get(j) ?? 0), 0);
      // "The clinic's letter gives a 340 € deposit": two words name the source, and one is beside the figure in both.
      if (few(f) && (words >= 2 || (words === 1 && wanted.filter((t) => titles[parts[i]!.source]!.has(t)).length >= (next(i, f) ? 2 : 3)))) return true;
      if (!part.length || got.length < Math.min(2, part.length)) return false;
      if (next(i, f)) return true;
      // "a fracture around the knee (under 1%)": the only such figure of the sentence that has both words.
      return got.length >= 2 && around(i).some((j) => {
        const alike = parts[j]!.figures.filter((g) => g.unit === f.unit && !g.name);
        return !!f.unit && alike.length === 1 && sameFigure(f, alike[0]!) && part.filter((t) => parts[j]!.terms.has(t)).length >= 2;
      });
    };
    /**
     * In a long sentence, words from its other end may be near a figure by chance: "a fracture around the knee (12%)" is
     * not confirmed by 12% beside pain in the knee. What stands beside it has to be there too, by more than such a word.
     */
    const apart = (i: number, f: Figure) => {
      const part = [...beside(said.claim, f.at)].filter((t) => where.has(t));
      if (part.length < 2 || known.length < part.length + 2) return false;
      const weigh = (list: string[]) => list.reduce((n, t) => n + rare(t), 0);
      return weigh(part.filter((t) => around(i).some((j) => parts[j]!.terms.has(t)))) < 0.34 * weigh(part);
    };
    const ranked = [...shared]
      .map(([i, share]) => {
        const hits = figures.length && near(i, share) ? figures.filter((f) => has(i, f)).length / figures.length : 0;
        // Its own sentence counts a little on top, so the passage is centred on what fits best.
        return { i, share, hits, score: share + 0.7 * hits + 0.15 * (alone.get(i) ?? 0) + (linked(i) ? 0.12 : 0) };
      })
      .sort((a, b) => b.score - a.score || a.i - b.i);

    const places: FactPlace[] = [];
    const mark = (i: number, facts: Figure[]) => {
      // Only the sentences that have to do with it are marked, not everything beside them.
      const side = around(i).filter((j) => j === i || (alone.get(j) ?? 0) >= 0.12 || parts[j]!.figures.some((g) => facts.some((f) => sameFigure(f, g))));
      const p = parts[i]!;
      const place: FactPlace = { source: p.source, start: parts[Math.min(...side)]!.start, end: parts[Math.max(...side)]!.end, ...(p.page ? { page: p.page } : {}) };
      if (!places.some((o) => o.source === place.source && o.start < place.end && place.start < o.end)) places.push(place);
    };
    const best = ranked[0];
    const about = !!best && best.share >= ABOUT;
    if (best && (about || best.hits > 0)) mark(best.i, figures);

    /** A size that is hardly there by chance, unlike a bare 2. */
    const telling = (f: Figure) => !!f.unit || !!f.name || f.values.some((v) => v >= 13 || !Number.isInteger(v));
    /** Where a page in another language has the figure: one the sentence links to, or that shares more than the figure. */
    const abroad = (f: Figure): number | undefined =>
      parts
        .flatMap((p, i) => {
          if (!foreign[p.source] || !has(i, f)) return [];
          const others = figures.filter((o) => o !== f && has(i, o)).length;
          const words = around(i).reduce((n, j) => n + (terms.get(j) ?? 0), 0);
          if (telling(f) ? !linked(i) && !others && !words : !others || (!linked(i) && !words)) return [];
          return [{ i, score: 2 * others + (linked(i) ? 1.5 : 0) + Math.min(3, words) * 0.5 + (p.figures.some((g) => sameFigure(f, g)) ? 0.4 : 0) }];
        })
        .sort((a, b) => b.score - a.score || a.i - b.i)[0]?.i;

    let language: string | undefined;
    const results: FactLine["figures"] = [];
    const mixed: { text: string; instead: string }[] = [];
    for (const f of figures) {
      // A sentence can put together what stands in two places.
      const at = ranked.filter((r) => has(r.i, f) && !thin(r.i, f) && alongside(r.i, f) && ((near(r.i, r.share) && !apart(r.i, f)) || fits(r.i, f)));
      if (at.length) mark(at[0]!.i, [f]);
      else if (asked.figures.some((g) => sameFigure(f, g))) {
        results.push({ text: f.text, found: true });
        continue;
      } else {
        const i = abroad(f);
        // A bare 6 that counts something else there is there all the same.
        const bare = { ...f, things: undefined };
        const other = i === undefined ? (ranked.find((r) => has(r.i, bare))?.i ?? parts.findIndex((_p, j) => has(j, bare))) : -1;
        if (i !== undefined) language ??= foreign[parts[i]!.source]!;
        // A bare 4 is somewhere in nearly every text: that is said, but there is no use in showing where.
        if (i !== undefined || (other >= 0 && telling(f))) mark(i ?? other, [f]);
        // "2 weeks", not only "2": the bare figure may well be there, counting something else.
        const counted = f.days && !f.unit ? said.claim.slice(f.at + f.text.length).match(/^[\s\u00a0-]\p{L}+/u)?.[0] : undefined;
        results.push({ text: `${f.text}${counted && daysIn(counted.slice(1)) ? counted : ""}`, found: i !== undefined, ...(other >= 0 ? { elsewhere: true } : {}) });
        continue;
      }
      results.push({ text: f.text, found: true });
      const theirs = foreign[parts[at[0]!.i]!.source];
      if (theirs) language ??= theirs;
      if (f.name || theirs) continue;
      const instead = swapped(f, said.claim, figures, under, [...new Set(at.flatMap((r) => around(r.i)))]);
      if (instead) mixed.push({ text: f.text, instead });
    }
    for (const q of quotes) {
      // Words left out are marked with dots: what stands around them has to be there, in this order and close together.
      const kept = q.split(/\s*[[(]?(?:…|\.{3,})[\])]?\s*/u).map(flatten).filter(Boolean);
      const flat = kept[0] ?? "";
      const holds = (text: string) => {
        for (let from = text.indexOf(flat); from >= 0; from = text.indexOf(flat, from + 1)) {
          let end = from + flat.length;
          const rest = kept.slice(1).every((k) => {
            const at = text.indexOf(k, end);
            const near = at >= 0 && at - end <= 400;
            end = at + k.length;
            return near;
          });
          if (rest) return true;
        }
        return false;
      };
      const i = sources.findIndex((s) => !s.own && holds(flatten(s.text)));
      if (i >= 0) {
        const opening = flat.split(" ").slice(0, 6).join("[^\\p{L}\\p{N}]+");
        const m = new RegExp(opening, "iu").exec(sources[i]!.text);
        const p = m ? parts.find((x) => x.source === i && x.end > m.index) : undefined;
        if (m) places.unshift({ source: i, start: m.index, end: Math.min(sources[i]!.text.length, m.index + q.length + 10), ...(p?.page ? { page: p.page } : {}) });
      }
      results.push({ text: `“${q}”`, found: i >= 0 || holds(asked.flat) });
    }

    const lost = results.some((r) => !r.found);
    const listed = !results.length && !about && gathered(said.claim, wanted);
    if (listed) places.push(listed);
    const state: FactState = lost ? "missing" : results.length ? "found" : about || listed ? "similar" : "none";
    /** "Pain with no cause found: a small number …": the "no" there is part of a name for it. */
    const label = /^[^:.!?]{2,60}:\s+(?=\S+\s+\S+\s+\S+\s+\S)/u.exec(said.claim)?.[0];
    // The one sentence that fits best, for whether both say "not".
    const byFit = [...alone].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const [nearest, fit] = byFit[0] ?? [-1, 0];
    const against = (i: number) => turned(said.claim, textOf(i)) && (!label || turned(said.claim.slice(label.length), textOf(i)));
    // "Make sure there is no infection elsewhere" is no objection when the next line says that the risk is higher with one.
    const opposite = state !== "none" && fit >= 0.5 && kind !== "row" && !foreign[parts[nearest]!.source] && against(nearest) && !byFit.slice(1, 6).some(([i, share]) => share >= Math.max(0.35, fit * 0.6) && !against(i));
    if (opposite) mark(nearest, []);
    // Nothing fits, and the page it links to is in another language: that is no sign of anything made up.
    if (state === "none") language ??= foreign.find((l, i) => l && sources[i]!.url && (said.urls.some((u) => same(u, sources[i]!.url!)) || namesSite(said.claim, sources[i]!.url!))) ?? undefined;
    const unlike = state === "none" && !language ? foreign.find((l) => l) : undefined;
    const strange = state === "none" ? (said.claim.match(/\p{L}[\p{L}\p{N}'’-]*/gu) ?? []).filter((w) => w.length > 4 && searchTerms(w).some((x) => !where.has(x) && !inTitles.has(x))) : [];
    // A right figure beside a made-up name is as wrong as the other way around.
    const made = state === "none" || !sources.length ? [] : strangeNames(said.claim, knownWord, mine);
    return {
      text: said.text,
      state,
      figures: results,
      places: places.slice(0, 4),
      ...(opposite ? { opposite } : {}),
      ...(mixed.length ? { mixed } : {}),
      ...(language ? { language } : {}),
      ...(unlike ? { unlike } : {}),
      ...(strange.length && !language ? { strange: [...new Set(strange)].slice(0, 6) } : {}),
      ...(made.length ? { names: made.slice(0, 4) } : {}),
      look: lost || opposite || mixed.length > 0 || made.length > 0 || state === "none",
    };
  };

  const visited = new Set(sources.flatMap((s) => (s.url ? [address(s.url)] : [])));
  /** Links to pages that are neither a source nor named in one. */
  const unread = (said: Said): string[] =>
    sources.length ? said.urls.filter((u) => /^https?:\/\//i.test(u) && !visited.has(address(u)) && !sources.some((s) => s.text.toLowerCase().includes(address(u)))) : [];
  /** A sentence with such a link needs a look, whatever else it says, even when it says nothing that could be checked. */
  const withLinks = (line: FactLine, links: string[]): FactLine => (links.length ? { ...line, ...(line.state === "skip" ? { state: "missing" as const } : {}), links, look: true } : line);

  let heading = "";
  let columns = "";
  let last: FactBlock["kind"] | null = null;
  for (const block of split(answer)) {
    const text = block.said.map((s) => s.claim).join(" ");
    // A table's first row names its columns.
    const names = block.kind === "row" && last !== "row";
    if (block.kind === "heading") heading = text;
    if (names) columns = text;
    const under = block.kind === "row" ? `${heading} ${columns}` : heading;
    /**
     * What a line is about when it does not say so itself, or in other words than the source: what the point begins
     * with ("Joint infection – about 1%. Another leaflet quotes 0.5%."), the first cell of a row, or the heading.
     */
    const subject = (s: Said, i: number): { about: string[]; rest: string } | null => {
      if (block.kind === "row") {
        const [first = "", ...cells] = s.claim.split(" | ");
        return cells.length && /\p{L}{3}/u.test(first) && !/\d/.test(first) ? { about: [first], rest: cells.filter((c) => /\d/.test(c)).join(" | ") } : null;
      }
      const rest = s.claim.replace(WHO_SAYS, "").trim();
      const lead = block.kind === "item" && i ? /^(\S[^–—:.!?;]{2,60}?)\s*(?:[–—:]|\s-\s)/u.exec(block.said[0]!.claim)?.[1] : undefined;
      // "How often: about 1%. The other leaflet quotes 0.5%." leaves only the heading to say what it is about.
      const bare = searchTerms(rest).every((w) => /\d/.test(w) || MEASURE.has(w) || OF_FIGURES.has(w));
      const about = [...(lead ? [lead] : []), ...(bare && heading ? [heading.replace(/^\d+[.)]\s*/, "")] : [])];
      return about.length ? { about, rest } : null;
    };
    /** "Infection: about 1% (one leaflet); the other says about 0.5%": the later part is about infection too. */
    const carried = (s: Said): string | null => {
      const [start = "", ...more] = s.claim.split(/;\s+/);
      const lead = more.length ? /^(\S[^–—:.!?;]{2,60}?)\s*(?:[–—:]|\s-\s)/u.exec(start)?.[1] : undefined;
      if (!lead || /\d/.test(lead)) return null;
      let changed = false;
      const parts = more.map((m) => {
        const rest = m.replace(WHO_SAYS, "").trim();
        if (!/\d/.test(rest) || !searchTerms(rest).every((w) => /\d/.test(w) || MEASURE.has(w) || OF_FIGURES.has(w) || ofSources.has(w))) return m;
        changed = true;
        return `${lead}: ${rest}`;
      });
      return changed ? [start, ...parts].join("; ") : null;
    };
    const read = (s: Said, i: number): FactLine => {
      const first = check(s, block.kind, under);
      const whole = first.mixed || first.figures.some((f) => f.elsewhere) ? carried(s) : null;
      const again = whole ? check({ ...s, claim: whole }, block.kind, under) : null;
      const line = again && !again.look ? again : first;
      const on = line.mixed || line.figures.some((f) => f.elsewhere) ? subject(s, i) : null;
      if (!on) return line;
      // A source may say "infection" for "joint infection": the word that carries it comes last, in Romance languages first.
      const rest = on.rest.replace(/\p{L}+/gu, (w) => (searchTerms(w).some((t) => OF_FIGURES.has(t)) ? "" : w));
      const main = (about: string): string => {
        const words = about.split(/\s(?:in|of|at|on|after|with|from|bei|im|nach|von|mit|de|du|des|del|di|da|en|après|con)\s|\s?\(/iu)[0]!.trim().split(/\s+/);
        return /^(?:French|Spanish|Italian|Portuguese)$/.test(mine ?? "") ? words[0]! : words.at(-1)!;
      };
      for (const about of new Set(on.about.flatMap((a) => [a, main(a)]))) {
        const full = check({ ...s, claim: `${about}: ${rest}` }, block.kind, about);
        // With the figures in place, only an unknown name can be left, and then that is what to say.
        if (!full.look || (full.names && !full.mixed && !full.opposite && full.figures.every((f) => f.found))) return full;
      }
      return line;
    };
    const ids = block.said.map((s, i) => lines.push(names ? { text: s.text, state: "skip", figures: [], places: [], look: false } : withLinks(read(s, i), unread(s))) - 1);
    blocks.push({ kind: block.kind, lines: ids });
    last = block.kind;
  }
  const checked = lines.filter((l) => l.state !== "skip");
  return { blocks, lines, checked: checked.length, look: checked.filter((l) => l.look).length };
}

/** The names of new files among descriptions of changes. Only those: what a change writes into a file has to be checked. */
export const newFileNames = (summaries: string[]): string[] => summaries.flatMap((s) => /^(?:Create|Make) (?:a |an )?(?:new )?(?:Markdown )?(?:document|spreadsheet|presentation|note|file)(?: called)? ["“](.+?)["”](?=$|,| \(| in )/u.exec(s.trim())?.[1] ?? []);

/** The arguments of a tool that hold words for the file. What to look for, colours, places and names of files are not in here. */
const WORDS_IN = new Set(["content", "markdown", "text", "title", "subtitle", "body", "bullets", "points", "body_right", "notes", "items", "rows", "values", "value", "replace", "elements", "slides", "cells"]);

/**
 * What proposed changes would put into a file, as text the check can read: a figure is best checked before it is in
 * the file. A row of a table stays one line, so a figure keeps the words it belongs to.
 */
export function proposedText(calls: { arguments: Record<string, unknown> }[]): string {
  const out: string[] = [];
  const plain = (v: unknown): v is string | number => (typeof v === "string" && !/^\s*=/.test(v)) || typeof v === "number";
  const read = (v: unknown): void => {
    if (typeof v === "string") {
      if (v.trim() && plain(v)) out.push(v.trim());
    } else if (Array.isArray(v)) {
      if (v.length > 1 && v.some((x) => typeof x === "number" || (typeof x === "string" && x.length < 200)) && v.every((x) => x === null || typeof x !== "object")) {
        // A list of points is not a row: each one says something of its own.
        const cells = v.filter(plain).map((x) => String(x).trim()).filter(Boolean);
        if (cells.some((c) => c.split(/\s+/).length > 7)) cells.forEach((c) => out.push(`- ${c}`));
        else if (cells.length) out.push(cells.join(", "));
      } else v.forEach(read);
    } else if (v && typeof v === "object") {
      const given = Object.entries(v).filter(([k]) => WORDS_IN.has(k));
      // The title of a slide is the heading of what follows, wherever the model put it. A figure in it is still checked.
      const title = "layout" in v && given.find(([k, x]) => k === "title" && typeof x === "string" && x.trim() && !/\d/.test(x));
      if (title) out.push(`### ${String(title[1]).replace(/\s+/g, " ").trim()}`);
      for (const [k, x] of [...given.filter(([k]) => k !== "notes"), ...given.filter(([k]) => k === "notes")]) if (!title || k !== "title") read(x);
    }
  };
  for (const c of calls) read(c.arguments);
  return out.join("\n\n");
}
