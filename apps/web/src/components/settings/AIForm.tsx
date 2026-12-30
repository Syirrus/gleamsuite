"use client";
import * as React from "react";
import { AI_THINKING_LEVELS, type AIProviderId, type AIPublicConfig } from "@gleamsuite/core";
import { Button, Field, Input, Select, cn, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { AdminOnly } from "./SettingsNav";
import { OtherModels, type ProviderText } from "./OtherModels";
import { TasksPoolForm } from "./TasksPoolForm";

const PROVIDERS: Record<AIProviderId, ProviderText> = {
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
        {status.configured && (
          <p className="mt-2 text-muted">
            Whatever the assistant works with is sent to this service. That is only private if you run the model yourself; with any other
            provider, assume it is in someone else&apos;s hands.
          </p>
        )}
        {status.configured && (
          <ul className="mt-3 space-y-1">
            {status.caps ? (
              <>
                <li>
                  {status.caps.tools
                    ? "Editing files: yes. The model called a tool in the test, so the assistant can propose edits."
                    : "Editing files: no. The model did not call a tool in the test, so the assistant that edits files will probably not work with it. Summaries and drafts still do."}
                </li>
                <li>
                  {status.caps.vision
                    ? "Seeing pictures: yes. The assistant may send pictures of the sheet, slide or document."
                    : "Seeing pictures: no. The model did not recognise the test picture, so the assistant sends text only."}
                </li>
                <li className="text-muted">Tested {new Date(status.caps.testedAt).toLocaleString()}.</li>
              </>
            ) : (
              <li className="text-muted">Not tested yet. Use Test connection to find out what this model can do.</li>
            )}
          </ul>
        )}
      </div>

      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.refsLocalOnly}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { refsLocalOnly: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Keep other files on this network</span>
            <span className="block text-muted">
              People can attach other Drive files to an assistant request, and the assistant in Drive can read files to sort, rename or
              summarise them. With this on, both only work while the AI service runs on this machine or the local network. The file a
              person has open is still sent when they ask its assistant.
              {status.refsLocalOnly && !status.refsAllowed && " The current service is outside this network, so attaching and reading are switched off."}
            </span>
          </span>
        </label>
      )}
      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.research}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                await api("/settings/research", { method: "PUT", body: { on: e.target.checked } });
                setStatus(await api<AIPublicConfig>("/ai/config"));
              })
            }
          />
          <span>
            <span className="font-medium">Save research</span>
            <span className="block text-muted">
              Questions asked in Re:Search are kept with their answers and the pages they came from, so people can go on later and check
              the facts. Each person sees only their own, and it counts towards their storage. With this off, recent searches stay in the
              browser only. What was saved before stays until its owner deletes it.
            </span>
          </span>
        </label>
      )}
      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.runCode}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { runCode: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Run programs in Re:Search</span>
            <span className="block text-muted">
              Ask for a game, a page or a small tool, and it runs beside the chat. It runs only in the browser, in a locked frame that
              reaches neither the internet nor anything in GleamSuite. With this off, a program in an answer is shown as code.
            </span>
          </span>
        </label>
      )}
      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.photoLocation}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { photoLocation: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Let the assistant read where photos were taken</span>
            <span className="block text-muted">
              Many photos record the place they were taken. With this on, the assistant in Drive is given that location when it looks at a
              photo&apos;s details, so it can answer questions such as which photos were taken in the same place. The location is sent to the
              AI service like other file details. With it off, the assistant only learns that a location is recorded.
            </span>
          </span>
        </label>
      )}
      {isAdmin && status.configured && (
        <div className="grid gap-4 rounded-lg border border-border bg-surface p-4 sm:grid-cols-2">
          <Field
            label="Thinking level"
            hint="How hard the model thinks before it answers, for everyone. What each level does depends on the model: many local models only tell Off from the rest, and some cannot switch thinking off. Lower is faster and uses less of the context."
          >
            <Select
              value={status.thinking}
              disabled={busy}
              onChange={(e) =>
                run(async () => {
                  setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { thinking: e.target.value } }));
                })
              }
            >
              {AI_THINKING_LEVELS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="Context size (tokens)"
            hint={
              status.contextSource === "service"
                ? `The AI service reports ${status.contextTokens?.toLocaleString()} tokens for this model. The size itself is set where the model is loaded; type a number here only to override what people are shown.`
                : status.contextSource === "admin"
                  ? "Set here. Clear the box and save to go back to what the AI service reports."
                  : status.contextSource === "model"
                    ? `This model's published size is ${status.contextTokens?.toLocaleString()} tokens.`
                    : "The AI service does not say how much the model can hold. Type the model's context size so people can see how much room a conversation has left."
            }
          >
            <form method="post"
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const raw = new FormData(e.currentTarget).get("context")?.toString().replace(/[,\s]/g, "") ?? "";
                const n = raw ? Number(raw) : null;
                if (n !== null && (!Number.isInteger(n) || n < 1000)) return;
                run(async () => {
                  setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { contextTokens: n } }));
                });
              }}
            >
              <Input
                name="context"
                inputMode="numeric"
                key={`${status.contextSource}:${status.contextTokens}`}
                defaultValue={status.contextSource === "admin" ? String(status.contextTokens) : ""}
                placeholder={status.contextTokens ? status.contextTokens.toLocaleString() : "for example 32768"}
              />
              <Button type="submit" disabled={busy}>
                Save
              </Button>
            </form>
          </Field>
        </div>
      )}

      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.keepEarlier}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { keepEarlier: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Remember the early part of long conversations</span>
            <span className="block text-muted">
              When a conversation gets longer than the model can hold, the newest questions and answers go along in full, together with all
              earlier questions and the parts of earlier answers that fit what is asked. With this off, the model only gets the last six
              questions and answers, however long the conversation is.
            </span>
          </span>
        </label>
      )}
      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.simple}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { simple: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Simple mode</span>
            <span className="block text-muted">
              For smaller models that get confused by many tools. The assistant keeps only the basic ones (read, write, replace, delete, basic
              formatting) and works one step at a time. Charts, picture placement, themes and similar are declined.
            </span>
          </span>
        </label>
      )}

      {isAdmin && status.configured && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={status.serverRuns}
            disabled={busy}
            onChange={(e) =>
              run(async () => {
                setStatus(await api<AIPublicConfig>("/settings/ai/mode", { method: "PUT", body: { serverRuns: e.target.checked } }));
              })
            }
          />
          <span>
            <span className="font-medium">Let the server do the assistant&apos;s work</span>
            <span className="block text-muted">
              Requests go on when the page is closed, the phone sleeps or the server restarts, and can be followed and answered on any device.
              Changes to files still wait for a person. What the assistant is working on is kept on this server for that time. With this off,
              requests run in the browser as before and stop when its page closes. This holds for Drive, Re:Search, documents, spreadsheets and
              presentations.
            </span>
          </span>
        </label>
      )}

      {isAdmin && status.configured && <WebSearchForm onChange={async () => setStatus(await api<AIPublicConfig>("/ai/config"))} />}

      {isAdmin && status.configured && <TasksPoolForm />}

      {isAdmin && (
        <form method="post" onSubmit={save} className="space-y-4">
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
                  const res = await api<{ reply: string; tools: boolean; vision: boolean }>("/settings/ai/test", { method: "POST" });
                  setStatus(await api<AIPublicConfig>("/ai/config"));
                  toast(`Connection works. The model replied: ${res.reply || "(empty)"}. The results are shown above.`);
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
      {isAdmin && status.configured && <OtherModels providers={PROVIDERS} />}
    </div>
  );
}

