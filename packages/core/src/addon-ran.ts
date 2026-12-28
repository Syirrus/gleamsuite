import type { AIAgentMessage } from "./ai-tasks";
import { addonBlock } from "./addons";
import { mask } from "./mask";

/*
 * What ran on servers in a conversation, and what came back. Later questions get it again, shortened, the way the model
 * read it then: as the call it made and the answer to it. So it builds on what it found, does not look where it was
 * refused before, and does not ask for what the person said no to.
 */

/** One call to a server, as later questions get it. */
export interface AddonRan {
  id: string;
  at: string;
  /** The same as words, on the person's clock: "26 Dec, 14:02". */
  when: string;
  tool: string;
  args: Record<string, unknown>;
  server: string;
  /** What came back, without passwords and keys, shortened. */
  text: string;
  /** Looks that saw nothing or not all, and why. */
  unseen?: string;
  /** `no`: the person said no. `none`: it never ran, because nobody answered or a step before it failed. */
  end: "ok" | "failed" | "no" | "none";
}

/** Kept of one call, and of one question. */
const KEPT_CHARS = 4_000;
export const MAX_RAN = 14;
/** With several servers each has its own answer to one call. */
export const MAX_RAN_SEVERAL = 32;
/** What the last question's calls may take of a request, and what those of an earlier one may. */
export const RAN_CHARS = 6_000;
export const RAN_CHARS_EARLIER = 1_800;
const STEPS_EARLIER = 5;
/** A look this fresh is one that an answer may go by without looking again. */
export const FRESH_MS = 15 * 60_000;

/** The beginning and the end of a text, cut between lines where that is near. */
export function endsOf(text: string, most: number): string {
  if (text.length <= most) return text;
  const room = Math.max(0, most - 24);
  const head = Math.floor(room * 0.6);
  const tail = text.length - (room - head);
  const last = text.lastIndexOf("\n", head);
  const next = text.indexOf("\n", tail);
  return `${text.slice(0, last > head * 0.6 ? last : head)}\n(left out here)\n${text.slice(next >= 0 && next - tail < (room - head) * 0.4 ? next + 1 : tail)}`;
}

const masked = (v: unknown): unknown =>
  typeof v === "string" ? mask(v).slice(0, 2_000) : Array.isArray(v) ? v.slice(0, 40).map(masked) : typeof v === "number" || typeof v === "boolean" ? v : null;

/** What is kept of a call. */
export function ranOf(o: Omit<AddonRan, "at" | "when" | "id"> & { id: string; now: Date; zone?: string }): AddonRan {
  const when = o.now.toLocaleString("en-GB", { ...(o.zone ? { timeZone: o.zone } : {}), day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return {
    id: o.id, at: o.now.toISOString(), when, tool: o.tool, args: Object.fromEntries(Object.entries(o.args).slice(0, 12).map(([k, v]) => [k.slice(0, 60), masked(v)])),
    server: o.server, text: endsOf(mask(o.text).trim(), KEPT_CHARS), ...(o.unseen ? { unseen: o.unseen.slice(0, 600) } : {}), end: o.end,
  };
}

function answerOf(r: AddonRan, chars: number): string {
  if (r.end === "no") return `${r.when}: the user said no to this, so it did not run. Do not ask for the same again unless they want it now.`;
  if (r.end === "none") return `${r.when}: this did not run. ${r.text.slice(0, 200)}`;
  const text = endsOf(r.text, chars);
  return [
    `${r.when}${text.length < r.text.length ? ", shortened by the app" : ""}. ${r.end === "failed" ? "It did not work." : "It worked."} This is how it was then: what can have changed since, look at again.`,
    r.server ? addonBlock(r.server, text) : text,
    r.unseen ? `NOT SEEN then: ${r.unseen}` : "",
  ].filter(Boolean).join("\n");
}

/** The last few steps of an earlier question. One look at several servers is one step, and stays whole. */
function lastSteps(ran: readonly AddonRan[]): readonly AddonRan[] {
  const same = (a: AddonRan, b: AddonRan) => a.tool === b.tool && a.server !== b.server && JSON.stringify({ ...a.args, server: 0 }) === JSON.stringify({ ...b.args, server: 0 });
  let from = ran.length;
  for (let steps = 0; from > 0; from--) if ((from === ran.length || !same(ran[from - 1]!, ran[from]!)) && ++steps > STEPS_EARLIER) break;
  return ran.slice(from);
}

/** The calls of one question and what came back, within so many characters. */
export function ranMessages(ran: readonly AddonRan[] | undefined, last: boolean, chars = last ? RAN_CHARS : RAN_CHARS_EARLIER): AIAgentMessage[] {
  const kept = last ? (ran ?? []).slice(-MAX_RAN_SEVERAL) : lastSteps(ran ?? []);
  if (!kept.length || chars < 200) return [];
  // Short ones are given whole, and the long ones share what is left.
  let left = chars;
  const share = new Map<AddonRan, number>();
  [...kept].sort((a, b) => a.text.length - b.text.length).forEach((r, i, all) => {
    const most = Math.max(120, Math.floor(left / (all.length - i)));
    share.set(r, most);
    left = Math.max(0, left - Math.min(most, r.text.length));
  });
  return [
    { role: "assistant", content: "", toolCalls: kept.map((r) => ({ id: r.id, name: r.tool, arguments: r.args })) },
    ...kept.map((r) => ({ role: "tool" as const, toolCallId: r.id, name: r.tool, content: answerOf(r, share.get(r)!) })),
  ];
}

const END = { ok: "worked", failed: "failed", no: "the user said no", none: "did not run" } as const;
/** The commands of one question in a line, for one that is only listed any more. */
export const ranLine = (ran: readonly AddonRan[] | undefined, chars: number): string =>
  (ran ?? [])
    .flatMap((r) => (typeof r.args.command === "string" ? [{ r, command: r.args.command.replace(/\s+/g, " ").trim() }] : []))
    .slice(-3)
    .map(({ r, command }) => `${command.length > chars ? `${command.slice(0, chars - 2)} …` : command} (${r.server}, ${END[r.end]})`)
    .join("; ");
