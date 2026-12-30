import { IMAGE_TOKENS, agentTools, buildAgentSystem, exchangeMessages, fitOutline, messageCost, reserveOf, splitRequest, tokensOf, type AddonCount, type DocSource, type AddonDoubt, type AddonLook, type AIAgentMessage, type AIModule, type Exchange, type HandMade, type LabelledWord, type LooseWord, type MapView, type SkillRef, type WebMedia } from "../index";

/*
 * The conversation as the panel keeps it, and how it was fitted into the model's context before long conversations
 * kept their early part (../conversation.ts): the last six exchanges, for whoever switches that off.
 */

/** One finished exchange with the assistant, kept so the next request can build on it. */
export interface Turn extends Exchange {
  /** What the person made of a program in it by hand, and the version of a program it was asked about when that was not the latest: see code.ts. */
  mine?: HandMade[];
  on?: string;
  /** What it is saved under in Research. */
  key?: string;
  /** Web pages the answer drew on, so it can go into a file with its sources. */
  sources?: { title: string; url: string; discovered?: boolean }[];
  /** Photos and videos shown with the answer on Re:Search, so a reopened search shows them again. */
  media?: WebMedia[];
  /** What an addon ran for it, and what it counted: shown as charts under the answer. */
  looks?: AddonLook[];
  counts?: AddonCount[];
  /** What the app found missing under it. */
  doubt?: AddonDoubt;
  /** The documentation it was given something of. */
  docs?: DocSource[];
  /** The skills it went by, and the one that was offered after it. */
  by?: SkillRef[];
  skill?: SkillRef;
  /** Places shown on a map with the answer, without where the person was. */
  map?: MapView;
  /** The sources kept in Research that were read for it, and what the search found but nobody opened. */
  from?: string[];
  seen?: { title: string; url: string; snippet: string; date?: string }[];
  /** The model had nothing to go by: no source yet, or none of those kept says anything about it. */
  bare?: "none" | "nothing";
  /** Research the person brought in for it. */
  with?: { id: string; title: string }[];
  /** The earlier answers it went back to, by the key of their exchange. */
  back?: string[];
  /** Whether it was written with the anonymizer off and something of the person's files at hand. Not known of answers from before there was one. */
  open?: boolean;
  /** Words in it that the anonymizer covered without asking. */
  loose?: LooseWord[];
  /** Words that the AI service only got as labels while it wrote this: those that stand in it, or else one of them. */
  hid?: LabelledWord[];
  /** All of it went through the anonymizer, and `hid` has every word of it that was hidden. Others in it the AI service has had as they are. */
  labelled?: boolean;
}

/** What goes along with a request that was put together from more than what somebody typed. */
export interface Carried {
  /** Something in it was written or read with the anonymizer off. */
  open?: boolean;
  loose?: LooseWord[];
  /** Files with text of theirs in the request: with the anonymizer on, they have to be looked through first. */
  uses?: string[];
}

/** What the work that comes out of an answer has to take along. */
export const carriedOf = (t: Pick<Turn, "open" | "loose"> | undefined): Carried | undefined => (t?.open || t?.loose?.length ? { ...(t.open ? { open: true } : {}), ...(t.loose?.length ? { loose: t.loose } : {}) } : undefined);

/**
 * Whether an answer may go to the AI service again while the anonymizer is on. Of older ones it is not known how they
 * were made: those that have to do with files or sources stay here. `panel`: they were given beside a file or in Drive.
 */
export const mayGoAgain = (t: Turn, panel: boolean): boolean => (t.open === undefined ? !(panel || t.proposed.length || t.from?.length || t.with?.length || t.back?.length) : !t.open);

/** Stands for an answer that stays here. */
export const HELD_ANSWER = "(This answer is held back by the app: it was written while the user's anonymizer was off, so nobody checked it for private words. If it is needed, say that it was not sent, and that the user can ask that question again.)";
export const heldTurn = (t: Turn): Turn => {
  const { question: _question, offered: _offered, since: _since, ran: _ran, skill: _skill, mine: _mine, ...rest } = t;
  return { ...rest, ask: splitRequest(t.ask).request, said: HELD_ANSWER, proposed: [], outcome: "none" };
};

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
 * The way before: the last six turns as plain messages, older answers cut. With a token budget, the newest turns that
 * fit are kept and older ones left out.
 */
export function history(turns: Turn[], budget = Infinity): AIAgentMessage[] {
  const recent = turns.slice(-6);
  const answer = latestAnswer(recent);
  const all = recent.map((t, i) => exchangeMessages(t, t === answer ? LATEST_ANSWER_CHARS : EARLIER_ANSWER_CHARS, i === recent.length - 1));
  const kept: AIAgentMessage[][] = [];
  let used = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    const size = messageCost(all[i]!);
    if (used + size > budget) break;
    used += size;
    kept.unshift(all[i]!);
  }
  return kept.flat();
}

/** A request fitted into the model's context with the last six exchanges at most. */
export function planAsBefore(o: {
  contextTokens: number;
  module: AIModule;
  simple: boolean;
  web: boolean;
  /** Whether searches may show a map, which takes a few more lines of the tools. */
  maps: boolean;
  /** Whether it may look in saved sources again, which is one more tool. */
  saved?: boolean;
  onlyAdded?: boolean;
  outline: string;
  meta: Record<string, string> | undefined;
  request: string;
  referenceWords: number;
  /** What the tools and rules of an addon take. */
  addonTokens?: number;
  turns: Turn[];
  pictures: number;
}) {
  const fixed =
    tokensOf(JSON.stringify(agentTools(o.module, o.simple, o.web, undefined, o.maps, o.saved) ?? []) + buildAgentSystem(o.module, { context: "" }, o.simple, o.web, o.maps, o.onlyAdded)) +
    tokensOf(JSON.stringify(o.meta ?? {})) +
    tokensOf(o.request) +
    Math.ceil(o.referenceWords * 1.4) +
    (o.addonTokens ?? 0);
  // The answer, the thinking and what the tools return as the run goes on all need room too.
  const reserve = reserveOf(o.contextTokens);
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
  return { fits: true as const, tight, outline, earlier, pictures, keptTurns: earlier.length / 2, fixed, reserve, free };
}
