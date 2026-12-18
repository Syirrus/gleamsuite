"use client";
import type { AIAgentMessage, AIModule, AIStreamEvent, AIToolCall, AITaskId, AITaskInput } from "@gleamsuite/core";

/**
 * Runs an AI task and streams the answer. Resolves with the full text.
 * `onDelta` receives the text accumulated so far.
 */
export async function runAI(
  task: AITaskId,
  input: AITaskInput,
  opts: { fileId?: string; onDelta?: (text: string) => void; signal?: AbortSignal } = {},
): Promise<string> {
  const res = await fetch("/api/ai/complete", {
    method: "POST",
    credentials: "same-origin",
    signal: opts.signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ task, input, fileId: opts.fileId }),
  });
  if (!res.ok || !res.body) {
    let message = `AI request failed (${res.status})`;
    try {
      message = (await res.json()).error ?? message;
    } catch {}
    throw new Error(message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf("\n\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 2);
      if (!line.startsWith("data:")) continue;
      const event = JSON.parse(line.slice(5)) as AIStreamEvent;
      if (event.type === "delta") {
        text += event.text;
        opts.onDelta?.(text);
      } else if (event.type === "error") {
        throw new Error(event.message);
      }
    }
  }
  return text;
}

export interface AgentStep {
  text: string;
  toolCalls: AIToolCall[];
  providerData?: unknown;
  /** Tokens this turn read and wrote: together, how much of the model's context the conversation now fills. */
  usage?: { inputTokens: number; outputTokens: number };
}

/**
 * Runs one model turn of the editing assistant. The caller executes the returned
 * tool calls and calls again with their results until no tool calls come back.
 */
export async function runAgentStep(
  body: { module: AIModule; fileId: string; context?: string; meta?: Record<string, string>; references?: string[]; messages: AIAgentMessage[] },
  opts: {
    onDelta?: (text: string) => void;
    /** The model's reasoning so far in this step, when the provider exposes it. */
    onThinking?: (text: string) => void;
    /** The edit the model is writing right now: tool name and its arguments so far, as raw JSON text. */
    onEditing?: (name: string, text: string) => void;
    signal?: AbortSignal;
  } = {},
): Promise<AgentStep> {
  const res = await fetch("/api/ai/agent", {
    method: "POST",
    credentials: "same-origin",
    signal: opts.signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    let message = `AI request failed (${res.status})`;
    try {
      message = (await res.json()).error ?? message;
    } catch {}
    throw new Error(message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const step: AgentStep = { text: "", toolCalls: [] };
  let thinking = "";
  let editingName = "";
  let editing = "";
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf("\n\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 2);
      if (!line.startsWith("data:")) continue;
      const event = JSON.parse(line.slice(5)) as AIStreamEvent;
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
      else if (event.type === "done") {
        step.providerData = event.providerData;
        step.usage = event.usage;
      }
      else if (event.type === "error") throw new Error(event.message);
    }
  }
  return step;
}
