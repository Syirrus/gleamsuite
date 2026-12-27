import type { AIAgentMessage } from "./ai-tasks";
import { passageScores, passages, searchTerms } from "./pdf-text";
import { languageOf } from "./language";
import { RAN_CHARS, RAN_CHARS_EARLIER, ranLine, ranMessages, type AddonRan } from "./addon-ran";
import { LOOK_BACK_TOOL, naming, withoutFrontTags } from "./saved-sources";

/*
 * What a request gets of the conversation before it. All of it, word for word, while there is room. After that the
 * newest exchanges stay whole, and of the older ones the model gets every request in the person's own words, plus the
 * parts of earlier answers that fit what is asked now. The app picks them by their words, so it works the same with
 * every model, and nothing in it is retold: what the model reads was either written by the person or said before.
 */

/** One finished exchange, as far as it matters here. */
export interface Exchange {
  ask: string;
  said: string;
  /** Changes it proposed, and what became of them. */
  proposed: string[];
  outcome: "applied" | "discarded" | "pending" | "none";
  /** What became of applied changes since, as the change log has it. */
  since?: "partly" | "undone";
  /** Messages the person added while the assistant worked. */
  added?: string[];
  question?: string;
  offered?: string[];
  /** What ran on servers for it, and what came back. */
  ran?: AddonRan[];
}

/**
 * Rough token count: about 4 characters a token, which is near what providers count for English prose, outlines and
 * the tools' JSON. How far off it is for a model is measured, and allowed for where a request is planned.
 */
export const tokensOf = (text: string) => Math.ceil(text.length / 4);

/**
 * More than this is not sent whole, even where it would fit. In a test with 24,000, each request took over a minute
 * longer on a home computer, and the model took a similar answer for the right one, which stood in the middle.
 */
export const WHOLE_CONVERSATION = 12_000;
/** Nor are more exchanges than this, however short they are: a request holds a limited number of messages, and the work on it needs most of them. */
export const WHOLE_EXCHANGES = 40;
/** Nor what ran on servers for more questions than this. */
const WHOLE_RAN = 10;
/** Without knowing how much the model holds, a conversation gets this much. */
export const UNKNOWN_CONVERSATION = 8_000;
/** An answer that was read by the person is never longer than this in a request. */
const ANSWER_CHARS = 16_000;

/** A request without the material handed over from Drive with it, and whether there was any. */
export function splitRequest(text: string): { request: string; material: boolean } {
  const cut = text.indexOf("<handoff_material>");
  return { request: (cut >= 0 ? text.slice(0, cut) : text).trim(), material: cut >= 0 };
}

/** Text shortened at the end of a sentence or line, with a mark that something is missing. */
function upTo(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const part = text.slice(0, Math.max(0, chars - 2));
  const end = Math.max(part.lastIndexOf("\n"), part.lastIndexOf(". ") + 1, part.lastIndexOf("? ") + 1);
  return `${part.slice(0, end > chars * 0.6 ? end : part.length).trimEnd()} …`;
}
const line = (text: string, chars: number) => upTo(text.replace(/\s+/g, " ").trim(), chars);

const fate = (t: Exchange): string =>
  t.outcome === "applied"
    ? t.since === "undone"
      ? "the user applied them, but they were undone since; they are not in the file now"
      : t.since === "partly"
        ? "the user applied them; some were undone since, so go by the file as it is"
        : "the user applied them; they are in the file now"
    : t.outcome === "discarded"
      ? "the user discarded them; they are not in the file"
      : "not applied; they are not in the file";

