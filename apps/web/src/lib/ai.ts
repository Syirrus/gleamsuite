"use client";
import type { AIAgentMessage, AIModule, AIStreamEvent, AIToolCall, AITaskId, AITaskInput } from "@gleamsuite/core";
import { api } from "./api";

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
  /** The model only repeated itself and was stopped; `text` ends before that. */
  looped?: boolean;
  /** What the model wrote in this step and how long the writing took, from its first token to its last. */
  generation?: { tokens: number; seconds: number };
}

/**
 * Runs one model turn of the editing assistant. The caller executes the returned
 * tool calls and calls again with their results until no tool calls come back.
 */
export async function runAgentStep(
  body: { module: AIModule; fileId: string; context?: string; meta?: Record<string, string>; references?: string[]; web?: boolean; saved?: boolean; earlier?: boolean; messages: AIAgentMessage[] },
  opts: {
    onDelta?: (text: string) => void;
    /** The model's reasoning so far in this step, when the provider exposes it. */
    onThinking?: (text: string) => void;
    /** The edit the model is writing right now: tool name and its arguments so far, as raw JSON text. */
    onEditing?: (name: string, text: string) => void;
    /** How fast the model is writing, in tokens per second, estimated from the text as it arrives. */
    onRate?: (perSecond: number) => void;
    /** Roughly how many tokens the model has written so far in this step, for a live count. */
    onTokens?: (tokens: number) => void;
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
      else if (event.type === "error") throw new Error(event.message);
    }
  }
  const seconds = (last - first) / 1000;
  const tokens = step.usage?.outputTokens || Math.round(Math.max(pieces, chars / 4));
  if (seconds > 0.2 && tokens > 1) step.generation = { tokens, seconds };
  return step;
}

/** The read steps that look at a file's comments and saved versions. */
export const HISTORY_TOOLS = ["read_comments", "list_versions", "read_version"];

/** Answers one of `HISTORY_TOOLS` for a file, as the text the assistant reads. */
export async function readHistory(fileId: string, call: AIToolCall): Promise<string> {
  const what = call.name === "read_comments" ? "comments" : call.name === "list_versions" ? "versions" : "version";
  const version = Number(call.arguments.version);
  if (what === "version" && !(Number.isInteger(version) && version >= 1)) throw new Error("version must be a number from list_versions.");
  const { text } = await api<{ text: string }>("/ai/history", { body: { id: fileId, what, ...(what === "version" ? { version } : {}) } });
  return text;
}

/**
 * The longest side a picture is sent at: enough to tell what it shows, small enough to send quickly. Reading text
 * exactly, as on a receipt, needs more.
 */
const PICTURE_SIDE = 1024;
const TEXT_SIDE = 2048;

/** Shrinks a picture in the browser and returns it as a JPEG data URL. */
async function shrinkPicture(blob: Blob, side = PICTURE_SIDE, most = 1_900_000): Promise<string> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error("this browser cannot open this kind of picture.");
  }
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("the picture could not be prepared.");
  // Transparent areas become white rather than black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.5, 0.35]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length < most) return url;
  }
  throw new Error("the picture is too detailed to send.");
}

/** A picture from Drive, made ready to send. */
export async function drivePicture(fileId: string, side = PICTURE_SIDE, most?: number): Promise<string> {
  const res = await fetch(`/api/files/${fileId}/download`, { credentials: "same-origin" });
  if (!res.ok) throw new Error(`the picture could not be downloaded (${res.status}).`);
  const blob = await res.blob();
  if (blob.size > 60 * 1024 ** 2) throw new Error("the picture is too large to look at.");
  return shrinkPicture(blob, side, most);
}

/** Asks the model what a picture in Drive shows, or with `transcribe` to write out its text; `question` adds something to check. */
export async function describePicture(fileId: string, question?: string, transcribe = false): Promise<string> {
  const image = await drivePicture(fileId, transcribe ? TEXT_SIDE : PICTURE_SIDE);
  const { text } = await api<{ text: string }>("/ai/look", { body: { id: fileId, image, ...(question ? { question } : {}), ...(transcribe ? { transcribe } : {}) } });
  return text;
}
