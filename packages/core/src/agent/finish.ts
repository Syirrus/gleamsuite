import { Cover, checkFacts, mapToKeep, programIn, withoutPrograms, type DocSource, type LabelledWord, type AIHeldReason, type WebResult } from "../index";
import type { AgentTools, RunRecord } from "./host";
import type { Turn } from "./turns";

/* What is made of a run once its loop has ended, the same in the browser and on the server. */

/** Works without https too, where the browser's own maker of ids is switched off. */
export const newKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

/** The pages an answer drew on: those it links to, or else the pages it read; one each, a handful at most. */
function sourcesOf(said: string, found: WebResult[]): { title: string; url: string; discovered?: boolean }[] {
  const unique = found.filter((r, i) => found.findIndex((o) => o.url === r.url) === i);
  const cited = unique.filter((r) => said.includes(r.url));
  return (cited.length ? cited : unique.filter((r) => r.text)).slice(0, 8).map((r) => ({ title: r.title, url: r.url, ...(r.discovered ? { discovered: true } : {}) }));
}
/** Whether an answer says that it went by this file or page. */
const namesDoc = (said: string, d: DocSource) => {
  const name = d.title.toLowerCase();
  const plain = name.replace(/\.[a-z0-9]{1,5}$/, "");
  const text = said.toLowerCase();
  return (!!d.url && said.includes(d.url)) || text.includes(name) || (plain.length >= 6 && text.includes(plain));
};
/** Of the words that only went as labels, those that stand in an exchange. With none of them, one still tells that there were some. */
function hidIn(text: string, hid: LabelledWord[], one = true): LabelledWord[] {
  const there = new Set(new Cover(hid.map((w) => ({ ...w, id: `${w.kind} ${w.n}` }))).hits(text, true).map((h) => h.word.id));
  const own = hid.filter((w) => there.has(`${w.kind} ${w.n}`));
  return own.length || !one ? own.slice(0, 200) : hid.slice(0, 1);
}
/** Whether an exchange says of every hidden word in it that it was one: also in its commands, its questions and the like. */
function allSaid(turn: Turn, hid: LabelledWord[]): boolean {
  const { hid: kept, ...all } = turn;
  return hid.length < 200 && (!hid.length || hidIn(JSON.stringify(all), hid, false).every((w) => kept?.some((k) => k.kind === w.kind && k.n === w.n)));
}
/** Words of a sentence about the conversation itself, such as "Your second question was…". */
const OF_THE_TALK = /\b(?:you asked|your (?:\w+ )?(?:question|request)s?|i (?:said|answered|told)|(?:my|no) (?:\w+ )?answers?|(?:this|our) conversation|if you'?d like|(?:deine|ihre) (?:\w+ )?frage|(?:meine|unser(?:em)?) (?:\w+ )?(?:antwort|gespräch)|ta question|votre question|ma réponse|tu pregunta|mi respuesta)\b/i;
/**
 * Whether an answer states something that is neither from a source, nor in the list the model was given, nor said
 * before in this conversation by an answer that had something to go by.
 */
const unbacked = (said: string, outline = "", turns: Turn[] = []) => {
  const known = [outline, ...turns.filter((t) => !t.bare).map((t) => `${t.ask}\n\n${t.said}`)].filter(Boolean).map((text) => ({ title: "", text }));
  // "As I said in answer to question 9" is no figure.
  return checkFacts(turns.length ? said.replace(/\b(?:requests?|questions?|answers?|fragen?|antwort(?:en)?|demandes?|réponses?|preguntas?|respuestas?) \d+/gi, "it") : said, known).lines.some((l) => l.figures.some((f) => !f.found) || (l.state === "none" && !(turns.length && OF_THE_TALK.test(l.text))));
};
/** Passages the user put in quotation marks, long enough to be meant as wording rather than a name. */
const quoted = (text: string) =>
  // Quotes are paired off in order first, so the words between two quoted phrases are never mistaken for a quote.
  [...text.matchAll(/"([^"]*)"|\u201c([^\u201d]*)\u201d/g)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter((q) => q.length >= 15);
const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();

/**
 * The first wording that the user put in quotation marks and that is not in the proposed changes word for word; null
 * when all of it is there. A handed-over request quotes the text it is about, not text to write, so nothing is checked.
 */
export function wordingChanged(asked: string, record: RunRecord, handed: "apply" | "review" | null): string | null {
  if (!record.proposed.length || handed) return null;
  // A change names what it is made to, such as the file that gets another name.
  const written = flat(JSON.stringify(record.proposed.map((p) => [p.call.arguments, p.summary])).replace(/\\"/g, '"'));
  return quoted(asked).find((q) => !written.includes(flat(q))) ?? null;
}

/** Why a person has to look at the proposed changes, whatever the setting says; null when they need not. */
export function mustWait(record: RunRecord, tools: AgentTools | undefined, earlier: Turn[] = []): AIHeldReason | null {
  // What came from the web is checked by a person before it lands in a file, also when an earlier answer brought it.
  if (record.searched || earlier.some((t) => t.sources?.length || t.seen?.length)) return "web";
  return tools?.alwaysReview || tools?.mustReview?.(record.proposed.map((p) => p.call)) ? "always" : null;
}

/** Whether a run left anything to keep in the conversation. */
export const leftSomething = (record: RunRecord) => !!(record.said || record.proposed.length || record.question || record.offered?.length);

/** The finished exchange, as the conversation and Research keep it. Tidies what the record found first. */
export function turnOf(record: RunRecord, o: {
  key: string;
  asked: string;
  /** The version of a program it was asked about. */
  on?: string;
  /** Messages that went into the request on the way. */
  taken: string[];
  outcome: NonNullable<Turn["outcome"]>;
  /** Asked where an answer should have something behind it: on Re:Search, or in a conversation that is kept. */
  sourced: boolean;
  done: boolean;
  attached: boolean;
  /** What the model was shown of the file or Drive. */
  outline?: string;
  turns: Turn[];
}): Turn {
  const outcome = o.outcome === "none" && record.proposed.length ? "pending" : o.outcome;
  if (record.guess && !record.found?.some((r) => r.kept && record.said.includes(r.url))) {
    record.kept = [];
    record.found = record.found?.filter((r) => !r.kept);
  }
  const sources = record.found?.length ? sourcesOf(record.said, record.found) : [];
  const from = [...new Set([...(record.kept ?? []), ...(record.found ?? []).flatMap((r) => r.source ?? [])])];
  // Said by the app itself, since a model does not always admit it.
  const nothingRead = o.sourced && !record.with && o.done && !from.length && !record.found?.length && !record.map && !record.read && !o.attached;
  // A program shows by itself whether it is right.
  const alone = nothingRead && !programIn(record.said) && !record.proposed.length && !record.question && unbacked(withoutPrograms(record.said), o.outline, o.turns) ? (record.kept ? "nothing" : "none") : undefined;
  const seen = (record.found ?? []).filter((r, i, all) => !r.source && r.snippet && all.findIndex((x) => x.url === r.url) === i).slice(0, 20).map((r) => ({ title: r.title, url: r.url, snippet: r.snippet.slice(0, 500), ...(r.date ? { date: r.date } : {}) }));
  const turn: Turn = {
    key: o.key,
    ...(from.length ? { from } : {}),
    ...(seen.length ? { seen } : {}),
    ...(alone ? { bare: alone } : {}),
    ...(record.with ? { with: record.with } : {}),
    ...(record.back?.length ? { back: record.back.slice(0, 500) } : {}),
    ask: o.asked,
    ...(o.on ? { on: o.on } : {}),
    ...(o.taken.length ? { added: o.taken } : {}),
    said: record.said,
    proposed: record.proposed.map((p) => p.summary),
    outcome,
    question: record.question,
    ...(record.offered?.length ? { offered: record.offered } : {}),
    ...(sources.length ? { sources } : {}),
    ...(record.media?.length ? { media: record.media } : {}),
    ...(record.looks?.length ? { looks: record.looks } : {}),
    ...(record.ran?.length ? { ran: record.ran } : {}),
    ...(record.by?.length ? { by: record.by } : {}),
    ...(record.skill ? { skill: record.skill } : {}),
    ...(record.counts?.length ? { counts: record.counts } : {}),
    ...(record.doubt ? { doubt: record.doubt } : {}),
    ...(record.docs?.length ? { docs: record.docs.map((d) => (d.used || !namesDoc(record.said, d) ? d : { ...d, used: true as const })) } : {}),
    ...(record.map ? { map: mapToKeep(record.map) } : {}),
    open: !!record.open,
    ...(record.loose?.length ? { loose: record.loose } : {}),
    ...(record.hid?.length ? { hid: hidIn(`${o.asked}\n\n${record.said}`, record.hid) } : {}),
  };
  return record.labelled && allSaid(turn, record.hid ?? []) ? { ...turn, labelled: true } : turn;
}
