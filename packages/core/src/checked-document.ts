import { checkFacts, type FactSource } from "./fact-check";
import { researchDay, type ResearchCheck } from "./research";

export const FACT_CHECK_HEADING = "Fact check";

/** A document without the account of its own check, which is no statement of it. */
export const withoutFactCheck = (markdown: string): string => markdown.replace(new RegExp(`^#{1,6}\\s+${FACT_CHECK_HEADING}\\s*$[\\s\\S]*`, "m"), "").trimEnd();

/** A bracket in an address would end the link early. */
const bracket = (c: string) => (c === "(" ? "%28" : "%29");
const quoted = (s: string) => `“${s.replace(/[*_`~[\]|\\]/g, "").replace(/\s+/g, " ").trim()}”`;
const said = (n: number, one: string, many: string) => `- ${n} ${n === 1 ? one : many}`;
const linked = (s: string) => (/^https?:\/\/\S+$/i.test(s) ? `[${s.replace(/^https?:\/\/(?:www\.)?/i, "").split("/")[0]}](${s.replace(/[()]/g, bracket)})` : s.replace(/[*_`~[\]|\\]/g, ""));

export interface CheckedDocument {
  title: string;
  answer: string;
  /** What the answer was compared with, and what the person decided. */
  sources: FactSource[];
  checks: Pick<ResearchCheck, "text" | "verdict" | "note" | "source">[];
  at: Date;
}

/**
 * An answer as a document, with an account of its check at the end. It is put together by the app, so no word of the
 * answer changes, and it says plainly what was not looked at.
 */
export function checkedDocument({ title, answer, sources, checks, at }: CheckedDocument): string {
  const result = checkFacts(answer, sources);
  const verdict = new Map(checks.map((c) => [c.text, c]));
  const lines = result.lines.filter((l) => l.state !== "skip");
  const by = (v: ResearchCheck["verdict"]) => lines.filter((l) => verdict.get(l.text)?.verdict === v);
  const right = by("checked");
  const still = [...by("wrong"), ...by("corrected")];
  const open = lines.filter((l) => l.look && !verdict.has(l.text));
  const fine = lines.filter((l) => !l.look && !verdict.has(l.text)).length;
  const here = new Set(lines.map((l) => l.text));
  const corrected = checks.filter((c) => c.verdict === "corrected" && c.note && !here.has(c.text));
  const used = [...new Set(lines.flatMap((l) => (l.places[0] ? [l.places[0].source] : [])))].map((i) => sources[i]!).filter((s) => !s.own && !s.yours);
  const list = (heading: string, items: string[]) => (items.length ? ["", `### ${heading}`, "", ...items.map((t) => `- ${t}`)] : []);
  return [
    /^\s*#\s/.test(answer) ? answer.trim() : `# ${title}\n\n${answer.trim()}`,
    "",
    `## ${FACT_CHECK_HEADING}`,
    "",
    `Checked on ${researchDay(at)}. The app compared the words, figures and quotes of ${lines.length === 1 ? "1 statement" : `${lines.length} statements`} with the sources. What a person decided, and what was left open, is listed here. A source can be wrong too.`,
    "",
    said(fine, "statement did not stand out", "statements did not stand out"),
    ...(right.length ? [said(right.length, "was confirmed by hand", "were confirmed by hand")] : []),
    ...(corrected.length ? [said(corrected.length, "correction was made on the way", "corrections were made on the way")] : []),
    ...(still.length ? [said(still.length, "is marked as not right and still in the text", "are marked as not right and still in the text")] : []),
    ...(open.length ? [said(open.length, "stood out and was not looked at", "stood out and were not looked at")] : []),
    ...list("Not right, and still in the text", still.map((l) => { const c = verdict.get(l.text)!; return `${quoted(l.text)}${c.note ? ` Correction: ${quoted(c.note)}${c.source ? ` (${linked(c.source)})` : ""}` : ""}`; })),
    ...list("Not looked at", open.map((l) => quoted(l.text))),
    ...list("Corrected on the way", corrected.map((c) => `Before: ${quoted(c.text)} Correction: ${quoted(c.note!)}${c.source ? ` (${linked(c.source)})` : ""}`)),
    ...list("Sources", used.map((s) => `${s.url ? `[${s.title.replace(/[[\]]/g, "")}](${s.url.replace(/[()]/g, bracket)})` : s.title}${s.date ? `, ${s.date}` : ""}${s.partial ? " (only the search result was seen)" : ""}`)),
    "",
  ].join("\n");
}
