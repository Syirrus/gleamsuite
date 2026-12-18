/**
 * Module-aware AI tasks. Each task turns structured input from an editor into
 * a system prompt and a user message. Safe to import in the browser: this file
 * has no provider code.
 */

export type AIModule = "docs" | "sheets" | "slides" | "drive";

export type AITaskId =
  | "docs.draft"
  | "docs.rewrite"
  | "docs.summarize"
  | "sheets.formula"
  | "sheets.analyze"
  | "slides.layout"
  | "slides.outline"
  | "chat";

export interface AITaskInput {
  /** What the user asked for. */
  instruction: string;
  /** Selected text, surrounding document text, a table as CSV, or slide text. */
  context?: string;
  /** Extra hints such as the active cell ("B7") or the document title. */
  meta?: Record<string, string>;
}

export interface AIMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AITaskDef {
  id: AITaskId;
  module: AIModule;
  label: string;
  placeholder: string;
  /** How the editor should treat the answer. */
  output: "markdown" | "formula" | "json" | "text";
}

export const AI_TASKS: AITaskDef[] = [
  { id: "docs.draft", module: "docs", label: "Draft section", placeholder: "Describe the section to write", output: "markdown" },
  { id: "docs.rewrite", module: "docs", label: "Rewrite selection", placeholder: "How should it change? (shorter, friendlier...)", output: "markdown" },
  { id: "docs.summarize", module: "docs", label: "Summarize", placeholder: "Optional focus for the summary", output: "markdown" },
  { id: "sheets.formula", module: "sheets", label: "Generate formula", placeholder: "Describe what to calculate", output: "formula" },
  { id: "sheets.analyze", module: "sheets", label: "Analyze data", placeholder: "What do you want to know about this data?", output: "markdown" },
  { id: "slides.layout", module: "slides", label: "Suggest layout", placeholder: "Describe what this slide should communicate", output: "json" },
  { id: "slides.outline", module: "slides", label: "Outline deck", placeholder: "Topic and audience of the presentation", output: "json" },
  { id: "chat", module: "drive", label: "Ask", placeholder: "Ask anything", output: "markdown" },
];

export function tasksFor(module: AIModule): AITaskDef[] {
  return AI_TASKS.filter((t) => t.module === module);
}

export const SUPPORTED_FUNCTIONS = [
  "SUM", "AVERAGE", "MIN", "MAX", "COUNT", "COUNTA", "IF", "IFERROR", "AND", "OR", "NOT",
  "VLOOKUP", "HLOOKUP", "INDEX", "MATCH", "SUMIF", "COUNTIF", "AVERAGEIF", "ROUND", "ROUNDUP",
  "ROUNDDOWN", "ABS", "SQRT", "POWER", "MOD", "INT", "CONCAT", "CONCATENATE", "LEN", "UPPER",
  "LOWER", "TRIM", "LEFT", "RIGHT", "MID", "TODAY", "NOW", "MEDIAN", "PRODUCT",
];

const ctx = (input: AITaskInput, label: string) =>
  input.context?.trim() ? `\n\n<${label}>\n${input.context.trim()}\n</${label}>` : "";

const meta = (input: AITaskInput) => {
  const entries = Object.entries(input.meta ?? {}).filter(([, v]) => v);
  return entries.length ? `\n\n${entries.map(([k, v]) => `${k}: ${v}`).join("\n")}` : "";
};

