/**
 * AI abstraction layer (server-side).
 *
 * Every provider implements `AIProvider`: given a system prompt and messages it
 * yields text deltas and finishes with token usage. The rest of the suite only
 * talks to this interface, so adding a provider means adding one file here.
 */
import type { AIAgentMessage, AIMessage, AIProviderId, AIToolCall, AIToolDef } from "../ai-tasks";
import { AnthropicProvider } from "./anthropic";
import { OpenAICompatibleProvider } from "./openai-compatible";

export interface AIProviderConfig {
  provider: AIProviderId;
  model: string;
  apiKey?: string;
  /** Overrides the provider's default endpoint. Required for "custom". */
  baseUrl?: string;
}

import type { AIThinkingLevel } from "../ai-tasks";

export interface AICompletionRequest {
  system: string;
  messages: (AIMessage | AIAgentMessage)[];
  /** Tools the model may call. Calls arrive as `tool_call` chunks; the caller runs them and sends the results back. */
  tools?: AIToolDef[];
  maxTokens?: number;
  signal?: AbortSignal;
  /** How much the model should think before answering; left out, the model or service decides. */
  thinking?: Exclude<AIThinkingLevel, "default">;
}

export interface AIUsage {
  inputTokens: number;
  outputTokens: number;
}

export type AIChunk =
  | { type: "delta"; text: string }
  /** The model's reasoning, when the provider exposes it. Shown to the user, never sent back. */
  | { type: "thinking"; text: string }
  /** A fragment of a tool call's arguments while the model is still writing them. */
  | { type: "tool_delta"; name: string; text: string }
  | { type: "tool_call"; call: AIToolCall }
  | { type: "done"; usage: AIUsage; model: string; providerData?: unknown };

export interface AIProvider {
  readonly id: AIProviderId;
  readonly model: string;
  /** Streams a completion. The final chunk is always `done`. */
  stream(request: AICompletionRequest): AsyncIterable<AIChunk>;
}

/** Raised for failures the user can act on (bad key, refused request, unreachable endpoint). */
export class AIError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
    this.name = "AIError";
  }
}

export const PROVIDER_DEFAULTS: Record<AIProviderId, { label: string; model: string; baseUrl: string; needsKey: boolean }> = {
  anthropic: { label: "Anthropic", model: "claude-opus-5-5", baseUrl: "", needsKey: true },
  openai: { label: "OpenAI", model: "", baseUrl: "https://api.openai.com/v1", needsKey: true },
  ollama: { label: "Ollama", model: "", baseUrl: "http://localhost:11434/v1", needsKey: false },
  custom: { label: "Custom (OpenAI-compatible)", model: "", baseUrl: "", needsKey: false },
};

export function createProvider(config: AIProviderConfig): AIProvider {
  const defaults = PROVIDER_DEFAULTS[config.provider];
  if (!defaults) throw new AIError(`Unknown AI provider "${config.provider}".`, 400);
  const model = config.model || defaults.model;
  if (!model) throw new AIError(`No model configured for ${defaults.label}.`, 400);

  if (config.provider === "anthropic") {
    return new AnthropicProvider({ model, apiKey: config.apiKey, baseUrl: config.baseUrl });
  }
  const baseUrl = config.baseUrl || defaults.baseUrl;
  if (!baseUrl) throw new AIError("A base URL is required for a custom AI endpoint.", 400);
  return new OpenAICompatibleProvider({ id: config.provider, model, apiKey: config.apiKey, baseUrl });
}

/** Reads provider configuration from environment variables. Returns null when AI is not configured. */
export function configFromEnv(env: Record<string, string | undefined> = process.env): AIProviderConfig | null {
  const provider = env.AI_PROVIDER?.trim().toLowerCase() as AIProviderId | undefined;
  if (!provider || !(provider in PROVIDER_DEFAULTS)) return null;
  return {
    provider,
    model: env.AI_MODEL?.trim() || PROVIDER_DEFAULTS[provider].model,
    apiKey: env.AI_API_KEY?.trim() || undefined,
    baseUrl: env.AI_BASE_URL?.trim() || undefined,
  };
}

/** Collects a stream into a single string. */
export async function complete(provider: AIProvider, request: AICompletionRequest): Promise<{ text: string; usage: AIUsage }> {
  let text = "";
  let usage: AIUsage = { inputTokens: 0, outputTokens: 0 };
  for await (const chunk of provider.stream(request)) {
    if (chunk.type === "delta") text += chunk.text;
    else if (chunk.type === "done") usage = chunk.usage;
  }
  return { text, usage };
}

export { AnthropicProvider } from "./anthropic";
export { OpenAICompatibleProvider } from "./openai-compatible";