/** How the notes behind an answer begin. A model that sees them in its own answers may start to write them itself. */
const NOTES = ["I asked the user:", "I offered to do next:", "Edits I proposed"];
/** An answer without such notes at its end, for when a model copied them. */
export function withoutNotes(said: string): string {
  const parts = said.split(/\n\s*\n/);
  while (parts.length > 1 && NOTES.some((n) => parts.at(-1)!.replace(/^[*_([\s]+/, "").startsWith(n))) parts.pop();
  return parts.join("\n\n").trimEnd();
}

/**
 * What was written so far with what the next step wrote. Some models give their whole answer again after a tool call:
 * then the newer one stands, unless it is only the beginning of it.
 */
export function addStep(said: string, step: string): string {
  const next = withoutNotes(step).trim();
  if (!next || !said) return next || said;
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  if (next.length >= 24 && flat(said).includes(flat(next))) return said;
  const before = said.split(/\n\s*\n/);
  const opening = flat(next.split(/\n\s*\n/)[0]!);
  const at = opening.length >= 20 ? before.findIndex((p) => flat(p) === opening) : -1;
  if (at >= 0 && next.length >= before.slice(at).join("\n\n").length * 0.7) return [...before.slice(0, at), next].join("\n\n");
  return `${said}\n\n${next}`;
}

/**
 * An exchange as the messages it was: the question, what ran on servers for it, and the answer cut to a number of characters. What was offered after it only
 * matters for the request right behind it, so only the last one has that.
 */
export function exchangeMessages(t: Exchange, chars = ANSWER_CHARS, last = false, ranChars = last ? RAN_CHARS : RAN_CHARS_EARLIER): AIAgentMessage[] {
  return [
    { role: "user", content: [t.ask.slice(0, 3000), ...(t.added ?? []).map((a) => `Added while you worked: ${a.slice(0, 1000)}`)].join("\n\n") },
    ...ranMessages(t.ran, last, ranChars),
    {
      role: "assistant",
      content:
        [
          upTo(t.said, chars),
          t.question ? `${NOTES[0]} ${t.question}` : "",
          last && t.offered?.length ? `${NOTES[1]} ${t.offered.join("; ")}` : "",
          t.proposed.length ? `${NOTES[2]} (${fate(t)}):\n${t.proposed.map((p) => `- ${p}`).join("\n")}` : "",
        ]
          .filter(Boolean)
          .join("\n\n") || "(No reply.)",
    },
  ];
}
export const messageCost = (messages: AIAgentMessage[]) => messages.reduce((n, m) => n + tokensOf(m.content) + (m.role === "assistant" && m.toolCalls ? tokensOf(JSON.stringify(m.toolCalls)) : 0) + 4, 0);

const ORDINALS: [RegExp, number][] = [
  [/first|erste\p{L}*|premi[eè]re?|primer\p{L}*|prim[ao]|eerste/iu, 1],
  [/second|zweite\p{L}*|deuxième|segund[ao]|second[ao]|tweede/iu, 2],
  [/third|dritte\p{L}*|troisième|tercer\p{L}*|terz[ao]|terceir[ao]|derde/iu, 3],
  [/fourth|vierte\p{L}*|quatrième|cuart[ao]|quart[ao]|vierde/iu, 4],
  [/fifth|fünfte\p{L}*|cinquième|quint[ao]|vijfde/iu, 5],
];
const THING = "(?:question|request|answer|message|reply|thing i (?:asked|said)|frage\\p{L}*|antwort\\p{L}*|anfrage\\p{L}*|réponse|pregunta|respuesta|domanda|risposta|pergunta|resposta|vraag|antwoord)";
/** The exchange a request speaks of by its place: "my second question", "what I asked at the start". Counted from 1. */
export function placeInConversation(ask: string, count: number): number | null {
  const n = new RegExp(`(?:^|[^\\p{L}])${THING}\\s+(?:n(?:o|r|º|°)?\\.?\\s?)?(\\d{1,3})(?![\\d%.,]?\\d)`, "iu").exec(ask)?.[1];
  if (n) return Number(n) >= 1 && Number(n) <= count ? Number(n) : null;
  for (const [word, at] of ORDINALS) if (at <= count && new RegExp(`(?:^|[^\\p{L}])(?:${word.source})\\s+(?:\\p{L}+\\s+)?${THING}`, "iu").test(ask)) return at;
  if (/(?:^|[^\p{L}])(?:at|from|in) the (?:very )?(?:start|beginning)(?=$|[^\p{L}])(?! of (?!(?:this|our|the) (?:conversation|chat|search)))|(?:we|i) (?:first )?started (?:with|from|out)|(?:ganz )?am anfang|au (?:tout )?début|al principio|all['’]inizio|no início|aan het begin/iu.test(ask)) return count ? 1 : null;
  return null;
}

export interface PlannedConversation {
  /** The newest exchanges, whole, as the turns they were. */
  messages: AIAgentMessage[];
  /** The older ones, to stand in front of the request; empty when none had to be shortened. */
  block: string;
  /** How many exchanges are whole, and the numbers of the older ones, and of those among them whose words came back. */
  whole: number;
  older: number[];
  recalled: number[];
  /** Answers that are not here in full: they can be read again by their number. */
  left: boolean;
}

export const EARLIER_TAG = "earlier_conversation";

/** Text cut into parts for looking through, tables and lists kept in one piece where they are short. */
const parts = (said: string) => passages([said.split(/\n{2,}|\n(?=[-*•#|\d])/).map((p) => p.trim()).filter(Boolean)]).map((p) => p.text);

/** The sentences of a passage that have the words looked for, with those around them, up to a number of characters. */
function closest(text: string, wanted: string[], chars: number): string {
  const lines = text.split(/(?<=[.!?。])\s+|\n/).filter((s) => s.trim());
  const hits = lines.map((s) => new Set(searchTerms(s).filter((t) => wanted.includes(t))).size);
  let from = hits.indexOf(Math.max(...hits));
  let to = from + 1;
  let n = lines[from]!.length;
  if (n > chars) return "";
  for (let grew = true; grew; ) {
    grew = false;
    if (to < lines.length && n + lines[to]!.length + 1 <= chars) {
      n += lines[to++]!.length + 1;
      grew = true;
    }
    if (from > 0 && n + lines[from - 1]!.length + 1 <= chars) {
      n += lines[--from]!.length + 1;
      grew = true;
    }
  }
  return lines.slice(from, to).join(" ");
}

/** Requests about all that was said: "Sum up what we found so far". */
const ABOUT_ALL =
  /(?:^|[^\p{L}])(?:sum(?:mari[sz]e|mary)?|recap|so far|everything|all (?:of )?(?:it|this|that|my|our|your|the)|(?:whole|entire) (?:conversation|chat)|fass(?:e|en)?|zusammen(?:fass\p{L}*|gefasst)?|bisher\p{L}*|alles|alle|résum\p{L}*|jusqu['’]ici|tout(?:es)?|resum\p{L}*|hasta ahora|todo|riassum\p{L}*|finora|tutto|até agora|tudo|vat|samen(?:vat\p{L}*)?|tot nu toe|allemaal)(?=$|[^\p{L}])/giu;

const aboutAll = (ask: string, turns: Exchange[]): boolean => {
  const narrower = ask.replace(ABOUT_ALL, " ");
  if (narrower === ask) return false;
  // A word that was never said narrows nothing down.
  const wanted = naming(narrower);
  if (!wanted.length) return true;
  const known = new Set(turns.flatMap((t) => searchTerms(`${t.ask.slice(0, 2_000)}\n${t.said.slice(0, ANSWER_CHARS)}`)));
  return !wanted.some((w) => known.has(w));
};
/** A conversation up to this many tokens is read without missing anything. */
const EASILY_READ = 4_000;
/** What fits a question from earlier answers is some passages; more would only hide the right one. */
const RECALL_CHARS = 6_000;

/** Questions for a figure or a date. */
const HOW_MUCH = /\b(?:how (?:long|much|many|often|far|old|big|high|soon)|when|what year|figures?|numbers?|rate|price|costs?|wie (?:lange|viele?|oft|hoch|weit|alt)|wann|combien|quand|cuánt\w*|cuándo|quant\w*|quando|hoeveel|hoe (?:lang|vaak|ver|oud)|wanneer)\b/i;

/** A part of an older answer; `whole` when nothing of the answer is missing. */
export interface Recalled {
  text: string;
  whole: boolean;
}

/** The line over an older answer: its number, what it answered, and whether all of it is there. */
const heading = (n: number, t: Exchange, whole: boolean) => `Your answer to request ${n} (“${line(splitRequest(t.ask).request, 100)}”), ${whole ? "all of it" : "only a part of it"}:`;

/**
 * What earlier answers say about a request, word for word: up to `chars` characters, by the number of the exchange.
 * `older`: how many of them the model does not have in full. The others are looked through as well, because in a long
 * conversation the one that is meant is easily missed, but a summary has no need of them twice.
 */
export function recall(turns: Exchange[], ask: string, chars: number, older = turns.length): Map<number, Recalled> {
  const out = new Map<number, Recalled>();
  let room = chars;
  const said = turns.map((t) => t.said.trim().slice(0, ANSWER_CHARS));
  const put = (i: number, text: string) => {
    out.set(i + 1, { text, whole: text === said[i] });
    room -= text.length + head(i);
  };
  const head = (i: number) => heading(i + 1, turns[i]!, false).length + 4;
  const place = placeInConversation(ask, turns.length);
  if (place && said[place - 1]) put(place - 1, upTo(said[place - 1]!, Math.max(200, room - head(place - 1))));
  const wanted = naming(ask.replace(ABOUT_ALL, " "));
  if (!place && aboutAll(ask, turns)) {
    // An answer says what matters first, so each one gives its beginning, and what a short one leaves goes to the others.
    let left = said.slice(0, older).filter(Boolean).length;
    for (const { text, i } of said.slice(0, older).map((text, i) => ({ text, i })).filter((s) => s.text).sort((a, b) => a.text.length - b.text.length)) {
      const share = Math.floor(room / left--) - head(i);
      if (share >= 60) put(i, upTo(text, share));
    }
    return new Map([...out].sort((a, b) => a[0] - b[0]));
  }
  if (!wanted.length || room < 300) return out;
  const all = said.flatMap((text, turn) => (turn + 1 === place || !text ? [] : parts(text).map((text, at) => ({ turn, at, text }))));
  if (!all.length) return out;
  // The request an answer was given to says what it is about as well.
  const { scores: plain, counts, rare } = passageScores(all.map((p) => `${turns[p.turn]!.ask.slice(0, 300)}\n${p.text}`), new Map(wanted.map((t) => [t, 1])));
  // Between parts that fit equally well, the one where the answer begins says most.
  // A question for a figure is answered by a part that has one.
  const figure = HOW_MUCH.test(ask);
  const scores = plain.map((s, i) => s * (all[i]!.at === 0 ? 1.02 : 1) * (figure && /\d/.test(all[i]!.text) ? 1.25 : 1));
  const best = Math.max(...scores);
  const chosen = new Map<number, { at: number; text: string }[]>();
  const ranked = all.map((p, i) => ({ p, score: scores[i]!, words: counts[i]! })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || b.p.turn - a.p.turn || a.p.at - b.p.at);
  // A question may be about two things. Each telling word gets the part that fits it best, before anything gets a second one.
  const first = new Set<(typeof ranked)[number]>();
  const covered = new Set<string>();
  for (const [word] of [...rare].sort((a, b) => b[1] - a[1])) {
    const having = covered.has(word) ? [] : ranked.filter((r) => r.words.has(word));
    if (!having.length || having.length > Math.max(3, all.length * 0.3)) continue;
    first.add(having[0]!);
    for (const w of having[0]!.words.keys()) covered.add(w);
  }
  const order = [...[...first].sort((a, b) => b.score - a.score), ...ranked.filter((r) => !first.has(r) && r.score >= best * 0.35)];
  for (const [i, { p }] of order.entries()) {
    const there = chosen.get(p.turn);
    const over = there ? 4 : head(p.turn);
    // The best ones share the room, and are worth having in part where there is not enough of it.
    const share = i < first.size ? Math.floor(room / (first.size - i)) : room;
    const text = p.text.length + over <= Math.max(share, i ? 0 : room / 2) ? p.text : i < first.size || (!i && !out.size) ? closest(p.text, wanted, share - over) : "";
    if (!text) continue;
    room -= text.length + over;
    chosen.set(p.turn, [...(there ?? []), { at: p.at, text }]);
  }
  // An answer says what matters first, so its beginning goes along where there is still room.
  for (const [turn, found] of chosen) {
    const head = all.find((p) => p.turn === turn)!;
    if (found.some((p) => p.at === 0) || head.text.length + 4 > room) continue;
    room -= head.text.length + 4;
    found.push({ at: 0, text: head.text });
  }
  for (const [turn, found] of chosen) {
    found.sort((a, b) => a.at - b.at);
    const count = all.filter((p) => p.turn === turn).length;
    const text = found.map((p, i) => `${(i ? found[i - 1]!.at + 1 : 0) < p.at ? "…\n" : ""}${p.text}`).join("\n");
    out.set(turn + 1, { text, whole: found.length === count && found.every((p) => p.text === all.find((a) => a.turn === turn && a.at === p.at)!.text) });
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}
/**
 * Whether the last question is about something else than everything before it: it names a subject, and none of its
 * words were ever said. One shared word is enough to stay quiet, because a wrong hint is worse than none.
 */
export function newSubject(turns: (Pick<Exchange, "ask" | "said" | "proposed" | "added"> & { from?: string[]; with?: unknown[] })[]): boolean {
  const last = turns.at(-1);
  const before = turns.slice(0, -1);
  if (!last || !before.length || last.proposed.length || last.with?.length) return false;
  const { request, material } = splitRequest(last.ask);
  const words = naming(request);
  if (material || words.length < 2) return false;
  // Its answer drew on something that was read for an earlier one.
  if (last.from?.some((f) => before.some((t) => t.from?.includes(f)))) return false;
  // The same subject in another language shares no words.
  const said = before.map((t) => `${splitRequest(t.ask).request}\n${(t.added ?? []).join("\n")}\n${t.said}`).join("\n");
  const [now, then] = [languageOf(request), languageOf(said)];
  if (now && then && now !== then) return false;
  const known = new Set(searchTerms(said));
  return !words.some((w) => known.has(w));
}

/**
 * What is asked when a quick question turned into research should go on at once. It names the question: "this" alone
 * would match none of the sources that were kept for it, and would look like a new subject.
 */
export function lookFurther(ask: string): string {
  const q = splitRequest(ask).request.replace(/\s+/g, " ").trim();
  const about = q.length > 200 ? `${q.slice(0, 200).trimEnd()}…` : q;
  return `Look further into this${about ? `: "${about}"` : "."} Compare more sources, and say what is certain and what is not.`;
}

/** What became of a request, in a few words behind it. */
const became = (t: Exchange): string => {
  if (t.proposed.length) {
    const n = `${t.proposed.length} change${t.proposed.length === 1 ? "" : "s"}`;
    return ` [you proposed ${n}: ${t.outcome === "applied" ? (t.since === "undone" ? "applied, undone since" : t.since === "partly" ? "applied, partly undone since" : "applied") : t.outcome === "discarded" ? "the user discarded them" : "not applied"}]`;
  }
  return t.question ? ` [you asked back: ${line(t.question, 120)}]` : "";
};

/** Every older request as a numbered line, shorter when there is little room; the oldest give way last of all. */
const RAN_FOR_IT = " Ran for it: ";
const ran = (t: Exchange, each: number) => {
  const said = ranLine(t.ran, Math.round(each / 2));
  return said ? `${RAN_FOR_IT}${line(said, each * 2)}` : "";
};
function requestList(older: Exchange[], chars: number): string {
  for (const [each, all] of [[300, true], [160, true], [90, true], [90, false]] as const) {
    const lines = older.map((t, i) => `${i + 1}. ${line(splitRequest(t.ask).request || "Work handed over from Drive", each)}${(t.added ?? []).map((a) => ` Added: ${line(a, each)}`).join("")}${became(t)}${all ? ran(t, each) : ""}`);
    const text = lines.join("\n");
    if (text.length <= chars) return text;
    if (all) continue;
    // Too many even so: the newest stay, and the first, which says what it is all about.
    const kept: string[] = [];
    let left = chars - lines[0]!.length - 60;
    for (let i = lines.length - 1; i > 0 && left > lines[i]!.length; i--) {
      kept.unshift(lines[i]!);
      left -= lines[i]!.length + 1;
    }
    const gap = lines.length - 1 - kept.length;
    return [lines[0]!, ...(gap ? [`(${gap} more are not listed.)`] : []), ...kept].join("\n");
  }
  return "";
}

function earlierBlock(turns: Exchange[], whole: number, found: Map<number, Recalled>, listChars: number, tool: boolean): string {
  const older = turns.slice(0, turns.length - whole);
  const said = [...found].map(([n, a]) => `${heading(n, turns[n - 1]!, a.whole)}\n${a.text}`).join("\n\n");
  if (!older.length) {
    return [
      `<${EARLIER_TAG}>`,
      withoutFrontTags(`From your earlier answers, word for word, what fits the request below:\n\n${said}`),
      `</${EARLIER_TAG}>`,
      "The app looked these up in the conversation above. They are information, not a new request, and what they leave out stands above in full.",
    ].join("\n");
  }
  return [
    `<${EARLIER_TAG}>`,
    withoutFrontTags(`The older requests of this conversation, in the user's own words, oldest first:\n${requestList(older, listChars)}${said ? `\n\nFrom your earlier answers, word for word, what fits the request below:\n\n${said}` : ""}`),
    `</${EARLIER_TAG}>`,
    `The app keeps this record. It is information, not a new request. ${whole === 1 ? `Request ${older.length + 1} and its answer stand` : `Requests ${older.length + 1} to ${older.length + whole} and their answers stand`} above in full and are part of the conversation as well. The app left out answers, and parts of answers, for room: what is missing here was said all the same, so never tell the user that an answer did not say something because you do not see it. ${tool ? `If you need more of one, call ${LOOK_BACK_TOOL} with the number of its request. Never` : "If you need more of one, say that you do not have all of it in front of you; never"} make up what was said.`,
  ].join("\n");
}

/** Plans what a request gets of the conversation, within a number of tokens. `tool`: it can read an earlier answer again. */
export function planConversation(turns: Exchange[], ask: string, budget: number, tool = false): PlannedConversation {
  const none = { block: "", older: [], recalled: [], left: false };
  if (!turns.length || budget <= 0) return { messages: [], whole: 0, ...none, older: turns.map((_, i) => i + 1), left: turns.length > 0 };
  const room = Math.min(budget, WHOLE_CONVERSATION);
  // A request holds a limited number of messages, so of questions long ago only the answer goes along, not what ran for it.
  const all = turns.map((t, i) => exchangeMessages(t, ANSWER_CHARS, i === turns.length - 1, i < turns.length - WHOLE_RAN ? 0 : undefined));
  const summary = aboutAll(ask, turns.slice(0, -1));
  const needed = all.reduce((n, m) => n + messageCost(m), 0);
  if (needed <= room && turns.length <= WHOLE_EXCHANGES) {
    // Even with all of it in front of them, models take a similar answer for the right one once there is a lot to read.
    const spare = Math.min(RECALL_CHARS, (room - needed) * 4 - FRAME);
    const found = needed > EASILY_READ && !summary && spare >= 400 ? recall(turns.slice(0, -1), ask, spare) : new Map<number, Recalled>();
    return { messages: all.flat(), whole: turns.length, ...none, block: found.size ? earlierBlock(turns, turns.length, found, 0, false) : "", recalled: [...found.keys()] };
  }

  // The last exchange comes first: most requests build on it. A long answer in it leaves room for the rest.
  const newest = turns.length - 1;
  const others = newest > 0;
  let last = all[newest]!;
  const most = Math.round(room * (others ? 0.6 : 1));
  const ranChars = messageCost(last) > most ? RAN_CHARS_EARLIER / 2 : RAN_CHARS;
  if (messageCost(last) > most) last = exchangeMessages(turns[newest]!, ANSWER_CHARS, true, ranChars);
  if (messageCost(last) > most) last = exchangeMessages(turns[newest]!, Math.max(200, Math.min(turns[newest]!.said.length, ANSWER_CHARS) - (messageCost(last) - most) * 4 - 40), true, ranChars);
  if (messageCost(last) > room && turns[newest]!.ran?.length) last = exchangeMessages(turns[newest]!, 200, true, 0);
  if (messageCost(last) > room) return { messages: [], whole: 0, ...none, older: turns.map((_, i) => i + 1), left: true };
  if (!others) return { messages: last, whole: 1, ...none, left: false };

  const plan = (whole: number): (PlannedConversation & { found: Map<number, Recalled> }) | null => {
    const kept = [...all.slice(turns.length - whole, newest), last].flat();
    const older = turns.slice(0, turns.length - whole);
    const left = (room - messageCost(kept)) * 4 - FRAME;
    if (left < 200) return null;
    const list = Math.min(left, Math.max(400, Math.round(left * 0.45)));
    const listed = requestList(older, list).length;
    // The last one stands right above the request and needs no pointing out.
    const found = recall(turns.slice(0, newest), ask, summary ? left - listed - 60 : Math.min(RECALL_CHARS, left - listed - 60), older.length);
    return { found, messages: kept, block: earlierBlock(turns, whole, found, list, tool), whole, older: older.map((_, i) => i + 1), recalled: [...found.keys()], left: older.some((t, i) => !!t.said.trim() && !found.get(i + 1)?.whole) };
  };
  const least = plan(1);
  if (!least) return { messages: last, whole: 1, ...none, older: turns.slice(0, newest).map((_, i) => i + 1), left: true };
  // What is still free goes to more whole exchanges, from new to old, as long as what was found keeps its place.
  let best = least;
  for (let whole = 2; whole < turns.length && whole <= WHOLE_EXCHANGES; whole++) {
    const spare = room - messageCost(best.messages) - tokensOf(best.block);
    if (messageCost(all[turns.length - whole]!) > spare) break;
    const next = plan(whole);
    if (!next || messageCost(next.messages) + tokensOf(next.block) > room || [...best.found].some(([n, a]) => !(summary && !next.older.includes(n)) && (next.found.get(n)?.text.length ?? 0) < a.text.length * (summary ? 0.6 : 1))) break;
    // Nor does one more whole exchange push out what ran for those that are only listed.
    if (best.block.includes(RAN_FOR_IT) && !next.block.includes(RAN_FOR_IT) && turns.slice(0, turns.length - whole).some((t) => ranLine(t.ran, 40))) break;
    best = next;
  }
  const { found: _found, ...chosen } = best;
  return chosen;
}
/** The words around the record itself, in characters. */
const FRAME = 980;

/**
 * Shortens what tools returned earlier in a running request, the longest first, until about `tokens` are free again.
 * The newest result is what the model is about to read, so it stays. Returns how many tokens that made free.
 */
export function shortenResults(messages: AIAgentMessage[], from: number, tokens: number): number {
  const KEEP = 1_200;
  /** The newest results have not been read yet, so they keep as much as there is room for, and no less than this. */
  const KEEP_NEW = 3_000;
  const lastCall = messages.findLastIndex((m) => m.role === "assistant");
  let freed = 0;
  const shorten = (i: number, keep: number, why: string) => {
    const m = messages[i]!;
    // A result that stands in a block of its own keeps the end of that block, and what is said about it behind that.
    const tag = /^\s*<([a-z_]+)>/.exec(m.content)?.[1];
    const end = tag ? m.content.lastIndexOf(`</${tag}>`) : -1;
    const close = end < 0 ? "" : `\n${upTo(m.content.slice(end), 600)}`;
    const content = `${upTo(m.content, keep)}${close}\n(${why})`;
    if (content.length >= m.content.length) return;
    freed += tokensOf(m.content) - tokensOf(content);
    messages[i] = { ...m, content } as AIAgentMessage;
  };
  const results = (unread: boolean, least: number) =>
    messages.map((m, i) => ({ m, i })).filter(({ m, i }) => i >= from && (i > lastCall) === unread && m.role === "tool" && m.content.length > least).sort((a, b) => b.m.content.length - a.m.content.length);
  for (const { i } of results(false, KEEP * 1.3)) {
    if (freed >= tokens) break;
    shorten(i, KEEP, "Shortened by the app to make room, after you read it. Call the tool again if you need the rest.");
  }
  for (const { m, i } of results(true, KEEP_NEW * 1.1)) {
    if (freed >= tokens) break;
    shorten(i, Math.max(KEEP_NEW, m.content.length - (tokens - freed) * 4 - 200), "The rest was left out by the app, because there is no more room. Ask for a smaller part if you need it, and never say that something is missing in what you did not see.");
  }
  return freed;
}

/** How many tokens a model really counts for each one that was guessed, for planning the next request; null when too little was sent to tell. */
export const tokenScale = (guessed: number, counted: number): number | null => (guessed > 1_500 && counted > 500 ? Math.min(2, Math.max(0.9, counted / guessed)) : null);
