import { isIP } from "node:net";
import type { AIModelChoice, AIProviderId, AIPublicConfig, UserPrefs } from "@gleamsuite/core";
import { PROVIDER_DEFAULTS, configFromEnv, type AIProviderConfig } from "@gleamsuite/core/ai";
import { db, getSetting } from "./db";
import { decrypt } from "./util";

/*
 * Which AI model a request goes to. The admin sets up one for everybody, and may add others for people to choose from.
 */

export interface StoredAI {
  provider: AIProviderId;
  model: string;
  baseUrl?: string;
  apiKeyEnc?: string;
}
/** One of the other models people may choose. */
export interface StoredModel extends StoredAI {
  id: string;
  /** What people see in place of the model's own name. */
  name?: string;
  /** How much it holds, when the service does not say. */
  contextTokens?: number;
}

/** The model for a request. `id` is null for the one the admin set up for everybody. */
export interface ChosenModel extends AIProviderConfig {
  id: string | null;
  name?: string;
  contextTokens?: number;
}

export interface Resolved {
  config: ChosenModel | null;
  source: AIPublicConfig["source"];
}

const opened = (s: StoredAI): AIProviderConfig => ({
  provider: s.provider,
  model: s.model || PROVIDER_DEFAULTS[s.provider].model,
  baseUrl: s.baseUrl || undefined,
  apiKey: s.apiKeyEnc ? (decrypt(s.apiKeyEnc) ?? undefined) : undefined,
});

export const storedModels = async (): Promise<StoredModel[]> => (await getSetting<StoredModel[]>("ai_models")) ?? [];

/** Workspace settings win over environment variables. */
async function mainModel(): Promise<Resolved> {
  const stored = await getSetting<StoredAI>("ai");
  if (stored?.provider) return { source: "settings", config: { ...opened(stored), id: null } };
  const fromEnv = configFromEnv();
  return fromEnv ? { config: { ...fromEnv, id: null }, source: "env" } : { config: null, source: "none" };
}

/** The model one person's request goes to: `model` when the request names one, else what they chose, else everybody's. */
export async function resolveConfig(who?: { prefs?: UserPrefs } | null, model?: string | null): Promise<Resolved> {
  const main = await mainModel();
  const wanted = model === undefined ? who?.prefs?.model : model;
  if (!wanted || !main.config) return main;
  const other = (await storedModels()).find((m) => m.id === wanted);
  return other ? { source: main.source, config: { ...opened(other), id: other.id, ...(other.name ? { name: other.name } : {}), ...(other.contextTokens ? { contextTokens: other.contextTokens } : {}) } } : main;
}

/** Whether a model is on this machine or the local network, so that what is sent does not leave it. */
export function isLocalEndpoint(c: { provider?: AIProviderId; baseUrl?: string; model?: string } | null): boolean {
  const baseUrl = c?.baseUrl || (c?.provider ? PROVIDER_DEFAULTS[c.provider].baseUrl : "");
  // Ollama on this machine passes these on to its own service on the internet.
  if (!baseUrl || /[:-]cloud$/i.test(c?.model ?? "")) return false;
  let host: string;
  try {
    host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const old = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (old) host = [old[1]!, old[2]!].flatMap((h) => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join(".");
  } catch {
    return false;
  }
  return (
    host === "localhost" || host === "::1" || host === "host.docker.internal" || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal") ||
    // Only the address of a machine has such numbers: "10.example.com" is a name like any other.
    (isIP(host) === 4 ? /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) : isIP(host) === 6 ? /^f[cd][0-9a-f]{2}:/.test(host) : !host.includes("."))
  );
}

/** The models on this machine or the local network, which nothing leaves: a person's own choice first, then everybody's, then the others. */
export async function localModels(who?: { prefs?: UserPrefs } | null): Promise<ChosenModel[]> {
  const chosen = (await resolveConfig(who)).config;
  const main = (await mainModel()).config;
  const all = [chosen, main, ...(await storedModels()).map((m): ChosenModel => ({ ...opened(m), id: m.id }))];
  return all.filter((c, i): c is ChosenModel => !!c && isLocalEndpoint(c) && all.findIndex((o) => o?.id === c.id) === i);
}

/**
 * The model for the next step of a request that began with `model`. A request goes on with the one it began with, only
 * not outside the network once the person chose one inside: what is read for them from then on is not covered.
 */
export async function stepModel(who: { prefs?: UserPrefs }, model: string | null | undefined): Promise<Resolved> {
  const now = await resolveConfig(who);
  if (model === undefined || (now.config?.id ?? null) === model) return now;
  const began = await resolveConfig(who, model);
  return !isLocalEndpoint(began.config) && isLocalEndpoint(now.config) ? now : began;
}

const KNOWN: [RegExp, string][] = [
  [/openrouter\.ai/, "OpenRouter"], [/groq\.com/, "Groq"], [/mistral\.ai/, "Mistral"], [/together\.(ai|xyz)/, "Together"], [/deepseek\.com/, "DeepSeek"], [/fireworks\.ai/, "Fireworks"], [/cerebras\.ai/, "Cerebras"],
  [/x\.ai/, "xAI"], [/googleapis\.com/, "Google"], [/azure\.com/, "Azure"], [/:1234\b/, "LM Studio"], [/:11434\b/, "Ollama"], [/openai\.com/, "OpenAI"], [/anthropic\.com/, "Anthropic"],
];
/** Whose service it is, in words. The address itself is for admins only. */
const serviceOf = (m: { provider: AIProviderId; baseUrl?: string }): string =>
  KNOWN.find(([at]) => at.test(m.baseUrl ?? ""))?.[1] ?? (m.provider === "custom" || (m.baseUrl && m.provider === "openai") ? "Own service" : PROVIDER_DEFAULTS[m.provider].label);

/** The models to choose from, the one for everybody first. */
export async function modelChoices(): Promise<AIModelChoice[]> {
  const main = (await mainModel()).config;
  if (!main) return [];
  const all: AIModelChoice[] = [{ id: null, name: main.model, by: serviceOf(main), local: isLocalEndpoint(main) }];
  for (const m of await storedModels()) all.push({ id: m.id, name: m.name || m.model || PROVIDER_DEFAULTS[m.provider].model, by: serviceOf(m), local: isLocalEndpoint({ provider: m.provider, baseUrl: m.baseUrl, model: m.model }) });
  return all;
}

/** Whether the text of a person's files may go to their AI service: an admin can keep it on this network. */
export async function filesMayGo(who?: { prefs?: UserPrefs } | null, model?: string | null): Promise<boolean> {
  return (await getSetting<boolean>("ai_refs_local")) !== true || isLocalEndpoint((await resolveConfig(who, model)).config);
}

/** The models of the workspace changed: whether the anonymizer is on goes by itself again for whom the service moved in or out of the network. */
export async function modelsChanged(wasLocal: boolean): Promise<void> {
  const local = isLocalEndpoint((await mainModel()).config);
  if (local !== wasLocal) await db.query("update users set prefs = prefs - 'anonymizer' where prefs ? 'anonymizer' and not (prefs ? 'model')");
}