/** Builds the provider-neutral prompt for a task. */
export function buildPrompt(task: AITaskId, input: AITaskInput): { system: string; messages: AIMessage[] } {
  const ask = input.instruction.trim();
  switch (task) {
    case "docs.draft":
      return {
        system:
          "You write sections for a document inside a word processor. Return only the section itself as Markdown (headings, paragraphs, lists, tables where useful). Match the tone and terminology of the existing document when one is given. Do not add a preamble or closing remarks, because your text is inserted straight into the document.",
        messages: [{ role: "user", content: `Write this section: ${ask}${meta(input)}${ctx(input, "document")}` }],
      };
    case "docs.rewrite":
      return {
        system:
          "You revise text inside a word processor. Return only the revised text as Markdown, with no commentary, because it replaces the user's selection directly. Keep facts, names and numbers unchanged unless asked to change them.",
        messages: [{ role: "user", content: `Rewrite the selection. ${ask || "Improve clarity and flow."}${ctx(input, "selection")}` }],
      };
    case "docs.summarize":
      return {
        system:
          "You summarize documents. Return a short Markdown summary: one sentence with the main point, then the key points as a list. Only state what the document says.",
        messages: [{ role: "user", content: `Summarize this document.${ask ? ` Focus: ${ask}` : ""}${ctx(input, "document")}` }],
      };
    case "sheets.formula":
      return {
        system:
          `You write spreadsheet formulas. Reply with exactly one formula starting with "=" and nothing else: no explanation, no code fence. It is typed into a cell as-is. Use A1 references and only these functions: ${SUPPORTED_FUNCTIONS.join(", ")}. Use commas between arguments. The data sample includes row numbers and column letters so you can reference real ranges.`,
        messages: [{ role: "user", content: `${ask}${meta(input)}${ctx(input, "sheet")}` }],
      };
    case "sheets.analyze":
      return {
        system:
          "You analyze spreadsheet data given as CSV with column letters and row numbers. Answer the question in concise Markdown. Quote the numbers you rely on and reference cells in A1 notation. If the data cannot answer the question, say what is missing.",
        messages: [{ role: "user", content: `${ask || "Describe the notable patterns in this data."}${ctx(input, "sheet")}` }],
      };
    case "slides.layout":
      return {
        system:
          `You design a single presentation slide on a 960x540 canvas. Reply with only a JSON object, no code fence, shaped as {"layout":"title"|"title-content"|"two-column"|"section"|"blank","elements":[{"type":"text"|"rect"|"ellipse","role":"title"|"subtitle"|"body"|null,"x":number,"y":number,"w":number,"h":number,"text":string,"fontSize":number,"bold":boolean,"align":"left"|"center"|"right"}]}. Keep every element inside the canvas with at least 40px margins, avoid overlaps, use at most 6 elements, and keep body text under 40 words. Separate bullet points with newline characters.`,
        messages: [{ role: "user", content: `${ask}${ctx(input, "current_slide")}` }],
      };
    case "slides.outline":
      return {
        system:
          `You outline presentations. Reply with only a JSON object, no code fence, shaped as {"slides":[{"title":string,"bullets":string[],"notes":string}]}. Use 5 to 10 slides unless asked otherwise, at most 5 short bullets per slide, and one or two sentences of speaker notes per slide.`,
        messages: [{ role: "user", content: `${ask}${ctx(input, "existing_deck")}` }],
      };
    default:
      return {
        system: "You are a helpful assistant inside an office suite. Answer concisely in Markdown.",
        messages: [{ role: "user", content: `${ask}${ctx(input, "context")}` }],
      };
  }
}

/** Pulls a single formula out of a model reply, tolerating stray fences or prose. */
export function extractFormula(text: string): string | null {
  const cleaned = text.replace(/```[a-z]*\n?/gi, "").replace(/```/g, "").trim();
  const line = cleaned.split("\n").map((l) => l.trim()).find((l) => l.startsWith("="));
  return line ?? null;
}

/** Parses a JSON object out of a model reply, tolerating code fences. */
export function extractJson<T = unknown>(text: string): T | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}

export type AIProviderId = "anthropic" | "openai" | "ollama" | "custom";

/** What the settings UI may know about the active AI configuration (never the key). */
export interface AIPublicConfig {
  configured: boolean;
  provider: AIProviderId | null;
  model: string | null;
  baseUrl: string | null;
  hasApiKey: boolean;
  /** Where the active configuration comes from. */
  source: "settings" | "env" | "none";
}

export interface AIUsageRow {
  userId: string;
  userName: string;
  module: string;
  provider: string;
  model: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

/** Events of the `/api/ai/complete` server-sent stream. */
export type AIStreamEvent =
  | { type: "delta"; text: string }
  | { type: "done"; usage: { inputTokens: number; outputTokens: number }; model: string }
  | { type: "error"; message: string };
