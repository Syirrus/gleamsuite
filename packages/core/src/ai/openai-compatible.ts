import type { AIProviderId } from "../ai-tasks";
import type { AIAgentMessage, AIMessage, AIToolCall } from "../ai-tasks";
import type { AIChunk, AICompletionRequest, AIProvider } from "./index";
import { AIError } from "./index";
import { serviceDetail } from "../model-faults";

/**
 * Chat Completions provider for OpenAI and anything that mirrors its API:
 * Ollama, LM Studio, vLLM, LiteLLM, OpenRouter, Azure-style gateways and so on.
 */
export class OpenAICompatibleProvider implements AIProvider {
  readonly id: AIProviderId;
  readonly model: string;
  private baseUrl: string;
  private apiKey?: string;

  constructor(opts: { id: AIProviderId; model: string; baseUrl: string; apiKey?: string }) {
    this.id = opts.id;
    this.model = opts.model;
    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    this.apiKey = opts.apiKey;
  }

  async *stream(request: AICompletionRequest): AsyncIterable<AIChunk> {
    // The thinking level goes out as `reasoning_effort`. Servers that do not know the field refuse the request,
    // so it is then sent once more without it.
    const send = (effort: string | undefined, to = `${this.baseUrl}/chat/completions`) =>
      fetch(to, {
        method: "POST",
        redirect: "manual",
        signal: request.signal,
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          stream_options: { include_usage: true },
          ...(effort ? { reasoning_effort: effort } : {}),
          messages: [{ role: "system", content: request.system }, ...request.messages.map(toWire)],
          ...(request.tools?.length
            ? {
                tools: request.tools.map((t) => ({
                  type: "function",
                  function: { name: t.name, description: t.description, parameters: t.parameters },
                })),
              }
            : {}),
        }),
      });
    const effort = request.thinking === "off" ? "none" : request.thinking;
    let res: Response;
    let used = effort;
    try {
      res = await send(effort);
      if (effort && res.status === 400) {
        const detail = await res.clone().text().catch(() => "");
        if (/reasoning|effort|unknown|unrecognized|unsupported|extra/i.test(detail)) res = await send((used = undefined));
      }
      // A service that moved a little, such as from http to https, is followed. Another machine is not: whether this one
      // is on the own network was judged by its address, and files and pictures must not end up elsewhere.
      const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      if (next) {
        const to = new URL(next, `${this.baseUrl}/chat/completions`);
        if (to.hostname !== new URL(this.baseUrl).hostname || !/^https?:$/.test(to.protocol)) throw new AIError(`The AI endpoint sends requests on to another address (${to.host}). Enter that address in Settings › AI if you want to use it.`, 502);
        res = await send(used, to.href);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError" || err instanceof AIError) throw err;
      throw new AIError(`Could not reach the AI endpoint at ${this.baseUrl}.`, 502);
    }
    if (!res.ok || !res.body) {
      const detail = serviceDetail(await res.text().catch(() => ""));
      if (res.status === 401) throw new AIError("The AI endpoint rejected the API key.", 401);
      if (request.tools?.length && res.status === 400 && /tool|function/i.test(detail)) {
        throw new AIError("This model or endpoint does not support tool calling, which the assistant needs to edit files.", 400);
      }
      throw new AIError(`AI endpoint returned ${res.status}. ${detail}`.trim(), res.status);
    }

    const usage = { inputTokens: 0, outputTokens: 0 };
    let model = this.model;
    let chars = 0;
    const pending = new Map<number, { id: string; name: string; args: string }>();

    // Some servers ignore `stream` or answer an unknown route with a plain 200 JSON body.
    if (!(res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const raw = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(raw);
      } catch {
        /* not JSON */
      }
      const message = json?.choices?.[0]?.message;
      const text = message?.content;
      const calls = Array.isArray(message?.tool_calls) ? (message.tool_calls as any[]) : [];
      if (calls.length) {
        if (typeof text === "string" && text) yield { type: "delta", text };
        for (const [i, c] of calls.entries()) {
          yield { type: "tool_call", call: toCall(c?.id, c?.function?.name, c?.function?.arguments, i) };
        }
        yield {
          type: "done",
          model: json.model ?? model,
          usage: { inputTokens: json.usage?.prompt_tokens ?? 0, outputTokens: json.usage?.completion_tokens ?? 0 },
        };
        return;
      }
      if (typeof text !== "string" || !text) {
        const detail = String(json?.error?.message ?? json?.error ?? raw).slice(0, 200);
        throw new AIError(`${this.emptyHint()} ${detail}`.trim(), 502);
      }
      yield { type: "delta", text };
      yield {
        type: "done",
        model: json.model ?? model,
        usage: {
          inputTokens: json.usage?.prompt_tokens ?? 0,
          outputTokens: json.usage?.completion_tokens ?? Math.ceil(text.length / 4),
        },
      };
      return;
    }

    const decoder = new TextDecoder();
    let buffer = "";
    const reader = res.body.getReader();

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let json: any;
        try {
          json = JSON.parse(payload);
        } catch {
          continue;
        }
        if (json.error) throw new AIError(String(json.error.message ?? "AI endpoint error"), 502);
        if (json.model) model = json.model;
        const delta = json.choices?.[0]?.delta;
        const text = delta?.content;
        if (typeof text === "string" && text) {
          chars += text.length;
          yield { type: "delta", text };
        }
        // Reasoning models send their thinking apart from the answer; the field name varies by server.
        const thinking = delta?.reasoning_content ?? delta?.reasoning;
        if (typeof thinking === "string" && thinking) yield { type: "thinking", text: thinking };
        // Tool calls arrive in pieces: the name first, then the JSON arguments as text fragments.
        if (Array.isArray(delta?.tool_calls)) {
          for (const part of delta.tool_calls as any[]) {
            const index = typeof part.index === "number" ? part.index : pending.size;
            const slot = pending.get(index) ?? { id: "", name: "", args: "" };
            if (part.id) slot.id = part.id;
            if (part.function?.name) {
              slot.name += part.function.name;
              // Some servers name the tool at once but send its arguments whole at the end, so the name goes out on its own.
              if (!part.function.arguments) yield { type: "tool_delta", name: slot.name, text: "" };
            }
            if (typeof part.function?.arguments === "string") {
              slot.args += part.function.arguments;
              if (part.function.arguments) yield { type: "tool_delta", name: slot.name, text: part.function.arguments };
            }
            pending.set(index, slot);
          }
        }
        if (json.usage) {
          usage.inputTokens = json.usage.prompt_tokens ?? 0;
          usage.outputTokens = json.usage.completion_tokens ?? 0;
        }
      }
    }
    const calls = [...pending.entries()].sort((a, b) => a[0] - b[0]).filter(([, c]) => c.name);
    for (const [i, c] of calls) yield { type: "tool_call", call: toCall(c.id, c.name, c.args, i) };
    if (!chars && !calls.length) throw new AIError(this.emptyHint(), 502);
    // Some servers never report usage; estimate so per-user tracking still works.
    if (!usage.outputTokens) usage.outputTokens = Math.ceil(chars / 4);
    if (!usage.inputTokens) {
      const promptChars = request.system.length + request.messages.reduce((n, m) => n + m.content.length, 0);
      usage.inputTokens = Math.ceil(promptChars / 4);
    }
    yield { type: "done", usage, model };
  }

  private emptyHint(): string {
    return `The AI endpoint at ${this.baseUrl} answered without any text. Check the base URL (it usually ends in /v1) and the model id.`;
  }
}

