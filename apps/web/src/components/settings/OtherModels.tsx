"use client";
import * as React from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { AIOtherModel, AIProviderId } from "@gleamsuite/core";
import { Button, Dialog, Field, IconButton, Input, Select, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { askAIStatus } from "@/lib/aiStatus";

export interface ProviderText {
  label: string;
  modelHint: string;
  urlHint: string;
  needsKey: boolean;
  needsUrl: boolean;
}
type Draft = { id?: string; name: string; provider: AIProviderId; model: string; baseUrl: string; apiKey: string; contextTokens: string; hasApiKey?: boolean };
const EMPTY: Draft = { name: "", provider: "openai", model: "", baseUrl: "", apiKey: "", contextTokens: "" };

/** More models beside everybody's: each person chooses among them in the options of a message box. */
export function OtherModels({ providers }: { providers: Record<AIProviderId, ProviderText> }) {
  const toast = useToast();
  const [models, setModels] = React.useState<AIOtherModel[] | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  React.useEffect(() => {
    api<{ models: AIOtherModel[] }>("/settings/ai/models").then((r) => setModels(r.models), () => setModels([]));
  }, []);
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };
  const test = async (id: string) => {
    const res = await api<{ tools: boolean; vision: boolean }>("/settings/ai/test", { method: "POST", body: { model: id } });
    setModels((await api<{ models: AIOtherModel[] }>("/settings/ai/models")).models);
    toast(`It works.${res.tools ? "" : " It did not call a tool in the test, so it will probably not be able to edit files."}`);
  };
  const save = (d: Draft) =>
    run("save", async () => {
      const tokens = Number(d.contextTokens.replace(/[,\s]/g, ""));
      const { models, id } = await api<{ models: AIOtherModel[]; id: string }>("/settings/ai/models", {
        body: { ...(d.id ? { id: d.id } : {}), name: d.name.trim() || undefined, provider: d.provider, model: d.model.trim(), baseUrl: d.baseUrl.trim() || undefined, apiKey: d.apiKey || undefined, contextTokens: tokens >= 1000 ? Math.round(tokens) : undefined },
      });
      setModels(models);
      setDraft(null);
      void askAIStatus();
      // Whether it can edit files and see pictures is found out at once; that it is saved does not depend on it.
      await test(id).catch((err) => toast(`Saved, but it did not answer: ${errorMessage(err)}`, "error"));
    });
  const p = draft && providers[draft.provider];
  if (!models) return null;
  return (
    <section className="rounded-lg border border-border bg-surface p-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-medium">More models to choose from</div>
          <p className="mt-1 text-muted">
            Everyone starts with the model above. The models listed here can be chosen instead, in the options of any message box. People see their names and whether they run on your network, never the key. One on your network that sees pictures also reads scans and photos while the anonymizer is on, whichever model is chosen.
          </p>
        </div>
        <Button className="shrink-0" onClick={() => setDraft(EMPTY)}>
          <Plus size={14} /> Add
        </Button>
      </div>
      {models.length > 0 && (
        <ul className="mt-3 divide-y divide-border border-t border-border">
          {models.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <div className="truncate font-medium">{m.name || m.model}</div>
                <div className="truncate text-xs text-muted">
                  {providers[m.provider].label}, {m.local ? "on your network" : "outside your network"}
                  {m.caps ? `. ${m.caps.tools ? "Edits files" : "Cannot edit files"}${m.caps.vision ? ", sees pictures" : ""}` : ". Not tested yet"}
                </div>
              </div>
              <Button size="sm" disabled={!!busy} onClick={() => run(m.id, () => test(m.id))}>
                {busy === m.id ? "Testing…" : "Test"}
              </Button>
              <IconButton label={`Change ${m.name || m.model}`} disabled={!!busy} onClick={() => setDraft({ id: m.id, name: m.name ?? "", provider: m.provider, model: m.model, baseUrl: m.baseUrl ?? "", apiKey: "", contextTokens: m.contextTokens ? String(m.contextTokens) : "", hasApiKey: m.hasApiKey })}>
                <Pencil size={14} />
              </IconButton>
              <IconButton
                label={`Remove ${m.name || m.model}`} disabled={!!busy}
                onClick={() =>
                  run(m.id, async () => {
                    setModels((await api<{ models: AIOtherModel[] }>(`/settings/ai/models/${m.id}`, { method: "DELETE" })).models);
                    void askAIStatus();
                    toast("Removed. Whoever had chosen it is back on everybody's model.");
                  })
                }
              >
                <Trash2 size={14} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "Change this model" : "Add a model"}>
        {draft && p && (
          <form
            method="post" className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save(draft);
            }}
          >
            <Field label="Provider">
              <Select className="w-full" value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value as AIProviderId })}>
                {(Object.keys(providers) as AIProviderId[]).map((id) => (
                  <option key={id} value={id}>
                    {providers[id].label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Model" hint={p.modelHint}>
              <Input value={draft.model} required={draft.provider !== "anthropic"} onChange={(e) => setDraft({ ...draft, model: e.target.value })} />
            </Field>
            <Field label="Name (optional)" hint="What people see. Without one they see the model id.">
              <Input value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label="Base URL" hint={p.urlHint}>
              <Input type="url" value={draft.baseUrl} required={p.needsUrl} placeholder="https://" onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} />
            </Field>
            <Field label={`API key${p.needsKey ? "" : " (optional)"}`} hint={draft.hasApiKey ? "A key is stored. Leave empty to keep it." : "Stored encrypted on the server and never sent to browsers."}>
              <Input type="password" autoComplete="off" value={draft.apiKey} onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })} />
            </Field>
            <Field label="Context size in tokens (optional)" hint="Only where the service does not report it.">
              <Input inputMode="numeric" value={draft.contextTokens} placeholder="for example 128000" onChange={(e) => setDraft({ ...draft, contextTokens: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={!!busy}>
                {busy === "save" ? "Saving…" : "Save and test"}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </section>
  );
}
