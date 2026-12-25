import type { Correction, FactSource, ResearchCheck, WebResult } from "../index";

/** What the person said about a sentence they checked. */
export type Verdict = "checked" | "wrong" | Omit<Correction, "text">;

/** Verdicts as they are kept with research. */
export const verdictsOf = (checks: ResearchCheck[]): [string, Verdict][] =>
  checks.map((c) => [c.text, c.verdict === "corrected" ? { note: c.note ?? "", ...(c.source ? { source: c.source } : {}), ...(c.sent ? { sent: true } : {}) } : c.verdict]);
export const correctionsIn = (verdicts: ReadonlyMap<string, Verdict>): Correction[] => [...verdicts].flatMap(([text, v]) => (typeof v === "object" ? [{ text, ...v }] : []));

/** Pages and search results as texts to check against. A page that was not read still has its short description. */
export function webSources(results: WebResult[]): FactSource[] {
  return results.flatMap((r) => {
    const text = r.text ?? r.snippet;
    return text ? [{ title: r.title, url: r.url, text, ...(r.date ? { date: r.date } : {}), ...(r.text ? {} : { partial: true }) }] : [];
  });
}

/** The files in what the assistant got back from reading some in Drive. */
export function fileSources(result: string): FactSource[] {
  return [...result.matchAll(/^#\d+ ([^\n]*?)(?: \([^\n]*\))?:\n<file_content>\n([\s\S]*?)\n<\/file_content>/gm)].map((m) => ({ title: m[1]!, text: m[2]! }));
}

export const sameSource = (a: FactSource, b: FactSource) => (a.url || b.url ? a.url === b.url : a.fileId || b.fileId ? a.fileId === b.fileId : a.title === b.title);

/** Adds texts to those gathered in this conversation. A page read twice for different things keeps both parts. */
export function gather(now: FactSource[], more: FactSource[]): FactSource[] {
  const out = [...now];
  for (const s of more) {
    const i = out.findIndex((o) => sameSource(o, s));
    if (i < 0) out.push(s);
    else if (out[i]!.partial && !s.partial) out[i] = s;
    else if (!s.partial && !out[i]!.text.includes(s.text)) out[i] = { ...out[i]!, text: `${out[i]!.text}\n…\n${s.text}` };
  }
  return out;
}
