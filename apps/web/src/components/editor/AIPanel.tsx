"use client";
import * as React from "react";
import Link from "next/link";
import { Sparkles, Square, X } from "lucide-react";
import { tasksFor, type AIPublicConfig, type AITaskDef } from "@gleamsuite/core";
import { Button, IconButton, Select, Textarea, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { runAI } from "@/lib/ai";
import type { Collab } from "@/lib/collab";
import type { AIConfig } from "./EditorChrome";

/** Side panel that runs module-specific AI tasks and hands the result back to the editor. */
export function AIPanel({ collab, config, onClose }: { collab: Collab; config: AIConfig; onClose: () => void }) {
  const toast = useToast();
  const tasks = React.useMemo(() => tasksFor(config.module), [config.module]);
  const [task, setTask] = React.useState<AITaskDef>(tasks[0]!);
  const [instruction, setInstruction] = React.useState("");
  const [output, setOutput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [status, setStatus] = React.useState<AIPublicConfig | null>(null);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    api<AIPublicConfig>("/ai/config").then(setStatus).catch(() => setStatus(null));
    return () => abort.current?.abort();
  }, []);

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setOutput("");
    abort.current = new AbortController();
    try {
      const extra = config.getInput(task);
      await runAI(task.id, { instruction, ...extra }, { fileId: collab.fileId, onDelta: setOutput, signal: abort.current.signal });
    } catch (err) {
      if ((err as Error).name !== "AbortError") toast(errorMessage(err), "error");
    } finally {
      setRunning(false);
    }
  };

  const unavailable = status && !status.configured;

  return (
    <aside className="no-print flex w-80 shrink-0 flex-col border-l border-border bg-surface" aria-label="AI assistant">
      <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles size={15} className="text-accent" /> AI assistant
        </h2>
        <IconButton label="Close AI assistant" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      {unavailable ? (
        <div className="p-4 text-sm text-muted">
          <p>No AI provider is configured for this workspace.</p>
          <p className="mt-2">
            An admin can connect Anthropic, OpenAI, Ollama or any OpenAI-compatible endpoint in{" "}
            <Link href="/settings/ai" className="font-medium text-accent hover:underline">
              Settings &gt; AI
            </Link>
            , or set <code className="rounded bg-surface-2 px-1">AI_PROVIDER</code> in the environment.
          </p>
        </div>
      ) : (
        <>
          <form onSubmit={run} className="space-y-2 border-b border-border p-3">
            <Select
              aria-label="Task"
              className="w-full"
              value={task.id}
              onChange={(e) => {
                setTask(tasks.find((t) => t.id === e.target.value)!);
                setOutput("");
              }}
            >
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Textarea rows={3} placeholder={task.placeholder} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
            <div className="flex items-center gap-2">
              {running ? (
                <Button onClick={() => abort.current?.abort()}>
                  <Square size={13} /> Stop
                </Button>
              ) : (
                <Button type="submit" variant="primary">
                  Generate
                </Button>
              )}
              {status?.model && <span className="truncate text-xs text-muted">{status.model}</span>}
            </div>
          </form>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {output ? (
              <pre className="whitespace-pre-wrap break-words font-sans text-sm">{output}</pre>
            ) : (
              <p className="text-sm text-muted">{running ? "Thinking..." : "The answer appears here. You decide whether it goes into the file."}</p>
            )}
          </div>
          {output && !running && (
            <div className="flex gap-2 border-t border-border p-3">
              {config.onApply && !collab.readOnly && (
                <Button variant="primary" onClick={() => config.onApply!(task, output)}>
                  {config.applyLabel?.(task) ?? "Insert"}
                </Button>
              )}
              <Button
                onClick={async () => {
                  await navigator.clipboard.writeText(output);
                  toast("Copied");
                }}
              >
                Copy
              </Button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
