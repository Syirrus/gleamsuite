/** What the person wrote about a sentence that is not right as it stands: what is off, or how to say it instead. */
export interface Correction {
  /** The sentence as the answer has it. */
  text: string;
  note: string;
  /** Where they found it: an address, or the name of a file. */
  source?: string;
  /** The assistant was asked to correct its answer with it. */
  sent?: boolean;
}

export const CORRECTION_CHARS = 2_000;
export const CORRECTION_SOURCE_CHARS = 500;

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max).trimEnd()}…` : s);
const one = (s: string) => s.replace(/\s+/g, " ").trim();
const ended = (s: string) => (/[.!?…]["”']?$/.test(s) ? s : `${s}.`);

/** The first words of such a request, by which its answer is known later. */
const ANSWER_ASK = "In your answer ";

/**
 * The request a correction becomes, so nobody has to know how to put it. It is sent in the person's name and shown in
 * the conversation, so it reads as something they could have written. One without a note was only marked as wrong.
 */
export function correctionRequest(list: (Pick<Correction, "text" | "source"> & { note?: string })[], where: "answer" | "file"): string {
  const several = list.length > 1;
  const items = list.map((c, i) =>
    [`${several ? `${i + 1}. ` : ""}"${cut(one(c.text), 400)}"`, c.note ? `My correction: ${ended(one(c.note))}` : "It is wrong. Leave it out, or say what the sources say instead.", ...(c.note && c.source ? [`Where I found it: ${one(c.source)}`] : [])].join("\n"),
  );
  const sources = list.filter((c) => c.note && c.source).length;
  const what = several ? "these sentences are" : "this sentence is";
  const check = sources ? `Open ${sources > 1 ? "each source" : "the source"} I name and check it. If it says something else, tell me so in one line first, and then put a line with only --- under that. ` : "";
  const how = list.some((c) => c.note) ? `Use my wording where I give it. Say no more than my correction${sources ? " and its source" : ""} says. ` : "";
  return where === "file"
    ? `In this file ${what} not right:\n\n${items.join("\n\n")}\n\n${check}${how}Change only ${several ? "these places" : "this place"}, and any other that repeats the mistake. A section "Fact check" at the end is the record of an earlier check, so leave that as it is.`
    : `${ANSWER_ASK}${what} not right:\n\n${items.join("\n\n")}\n\n${check}${how}Then write the whole answer ${several ? "these are" : "this is"} from again. Change nothing else in it, and do not talk about the correction.`;
}

/** A corrected answer to be kept: what was said about the correction before it is left out. */
export function answerToKeep(ask: string, said: string): string {
  if (!ask.startsWith(ANSWER_ASK)) return said;
  const m = /^[ \t]*(?:-{3,}|\*{3,})[ \t]*$/m.exec(said);
  const rest = m ? said.slice(m.index + m[0].length).trim() : "";
  // A line further down only parts the answer itself.
  return m && rest.length > m.index ? rest : said;
}

/** For requests after that: the old sentence must not come back, and the correction is what counts. */
export const correctionNote = (c: Correction): string => `not "${cut(one(c.text), 300)}" but, as the user corrected it: "${cut(one(c.note), 600)}"${c.source ? ` (source: ${cut(one(c.source), 300)})` : ""}`;
