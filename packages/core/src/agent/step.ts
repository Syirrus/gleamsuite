import type { AIStreamEvent, AIToolCall, LabelledWord, LooseWord } from "../index";

export interface AgentStep {
  text: string;
  toolCalls: AIToolCall[];
  providerData?: unknown;
  /** Tokens this turn read and wrote: together, how much of the model's context the conversation now fills. */
  usage?: { inputTokens: number; outputTokens: number };
  /** The model only repeated itself and was stopped; `text` ends before that. */
  looped?: boolean;
  /** What the model wrote in this step and how long the writing took, from its first token to its last. */
  generation?: { tokens: number; seconds: number };
}

/** What is told of a step while the model writes it. */
export interface StepWatch {
  onDelta?: (text: string) => void;
  /** The model's reasoning so far in this step, when the provider exposes it. */
  onThinking?: (text: string) => void;
  /** The edit the model is writing right now: tool name and its arguments so far, as raw JSON text. */
  onEditing?: (name: string, text: string) => void;
  /** How fast the model is writing, in tokens per second, estimated from the text as it arrives. */
  onRate?: (perSecond: number) => void;
  /** Roughly how many tokens the model has written so far in this step, for a live count. */
  onTokens?: (tokens: number) => void;
  /** Whether the anonymizer is on for this step, and words it covered without asking that came back in the answer. */
  onGuard?: (g: { on?: boolean; loose?: LooseWord[]; hid?: LabelledWord[] }) => void;
}

/** Puts one model turn together from its events, wherever they come from: over the network, or from the model itself. */
export function stepReader(opts: StepWatch = {}): { take: (event: AIStreamEvent) => void; end: () => AgentStep } {
  const step: AgentStep = { text: "", toolCalls: [] };
  let thinking = "";
  let editingName = "";
  let editing = "";
  // The provider counts tokens only at the end, so until then the speed is estimated: each streamed piece is at least
  // one token, and text runs about four characters to a token, whichever says more.
  let first = 0;
  let last = 0;
  let chars = 0;
  let pieces = 0;
  let reported = 0;
  let counted = 0;
  const wrote = (text: string) => {
    const now = performance.now();
    if (!first) first = now;
    last = now;
    chars += text.length;
    pieces++;
    if (now - counted >= 120) {
      counted = now;
      opts.onTokens?.(Math.round(Math.max(pieces, chars / 4)));
    }
    if (now - reported < 450 || now - first < 300) return;
    reported = now;
    opts.onRate?.(Math.max(pieces, chars / 4) / ((now - first) / 1000));
  };
  return {
    take: (event) => {
      if (event.type === "delta" || event.type === "thinking" || event.type === "tool_delta") wrote(event.text);
      if (event.type === "delta") {
        step.text += event.text;
        opts.onDelta?.(step.text);
      } else if (event.type === "thinking") {
        thinking += event.text;
        opts.onThinking?.(thinking);
      } else if (event.type === "tool_delta") {
        if (event.name !== editingName) [editingName, editing] = [event.name, ""];
        editing += event.text;
        opts.onEditing?.(editingName, editing);
      } else if (event.type === "tool_call") {
        step.toolCalls.push(event.call);
        [editingName, editing] = ["", ""];
      }
      else if (event.type === "looping") {
        step.text = step.text.slice(0, event.keep).trimEnd();
        step.looped = true;
        opts.onDelta?.(step.text);
      }
      else if (event.type === "done") {
        step.providerData = event.providerData;
        step.usage = event.usage;
      }
      else if (event.type === "guard") opts.onGuard?.(event);
      else if (event.type === "error") throw new Error(event.message);
    },
    end: () => {
      const seconds = (last - first) / 1000;
      const tokens = step.usage?.outputTokens || Math.round(Math.max(pieces, chars / 4));
      if (seconds > 0.2 && tokens > 1) step.generation = { tokens, seconds };
      return step;
    },
  };
}
