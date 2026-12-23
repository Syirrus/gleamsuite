import { agentTools, buildAgentSystem, type AIAgentMessage, type AIModule, type MapView, type WebMedia } from "@gleamsuite/core";

/*
 * Fitting an assistant request into the model's context: when the model holds little, the file outline, earlier
 * turns and pictures are cut down so a small local model still gets a request it can take.
 */

/** One finished exchange with the assistant, kept so the next request can build on it. */
export interface Turn {
  ask: string;
  said: string;
  proposed: string[];
  outcome: "applied" | "discarded" | "pending" | "none";
  /** Messages the person added while the assistant worked, which it took into this request. */
  added?: string[];
  question?: string;
  /** What the assistant offered to do next, as buttons under its reply. */
  offered?: string[];
  /** Web pages the answer drew on, so it can go into a file with its sources. */
  sources?: { title: string; url: string; discovered?: boolean }[];
  /** Photos and videos shown with the answer on My Search, so a reopened search shows them again. */
  media?: WebMedia[];
  /** Places shown on a map with the answer, without where the person was. */
  map?: MapView;
}

/** A request without the material handed over from Drive with it, and whether there was any. */
export function splitRequest(text: string): { request: string; material: boolean } {
  const cut = text.indexOf("<handoff_material>");
  return { request: (cut >= 0 ? text.slice(0, cut) : text).trim(), material: cut >= 0 };
}

/** An earlier answer is cut to this in the conversation; the latest is kept nearly whole, since the next request often builds on it. */
const EARLIER_ANSWER_CHARS = 1500;
const LATEST_ANSWER_CHARS = 16_000;

/**
 * The latest answer in a conversation: the newest turn that answered without proposing changes. A turn that proposed
 * a file ("I've proposed a document…") is about the answer, not the answer itself.
 */
export function latestAnswer(turns: Turn[]): Turn | undefined {
  return turns.findLast((t) => t.said.trim() && !t.proposed.length);
}

