import Anthropic from "@anthropic-ai/sdk";
import type { AIAgentMessage, AIMessage } from "../ai-tasks";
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
    // Without an explicit key the SDK resolves credentials from the environment. Those are for Anthropic itself, so
    // another address never gets them.
    this.client = new Anthropic({
      ...(opts.apiKey ? { apiKey: opts.apiKey } : opts.baseUrl ? { apiKey: "", authToken: null } : {}),
      // One that sends requests on to another machine is not followed: whether it is on the own network was judged by its address.
      ...(opts.baseUrl ? { baseURL: opts.baseUrl, fetchOptions: { redirect: "error" as const } } : {}),
    });
    // The fallback beta is a first-party API feature; skip it behind custom gateways.
    this.useFallbacks = !opts.baseUrl && FALLBACK_MODELS.test(opts.model);
  }

  async *stream(request: AICompletionRequest): AsyncIterable<AIChunk> {
    const params = {
      model: this.model,
      max_tokens: request.maxTokens ?? 16000,
      system: request.system,
      messages: toAnthropicMessages(request.messages),
      // Current Claude models always think; the level sets how much. "Off" is the lowest the API accepts.
      ...(request.thinking ? { output_config: { effort: request.thinking === "off" ? ("low" as const) : request.thinking } } : {}),
      ...(request.tools?.length
        ? {
            tools: request.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.parameters as Anthropic.Tool.InputSchema,
            })),
          }
        : {}),
    };
    try {
      const stream = this.useFallbacks
        ? this.client.beta.messages.stream(
            { ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" },
            { signal: request.signal },
          )
        : this.client.messages.stream(params, { signal: request.signal });

      let tool = "";
      for await (const event of stream) {
        if (event.type === "content_block_start") {
          tool = event.content_block.type === "tool_use" ? event.content_block.name : "";
        } else if (event.type === "content_block_delta") {
          if (event.delta.type === "text_delta") yield { type: "delta", text: event.delta.text };
          else if (event.delta.type === "thinking_delta" && event.delta.thinking) yield { type: "thinking", text: event.delta.thinking };
          else if (event.delta.type === "input_json_delta" && event.delta.partial_json) {
            yield { type: "tool_delta", name: tool, text: event.delta.partial_json };
          }
        }
      }
      const message = await stream.finalMessage();
      if (message.stop_reason === "refusal") {
        throw new AIError("The model declined this request.", 422);
      }
      let calledTools = false;
      for (const block of message.content) {
        if (block.type !== "tool_use") continue;
        calledTools = true;
        yield {
          type: "tool_call",
          call: { id: block.id, name: block.name, arguments: (block.input ?? {}) as Record<string, unknown> },
        };
      }
      yield {
        type: "done",
        // Reasoning blocks must go back unchanged with the tool results, so the whole turn is handed to the caller.
        ...(calledTools ? { providerData: message.content } : {}),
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

/** Maps the suite's messages to the Messages API: tool results travel as user turns. */
function toAnthropicMessages(messages: (AIMessage | AIAgentMessage)[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of messages) {
    if (m.role === "tool") {
      const block: Anthropic.ToolResultBlockParam = { type: "tool_result", tool_use_id: m.toolCallId, content: m.content };
      const last = out[out.length - 1];
      // Results of one assistant turn belong in a single user message.
      if (last?.role === "user" && Array.isArray(last.content) && last.content.every((b) => b.type === "tool_result")) {
        last.content.push(block);
      } else out.push({ role: "user", content: [block] });
    } else if (m.role === "assistant" && "toolCalls" in m && m.toolCalls?.length) {
      const content: Anthropic.ContentBlockParam[] = Array.isArray(m.providerData)
        ? (m.providerData as Anthropic.ContentBlockParam[])
        : [
            ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
            ...m.toolCalls.map((c) => ({ type: "tool_use" as const, id: c.id, name: c.name, input: c.arguments })),
          ];
      out.push({ role: "assistant", content });
    } else if (m.role === "user" && "images" in m && m.images?.length) {
      const images: Anthropic.ImageBlockParam[] = [];
      for (const url of m.images) {
        const match = /^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/.exec(url);
        if (!match) continue;
        images.push({
          type: "image",
          source: { type: "base64", media_type: match[1] as "image/jpeg" | "image/png" | "image/gif" | "image/webp", data: match[2]! },
        });
      }
      out.push({ role: "user", content: [...images, { type: "text", text: m.content }] });
    } else out.push({ role: m.role, content: m.content });
  }
  return out;
}
