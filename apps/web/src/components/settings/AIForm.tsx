"use client";
import * as React from "react";
import type { AIProviderId, AIPublicConfig } from "@gleamsuite/core";
import { Button, Field, Input, Select, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { AdminOnly } from "./SettingsNav";

const PROVIDERS: Record<AIProviderId, { label: string; modelHint: string; urlHint: string; needsKey: boolean; needsUrl: boolean }> = {
  anthropic: { label: "Anthropic", modelHint: "Leave empty for claude-opus-5-5.", urlHint: "Optional. Only for a gateway in front of the Anthropic API.", needsKey: true, needsUrl: false },
  openai: { label: "OpenAI", modelHint: "The model id from your OpenAI account.", urlHint: "Optional. Defaults to https://api.openai.com/v1.", needsKey: true, needsUrl: false },
  ollama: { label: "Ollama (local models)", modelHint: "A model you have pulled, for example llama3.2.", urlHint: "Defaults to http://localhost:11434/v1. From Docker use http://host.docker.internal:11434/v1.", needsKey: false, needsUrl: false },
  custom: { label: "Custom OpenAI-compatible endpoint", modelHint: "The model id your endpoint expects.", urlHint: "Base URL ending in /v1, for example LM Studio, vLLM, LiteLLM or OpenRouter.", needsKey: false, needsUrl: true },
};

export function AIForm({ initial, isAdmin }: { initial: AIPublicConfig; isAdmin: boolean }) {
  const toast = useToast();
  const [status, setStatus] = React.useState(initial);
  const [provider, setProvider] = React.useState<AIProviderId>(initial.provider ?? "anthropic");
  const [model, setModel] = React.useState(initial.source === "settings" ? (initial.model ?? "") : "");
  const [baseUrl, setBaseUrl] = React.useState(initial.source === "settings" ? (initial.baseUrl ?? "") : "");
  const [apiKey, setApiKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const p = PROVIDERS[provider];

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      setStatus(await api<AIPublicConfig>("/settings/ai", { method: "PUT", body: { provider, model, baseUrl: baseUrl || undefined, apiKey: apiKey || undefined } }));
      setApiKey("");
      toast("AI settings saved");
    });
  };

  const sourceText =
    status.source === "settings"
      ? "Configured here in workspace settings."
      : status.source === "env"
        ? "Configured through environment variables (AI_PROVIDER, AI_MODEL, AI_API_KEY, AI_BASE_URL). Saving this form overrides them."
        : "Not configured. AI features stay hidden until a provider is set here or through environment variables.";

  return (
    <div className="space-y-6">
      {!isAdmin && <AdminOnly />}
      <div className="rounded-lg border border-border bg-surface p-4 text-sm">
        <div className="font-medium">{status.configured ? `Active: ${PROVIDERS[status.provider!].label} · ${status.model}` : "AI is off"}</div>
        <p className="mt-1 text-muted">{sourceText}</p>
      </div>

      {isAdmin && (
        <form onSubmit={save} className="space-y-4">
          <Field label="Provider">
            <Select className="w-full" value={provider} onChange={(e) => setProvider(e.target.value as AIProviderId)}>
              {(Object.keys(PROVIDERS) as AIProviderId[]).map((id) => (
                <option key={id} value={id}>
                  {PROVIDERS[id].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Model" hint={p.modelHint}>
            <Input value={model} onChange={(e) => setModel(e.target.value)} required={provider !== "anthropic"} />
          </Field>
          <Field label="Base URL" hint={p.urlHint}>
            <Input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required={p.needsUrl} placeholder="https://" />
          </Field>
          <Field
            label={`API key${p.needsKey ? "" : " (optional)"}`}
            hint={status.source === "settings" && status.hasApiKey ? "A key is stored. Leave empty to keep it. Keys are encrypted and never shown again." : "Stored encrypted on the server and never sent to browsers."}
          >
            <Input type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" disabled={busy}>
              Save
            </Button>
            <Button
              disabled={busy || !status.configured}
              onClick={() =>
                run(async () => {
                  const res = await api<{ reply: string; tools: boolean }>("/settings/ai/test", { method: "POST" });
                  toast(
                    `Connection works. The model replied: ${res.reply || "(empty)"}. ${
                      res.tools
                        ? "It supports tool calling, so the assistant can edit files."
                        : "It did not call a tool, so the assistant that edits files may not work with this model."
                    }`,
                  );
                })
              }
            >
              Test connection
            </Button>
            {status.source === "settings" && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    setStatus(await api<AIPublicConfig>("/settings/ai", { method: "DELETE" }));
                    toast("Workspace AI settings removed");
                  })
                }
              >
                Remove and use environment
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
