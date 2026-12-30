import { agentTools, buildAgentSystem, type AIAgentMessage, type AIModule } from "./ai-tasks";
import { UNKNOWN_CONVERSATION, planConversation, tokensOf, type Exchange, type PlannedConversation } from "./conversation";
import { SAVED_CHARS } from "./saved-sources";

/*
 * Fitting a request to the assistant into what the model holds: what always goes along is measured first, and the
 * rest is shared out by what says most about the request.
 */

/** What one picture costs a vision model, about. */
export const IMAGE_TOKENS = 1200;

/** Where the model finds what a shortened outline leaves out. */
const MORE: Record<AIModule, string> = {
  docs: "call read_document to see the blocks after this",
  sheets: "call read_range or read_workbook for what is not shown",
  slides: "call read_slide to see the slides after this",
  drive: "use find_items to find items that are not listed",
};

/** Less than this says too little to be worth sending. */
const LEAST_SAVED = 1_200;
/** More than this only makes the model slow, and the server takes no more than 80,000. */
export const MOST_SAVED = 64_000;
/**
 * How many characters of the saved sources may go with a request. What was read says more about a follow-up than the
 * outline or the older turns, so it gets close to half of what is free, up to what the search depth asks for. Research
 * that was brought in comes with its answers, which take as much again. A request for `all` there is gets three times
 * as much where the model has the room: a table of all risks is wrong when one page of them stayed behind.
 */
export function savedRoom(free: number | null, depth: string, brought = false, all = false): number {
  const wanted = Math.min(MOST_SAVED, (SAVED_CHARS[depth] ?? SAVED_CHARS.standard!) * (brought ? 2 : 1) * (all && free !== null ? 3 : 1));
  const room = free === null ? wanted : Math.min(wanted, Math.round(free * 0.45) * 4);
  return room < LEAST_SAVED ? 0 : room;
}

/** What the conversation keeps beside a long file, when it needs as much: the last exchange, the older requests and an answer that is asked about. */
const LEAST_SHARE = 1_500;

/** The file outline cut to a size at a line break, with a note on how to read the rest. */
export function fitOutline(text: string, budget: number, module: AIModule): { text: string; cut: boolean } {
  if (tokensOf(text) <= budget) return { text, cut: false };
  const note = `\n(Shortened because the model's context is small: ${MORE[module]}.)`;
  const room = Math.max(0, budget * 4 - note.length);
  const end = text.lastIndexOf("\n", room);
  return { text: `${text.slice(0, end > room / 2 ? end : room)}${note}`, cut: true };
}

/** What is left free for the answer, the thinking and what the tools return as a request goes on. */
export const reserveOf = (contextTokens: number) => Math.min(16_000, Math.max(1_500, Math.round(contextTokens * 0.2)));

/**
 * What has to be free before each further step of a request, for the answer and the thinking. A long answer with a
 * table takes over 2,000 tokens, so a tenth of a small context was too little.
 */
export const stepReserve = (contextTokens: number) => Math.min(6_000, Math.max(1_500, Math.round(contextTokens * 0.18)));

export interface RequestParts {
  contextTokens: number;
  module: AIModule;
  simple: boolean;
  web: boolean;
  /** Whether searches may show a map, which takes a few more lines of the tools. */
  maps: boolean;
  /** Whether it may look in saved sources again, which is one more tool. */
  saved?: boolean;
  /** Of Drive it is told only of what the person added. */
  onlyAdded?: boolean;
  outline: string;
  meta: Record<string, string> | undefined;
  /** The request as sent, with what stands before it, but without the older part of the conversation. */
  request: string;
  /** The person's own words in it. */
  ask: string;
  referenceWords: number;
  /** What the tools and rules of an addon take. */
  addonTokens?: number;
  turns: Exchange[];
  pictures: number;
  /** What the photos the user attached take. They always go along, so they come before the rest. */
  photoTokens?: number;
  /** How many tokens the model really counts for each guessed one, once that was seen. */
  scale?: number;
}
export type RequestPlan =
  | { fits: false; fixed: number; reserve: number }
  | {
      fits: true;
      tight: boolean;
      outline: { text: string; cut: boolean };
      conversation: PlannedConversation;
      pictures: number;
      fixed: number;
      reserve: number;
      free: number;
    };

/**
 * How a request is fitted into the model's context. Fixed costs come first: the tools and rules (measured from what
 * the server sends), the request, attached files, and room for the answer and the model's thinking. The file comes
 * next, since it is what the request is about, but the conversation keeps a share for the last exchange, the older
 * requests, and what was said then that fits. Pictures get what is left.
 */
export function planRequest(o: RequestParts): RequestPlan {
  // Guesses are made at 4 characters a token. A model that counts more holds that much less of them.
  const holds = Math.floor(o.contextTokens / (o.scale ?? 1));
  const extra = (o: RequestParts, earlier: boolean) => tokensOf(JSON.stringify(agentTools(o.module, o.simple, o.web, undefined, o.maps, o.saved, earlier) ?? []));
  const fixed =
    extra(o, false) +
    tokensOf(buildAgentSystem(o.module, { context: "" }, o.simple, o.web, o.maps, o.onlyAdded)) +
    tokensOf(JSON.stringify(o.meta ?? {})) +
    tokensOf(o.request) +
    Math.ceil(o.referenceWords * 1.4) +
    (o.addonTokens ?? 0) +
    (o.photoTokens ?? 0);
  const reserve = reserveOf(holds);
  // Only a request whose fixed part leaves no room at all is refused; a tight one goes with the least it needs.
  if (fixed + 1_000 > holds) return { fits: false, fixed, reserve };
  const tight = holds - fixed - reserve < 400;
  const free = Math.max(400, holds - fixed - reserve);
  const outlineNeed = tokensOf(o.outline);
  const look = o.simple ? 0 : extra(o, true) - extra(o, false);
  // In a small context a third would not hold one earlier answer; the rest of the file can be read with a tool.
  const share = o.turns.length ? Math.round(Math.max(free * 0.3, Math.min(LEAST_SHARE, free * 0.45))) : 0;
  const whole = planConversation(o.turns, o.ask, free, !o.simple);
  const wants = planTokens(whole);
  const outline = fitOutline(o.outline, Math.max(400, Math.min(outlineNeed, free - Math.min(share, wants))), o.module);
  const left = Math.max(0, free - tokensOf(outline.text));
  // One picture of what is on the screen says more than the oldest exchanges in full.
  const picture = o.pictures && left - IMAGE_TOKENS >= Math.max(share, 1_500) ? IMAGE_TOKENS : 0;
  let conversation = planConversation(o.turns, o.ask, left - picture, !o.simple);
  // The tool to look back comes only with answers that were left out, and takes room as well.
  if (look && conversation.left) conversation = planConversation(o.turns, o.ask, left - picture - look, true);
  const rest = left - planTokens(conversation);
  const pictures = Math.max(0, Math.min(o.pictures, Math.floor(rest / IMAGE_TOKENS)));
  return { fits: true, tight, outline, conversation, pictures, fixed, reserve, free };
}
const planTokens = (p: PlannedConversation) => p.messages.reduce((n, m: AIAgentMessage) => n + tokensOf(m.content) + 4, 0) + tokensOf(p.block);

/** The conversation for a model whose size is not known. */
export const planUnknown = (turns: Exchange[], ask: string, simple: boolean): PlannedConversation => planConversation(turns, ask, UNKNOWN_CONVERSATION, !simple);