/** The admin's SearXNG connection: people can then let the assistant look things up on the web. */
interface WebSetting {
  url: string;
  enabled: boolean;
  discover: string[];
  maps: boolean;
}
interface EngineCheck {
  name: string;
  works?: boolean;
  results?: number;
  problem?: string;
}

function WebSearchForm({ onChange }: { onChange: () => Promise<void> }) {
  const toast = useToast();
  const [saved, setSaved] = React.useState<WebSetting | null>(null);
  /** The independent engines the instance has, once checked; until then, the ones chosen. */
  const [checked, setChecked] = React.useState<EngineCheck[] | null>(null);
  const [url, setUrl] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    api<WebSetting>("/settings/ai/web")
      .then((s) => {
        setSaved(s);
        setUrl(s.url);
      })
      .catch(() => setSaved({ url: "", enabled: false, discover: [], maps: true }));
  }, []);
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
  const store = (next: { url: string; enabled: boolean; discover?: string[]; maps?: boolean }, done = next.url.trim() ? "Web search settings saved" : "Web search removed") =>
    run(async () => {
      setSaved(await api<WebSetting>("/settings/ai/web", { method: "PUT", body: next }));
      await onChange();
      toast(done);
    });
  const engines: EngineCheck[] = checked ?? saved?.discover.map((name) => ({ name })) ?? [];
  if (!saved) return null;
  return (
    <form method="post"
      className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        store({ url, enabled: saved.enabled || !saved.url });
      }}
    >
      <div>
        <div className="font-medium">Web search</div>
        <p className="mt-1 text-muted">
          Connect your own SearXNG instance and people can switch on web search in the assistant, for light research such as current
          facts and sources. It is off for each person until they switch it on. The search terms the model writes go to the instance,
          which passes them on to the search engines it uses. A request that searched always waits for approval before anything changes.
        </p>
      </div>
      <Field label="SearXNG address" hint="For example https://search.example.com. The instance must allow JSON: add json under search > formats in its settings.yml.">
        <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
      </Field>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={saved.enabled}
          disabled={busy || !saved.url}
          onChange={(e) => store({ url: saved.url, enabled: e.target.checked })}
        />
        Let people search the web from the assistant
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy || url.trim() === saved.url}>
          Save
        </Button>
        <Button
          disabled={busy || !url.trim()}
          onClick={() =>
            run(async () => {
              const r = await api<{ results: number; first: string | null }>("/settings/ai/web/test", { method: "POST", body: { url } });
              toast(r.results ? `Search works: ${r.results} results, the first "${r.first}".` : "The instance answered, but found nothing for a test search.");
            })
          }
        >
          Test
        </Button>
        {saved.url && (
          <Button variant="ghost" disabled={busy} onClick={() => store({ url: "", enabled: false })}>
            Remove
          </Button>
        )}
      </div>
      {saved.url && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="font-medium">Maps</div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={saved.maps}
              disabled={busy}
              onChange={(e) => store({ url: saved.url, enabled: saved.enabled, maps: e.target.checked }, e.target.checked ? "Maps switched on" : "Maps switched off")}
            />
            Show places and routes on a map
          </label>
          <p className="text-muted">
            For questions such as where something is or how to get there. This server then asks three free services that run on
            OpenStreetMap data: Nominatim for places, Valhalla for routes and OpenFreeMap for the map. They see this server, never the
            person asking. For "near me" people are asked first, and can type a town instead of sharing their location.
          </p>
        </div>
      )}
      {saved.url && (
        <div className="space-y-2 border-t border-border pt-3">
          <div>
            <div className="font-medium">Discover</div>
            <p className="mt-1 text-muted">
              On Re:Search, people can switch on Discover to also see independent sites that the big search engines tend to miss. It asks
              these small web engines, which keep their own indexes, and shows only the sites the usual results did not include. They work
              even if the instance has them switched off for ordinary searches.
            </p>
          </div>
          <ul className="space-y-1.5">
            {engines.map((e) => (
              <li key={e.name}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={saved.discover.includes(e.name)}
                    disabled={busy}
                    onChange={(ev) =>
                      store(
                        { url: saved.url, enabled: saved.enabled, discover: ev.target.checked ? [...saved.discover, e.name] : saved.discover.filter((n) => n !== e.name) },
                        "Discover engines saved",
                      )
                    }
                  />
                  <span className="capitalize">{e.name}</span>
                  {e.works !== undefined && (
                    <span className={cn("text-xs", e.works ? "text-accent" : "text-muted")}>
                      {e.works ? `answers (${e.results} results)` : `not answering${e.problem ? `: ${e.problem}` : ""}`}
                    </span>
                  )}
                </label>
              </li>
            ))}
            {engines.length === 0 && <li className="text-muted">No engines chosen, so Discover is off.</li>}
          </ul>
          <Button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await api<{ engines: EngineCheck[] }>("/settings/ai/web/engines", { method: "POST" });
                setChecked(r.engines);
                if (!r.engines.length) toast("This instance has none of the independent engines Discover can use.", "error");
              })
            }
          >
            Check which engines answer
          </Button>
        </div>
      )}
    </form>
  );
}