/** A chat lead-in such as "Here's a summary of where things stand:", which reads oddly at the top of a file. */
const LEAD_IN = /^(here'?s|here is|here are|below is|sure|okay|ok|great)\b[^\n]{0,200}:\s*$/i;
/** A closing offer such as "Want me to dig deeper into any part?", which belongs to the conversation, not the file. */
const OFFER = /^(want me|would you like|do you want|shall i|should i|let me know|if you'?d like|i can also|need me)\b/i;

/**
 * An answer as it goes into a file: the text as written, without the chat lead-in and closing offer, then its
 * sources as a list of links.
 */
export function answerText(t: Turn): string {
  const parts = t.said.trim().slice(0, LATEST_ANSWER_CHARS).split(/\n\s*\n/);
  if (parts.length > 1 && LEAD_IN.test(parts[0]!.trim())) parts.shift();
  while (parts.length > 1 && OFFER.test(parts.at(-1)!.replace(/^[*_>\s-]+/, "").trim())) parts.pop();
  const said = parts.join("\n\n").trim();
  if (!t.sources?.length) return said;
  return `${said}\n\n## Sources\n\n${t.sources.map((s) => `- [${s.title.replace(/[[\]]/g, "")}](${s.url})`).join("\n")}`;
}

/**
 * Earlier turns as plain messages. The file itself is sent fresh each time, so this only carries what was asked and
 * done. With a token budget, the newest turns that fit are kept and older ones left out.
 */
export function history(turns: Turn[], budget = Infinity): AIAgentMessage[] {
  const recent = turns.slice(-6);
  const answer = latestAnswer(recent);
  const all = recent.map((t) => turnMessages(t, t === answer));
  const kept: AIAgentMessage[][] = [];
  let used = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const size = all[i]!.reduce((n, m) => n + tokensOf(m.content), 0);
    if (used + size > budget) break;
    used += size;
    kept.unshift(all[i]!);
  }
  return kept.flat();
}

function turnMessages(t: Turn, latest = false): AIAgentMessage[] {
  return [
    { role: "user", content: [t.ask.slice(0, 3000), ...(t.added ?? []).map((a) => `Added while you worked: ${a.slice(0, 1000)}`)].join("\n\n") },
    {
      role: "assistant",
      content: [
        t.said.slice(0, latest ? LATEST_ANSWER_CHARS : EARLIER_ANSWER_CHARS),
        t.question ? `I asked the user: ${t.question}` : "",
        t.offered?.length ? `I offered to do next: ${t.offered.join("; ")}` : "",
        t.proposed.length
          ? `Edits I proposed (${t.outcome === "applied" ? "the user applied them; they are in the file now" : t.outcome === "discarded" ? "the user discarded them; they are not in the file" : "not applied; they are not in the file"}):\n${t.proposed.map((p) => `- ${p}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n") || "(No reply.)",
    },
  ];
}

/**
 * Rough token count: about 4 characters a token, which is near what providers count for English prose, outlines and
 * the tools' JSON. It only has to keep a request inside the model's context, not match the provider's count.
 */
export const tokensOf = (text: string) => Math.ceil(text.length / 4);
/** What one picture costs a vision model, about. */
const IMAGE_TOKENS = 1200;

/** Where the model finds what a shortened outline leaves out. */
const MORE: Record<AIModule, string> = {
  docs: "call read_document to see the blocks after this",
  sheets: "call read_range or read_workbook for what is not shown",
  slides: "call read_slide to see the slides after this",
  drive: "use find_items to find items that are not listed",
};

/** The file outline cut to a size at a line break, with a note on how to read the rest. */
export function fitOutline(text: string, budget: number, module: AIModule): { text: string; cut: boolean } {
  if (tokensOf(text) <= budget) return { text, cut: false };
  const note = `\n(Shortened because the model's context is small: ${MORE[module]}.)`;
  const room = Math.max(0, budget * 4 - note.length);
  const end = text.lastIndexOf("\n", room);
  return { text: `${text.slice(0, end > room / 2 ? end : room)}${note}`, cut: true };
}

/**
 * How a request is fitted into the model's context. Fixed costs come first: the tools and rules (measured from what
 * the server sends), the request, attached files, and room for the answer and the model's thinking. What is left goes
 * to the file outline first, then earlier turns, then pictures: the file is what the request is about.
 */
export function planRequest(o: {
  contextTokens: number;
  module: AIModule;
  simple: boolean;
  web: boolean;
  /** Whether searches may show a map, which takes a few more lines of the tools. */
  maps: boolean;
  outline: string;
  meta: Record<string, string> | undefined;
  request: string;
  referenceWords: number;
  turns: Turn[];
  pictures: number;
}) {
  const fixed =
    tokensOf(JSON.stringify(agentTools(o.module, o.simple, o.web, undefined, o.maps) ?? []) + buildAgentSystem(o.module, { context: "" }, o.simple, o.web, o.maps)) +
    tokensOf(JSON.stringify(o.meta ?? {})) +
    tokensOf(o.request) +
    Math.ceil(o.referenceWords * 1.4);
  // The answer, the thinking and what the tools return as the run goes on all need room too.
  const reserve = Math.min(16_000, Math.max(1_500, Math.round(o.contextTokens * 0.2)));
  // Only a request whose fixed part leaves no room at all is refused; a tight one goes with the least it needs.
  if (fixed + 1_000 > o.contextTokens) return { fits: false as const, fixed, reserve };
  const tight = o.contextTokens - fixed - reserve < 400;
  const free = Math.max(400, o.contextTokens - fixed - reserve);
  const outlineNeed = tokensOf(o.outline);
  const historyNeed = history(o.turns).reduce((n, m) => n + tokensOf(m.content), 0);
  // The outline may take most of the room, but earlier turns keep a share when there are any.
  const outlineBudget = Math.max(400, Math.min(outlineNeed, historyNeed ? Math.round(free * 0.75) : free));
  const outline = fitOutline(o.outline, outlineBudget, o.module);
  let left = free - tokensOf(outline.text);
  const earlier = history(o.turns, Math.max(0, left));
  left -= earlier.reduce((n, m) => n + tokensOf(m.content), 0);
  const pictures = Math.max(0, Math.min(o.pictures, Math.floor(left / IMAGE_TOKENS)));
  return { fits: true as const, tight, outline, earlier, pictures, keptTurns: earlier.length / 2, fixed, reserve };
}
