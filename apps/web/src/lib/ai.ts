"use client";
import type { AIAgentMessage, AIModule, AIStreamEvent, AITaskId, AITaskInput } from "@gleamsuite/core";
import { stepReader, type AgentStep, type StepWatch } from "@gleamsuite/core/agent";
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

/**
 * Runs one model turn of the editing assistant. The caller executes the returned
 * tool calls and calls again with their results until no tool calls come back.
 */
export async function runAgentStep(
  body: { module: AIModule; fileId: string; context?: string; meta?: Record<string, string>; references?: string[]; web?: boolean; saved?: boolean; earlier?: boolean; messages: AIAgentMessage[] },
  opts: StepWatch & { signal?: AbortSignal } = {},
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
  const step = stepReader(opts);
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buffer.indexOf("\n\n")) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 2);
      if (line.startsWith("data:")) step.take(JSON.parse(line.slice(5)) as AIStreamEvent);
    }
  }
  return step.end();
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
