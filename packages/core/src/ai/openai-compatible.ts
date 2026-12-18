import type { AIProviderId } from "../ai-tasks";
import type { AIChunk, AICompletionRequest, AIProvider } from "./index";
import { AIError } from "./index";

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
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
  }

  async *stream(request: AICompletionRequest): AsyncIterable<AIChunk> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        signal: request.signal,
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          stream_options: { include_usage: true },
          messages: [{ role: "system", content: request.system }, ...request.messages],
        }),
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      throw new AIError(`Could not reach the AI endpoint at ${this.baseUrl}.`, 502);
    }
    if (!res.ok || !res.body) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      if (res.status === 401) throw new AIError("The AI endpoint rejected the API key.", 401);
      throw new AIError(`AI endpoint returned ${res.status}. ${detail}`.trim(), res.status);
    }

    const usage = { inputTokens: 0, outputTokens: 0 };
    let model = this.model;
    let chars = 0;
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
        const text = json.choices?.[0]?.delta?.content;
        if (typeof text === "string" && text) {
          chars += text.length;
          yield { type: "delta", text };
        }
        if (json.usage) {
          usage.inputTokens = json.usage.prompt_tokens ?? 0;
          usage.outputTokens = json.usage.completion_tokens ?? 0;
        }
      }
    }
    // Some servers never report usage; estimate so per-user tracking still works.
    if (!usage.outputTokens) usage.outputTokens = Math.ceil(chars / 4);
    if (!usage.inputTokens) {
      const promptChars = request.system.length + request.messages.reduce((n, m) => n + m.content.length, 0);
      usage.inputTokens = Math.ceil(promptChars / 4);
    }
    yield { type: "done", usage, model };
  }
}
