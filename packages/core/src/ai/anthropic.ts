import Anthropic from "@anthropic-ai/sdk";
import type { AIChunk, AICompletionRequest, AIProvider } from "./index";
import { AIError } from "./index";

/**
 * Models that can decline a request with `stop_reason: "refusal"` and accept the
 * server-side fallback parameter, which re-runs a declined request on another model.
 */
const FALLBACK_MODELS = /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/;

export class AnthropicProvider implements AIProvider {
  readonly id = "anthropic" as const;
  readonly model: string;
  private client: Anthropic;
  private useFallbacks: boolean;

  constructor(opts: { model: string; apiKey?: string; baseUrl?: string }) {
    this.model = opts.model;
    // Without an explicit key the SDK resolves credentials from the environment.
    this.client = new Anthropic({
      ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
      ...(opts.baseUrl ? { baseURL: opts.baseUrl } : {}),
    });
    // The fallback beta is a first-party API feature; skip it behind custom gateways.
    this.useFallbacks = !opts.baseUrl && FALLBACK_MODELS.test(opts.model);
  }

  async *stream(request: AICompletionRequest): AsyncIterable<AIChunk> {
    const params = {
      model: this.model,
      max_tokens: request.maxTokens ?? 16000,
      system: request.system,
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    try {
      const stream = this.useFallbacks
        ? this.client.beta.messages.stream(
            { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" },
            { signal: request.signal },
          )
        : this.client.messages.stream(params, { signal: request.signal });

      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          yield { type: "delta", text: event.delta.text };
        }
      }
      const message = await stream.finalMessage();
      if (message.stop_reason === "refusal") {
        throw new AIError("The model declined this request.", 422);
      }
      yield {
        type: "done",
        model: message.model,
        usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      };
    } catch (err) {
      if (err instanceof AIError) throw err;
      if (err instanceof Anthropic.AuthenticationError) {
        throw new AIError("Anthropic rejected the API key. Check the key in Settings > AI.", 401);
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new AIError("Anthropic rate limit reached. Try again in a moment.", 429);
      }
      if (err instanceof Anthropic.APIConnectionError) {
        throw new AIError("Could not reach the Anthropic API.", 502);
      }
      if (err instanceof Anthropic.APIError) {
        throw new AIError(`Anthropic error: ${err.message}`, err.status ?? 502);
      }
      throw err;
    }
  }
}