function toCall(id: unknown, name: unknown, args: unknown, index: number): AIToolCall {
  let parsed: Record<string, unknown> = {};
  if (args && typeof args === "object") parsed = args as Record<string, unknown>;
  else if (typeof args === "string" && args.trim()) {
    try {
      const value = JSON.parse(args);
      if (value && typeof value === "object" && !Array.isArray(value)) parsed = value;
      else parsed = { __invalid: args };
    } catch {
      // Reported back to the model as a failed call so it can try again.
      parsed = { __invalid: args.slice(0, 500) };
    }
  }
  return { id: typeof id === "string" && id ? id : `call_${index}`, name: String(name ?? ""), arguments: parsed };
}

function toWire(m: AIMessage | AIAgentMessage): Record<string, unknown> {
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  if (m.role === "assistant" && "toolCalls" in m && m.toolCalls?.length) {
    return {
      role: "assistant",
      content: m.content || null,
      tool_calls: m.toolCalls.map((c) => ({
        id: c.id,
        type: "function",
        function: { name: c.name, arguments: JSON.stringify(c.arguments) },
      })),
    };
  }
  if (m.role === "user" && "images" in m && m.images?.length) {
    return {
      role: "user",
      content: [{ type: "text", text: m.content }, ...m.images.map((url) => ({ type: "image_url", image_url: { url } }))],
    };
  }
  return { role: m.role, content: m.content };
}

/** Trim trailing slashes and add the conventional /v1 when the URL has no path at all. */
export function normalizeBaseUrl(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    if (url.pathname === "/" || url.pathname === "") return `${trimmed}/v1`;
  } catch {
    /* leave as typed; the request will report the problem */
  }
  return trimmed;
}
