"use client";
import * as React from "react";
import Link from "next/link";
import { Sparkles, Square, X } from "lucide-react";
import { isReadTool, tasksFor, type AIAgentMessage, type AIPublicConfig, type AITaskDef, type AIToolCall } from "@gleamsuite/core";
import { Button, IconButton, Select, Textarea, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { runAgentStep, runAI } from "@/lib/ai";
import type { Collab } from "@/lib/collab";
import type { AIConfig } from "./EditorChrome";

const IMAGES_KEY = "gleamsuite.ai.images";
const MAX_AGENT_ROUNDS = 8;

/** Side panel that runs module-specific AI tasks and hands the result back to the editor. */
export function AIPanel({ collab, config, onClose }: { collab: Collab; config: AIConfig; onClose: () => void }) {
  const toast = useToast();
  const tasks = React.useMemo(() => tasksFor(config.module), [config.module]);
  const agent = collab.readOnly ? undefined : config.agent;
  const [task, setTask] = React.useState<AITaskDef>(tasks[0]!);
  /** "agent" = the assistant that proposes edits; otherwise one of the single-answer tasks. */
  const [mode, setMode] = React.useState<"agent" | "task">(agent ? "agent" : "task");
  const [activity, setActivity] = React.useState<string[]>([]);
  const [staged, setStaged] = React.useState<{ call: AIToolCall; summary: string }[]>([]);
  const [instruction, setInstruction] = React.useState("");
  const [output, setOutput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [sendImages, setSendImages] = React.useState(true);
  React.useEffect(() => {
    if (localStorage.getItem(IMAGES_KEY) === "off") setSendImages(false);
  }, []);
  const [status, setStatus] = React.useState<AIPublicConfig | null>(null);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    api<AIPublicConfig>("/ai/config").then(setStatus).catch(() => setStatus(null));
    return () => abort.current?.abort();
  }, []);

  const runAgent = async (signal: AbortSignal) => {
    if (!agent) return;
    const input = agent.getInput();
    let images: string[] = [];
    if (agent.getImages && sendImages) images = await agent.getImages().catch(() => []);
    const messages: AIAgentMessage[] = [{ role: "user", content: instruction, ...(images.length ? { images } : {}) }];
    if (images.length) setActivity((a) => [...a, images.length === 1 ? "Sent a picture" : `Sent ${images.length} pictures`]);
    const proposed: { call: AIToolCall; summary: string }[] = [];
    let said = "";
    for (let round = 0; round < MAX_AGENT_ROUNDS; round++) {
      const before = said ? `${said}\n\n` : "";
      const ask = () =>
        runAgentStep({ module: config.module, fileId: collab.fileId, ...input, messages }, { signal, onDelta: (t) => setOutput(before + t) });
      let step;
      try {
        step = await ask();
      } catch (err) {
        if (round > 0 || !images.length || (err as Error).name === "AbortError") throw err;
        // Models without vision reject the request; carry on from the text outline alone.
        messages[0] = { role: "user", content: instruction };
        setOutput("");
        setActivity((a) => [...a, `The model did not accept the picture (${errorMessage(err)}). Continuing without it.`]);
        step = await ask();
      }
      if (step.text.trim()) said = before + step.text.trim();
      setOutput(said);
      if (!step.toolCalls.length) return;
      messages.push({ role: "assistant", content: step.text, toolCalls: step.toolCalls, providerData: step.providerData });
      for (const call of step.toolCalls) {
        let result: string;
        try {
          if ("__invalid" in call.arguments) throw new Error("The arguments were not valid JSON.");
          if (isReadTool(call.name)) {
            result = agent.read(call);
            const what = call.arguments.range ?? (call.arguments.slide !== undefined ? `slide ${String(call.arguments.slide)}` : "the file");
            setActivity((a) => [...a, `Read ${String(what)}`]);
          } else {
            const summary = agent.describe(call);
            const key = JSON.stringify([call.name, call.arguments]);
            const again = proposed.findIndex((p) => JSON.stringify([p.call.name, p.call.arguments]) === key);
            if (again >= 0) {
              result = `This exact edit is already recorded as step ${again + 1}; it was not added again. If everything the user asked for is proposed, reply with a short summary and call no more tools.`;
            } else {
              proposed.push({ call, summary });
              setStaged([...proposed]);
              result = `Recorded as proposed step ${proposed.length}; the user will approve it later. Do not propose this edit again. When everything the user asked for is proposed, reply with a short summary and call no more tools.`;
            }
          }
        } catch (err) {
          result = `Error: ${errorMessage(err)}`;
          setActivity((a) => [...a, `The model made a mistake in a step (${call.name}) and was asked to correct it: ${errorMessage(err)}`]);
        }
        messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: result });
      }
    }
    setActivity((a) => [...a, "Stopped after the step limit."]);
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setOutput("");
    setActivity([]);
    setStaged([]);
    abort.current = new AbortController();
    try {
      if (mode === "agent") {
        await runAgent(abort.current.signal);
        return;
      }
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
              value={mode === "agent" ? "agent" : task.id}
              onChange={(e) => {
                if (e.target.value === "agent") setMode("agent");
                else {
                  setMode("task");
                  setTask(tasks.find((t) => t.id === e.target.value)!);
                }
                setOutput("");
                setActivity([]);
                setStaged([]);
              }}
            >
              {agent && <option value="agent">Assistant (can edit this file)</option>}
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Textarea
              rows={3}
              placeholder={mode === "agent" ? config.module === "slides"
                    ? "Tell the assistant what to change, for example: tidy up this slide"
                    : config.module === "docs"
                    ? "Tell the assistant what to change, for example: add a summary at the top"
                    : "Tell the assistant what to change, for example: put a total in D10" : task.placeholder}
              value={instruction} onChange={(e) => setInstruction(e.target.value)} />
            {mode === "agent" && agent?.getImages && (
              <label className="flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={sendImages}
                  onChange={(e) => {
                    setSendImages(e.target.checked);
                    localStorage.setItem(IMAGES_KEY, e.target.checked ? "on" : "off");
                  }}
                />
                {agent.imagesLabel ?? "Show the model a picture"} (needs a vision model)
              </label>
            )}
            <div className="flex items-center gap-2">
              {running ? (
                <Button onClick={() => abort.current?.abort()}>
                  <Square size={13} /> Stop
                </Button>
              ) : (
                <Button type="submit" variant="primary" disabled={!instruction.trim()}>
                  {mode === "agent" ? "Ask" : "Generate"}
                </Button>
              )}
              {status?.model && <span className="truncate text-xs text-muted">{status.model}</span>}
            </div>
          </form>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {activity.length > 0 && (
              <ul className="mb-2 space-y-0.5 text-xs text-muted">
                {activity.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            )}
            {staged.length > 0 && (
              <div className="mb-3 rounded-md border border-border">
                <p className="border-b border-border px-2.5 py-1.5 text-xs font-medium text-muted">
                  Proposed changes{running ? "" : " (not applied yet)"}
                </p>
                <ol className="list-decimal space-y-1 py-2 pl-8 pr-2.5 text-sm">
                  {staged.map((s, i) => (
                    <li key={i} className="break-words">
                      {s.summary}
                    </li>
                  ))}
                </ol>
              </div>
            )}
            {output ? (
              <pre className="whitespace-pre-wrap break-words font-sans text-sm">{output}</pre>
            ) : staged.length > 0 ? null : (
              <p className="text-sm text-muted">{running ? "Thinking..." : mode === "agent" ? "The assistant lists the changes it wants to make. Nothing changes until you apply them." : "The answer appears here. You decide whether it goes into the file."}</p>
            )}
          </div>
          {mode === "agent" && staged.length > 0 && !running && agent && (
            <div className="flex gap-2 border-t border-border p-3">
              <Button
                variant="primary"
                onClick={() => {
                  try {
                    agent.apply(staged.map((s) => s.call));
                    toast(`Applied ${staged.length} ${staged.length === 1 ? "change" : "changes"}. Undo reverts them together.`);
                    setStaged([]);
                  } catch (err) {
                    toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
                  }
                }}
              >
                Apply {staged.length} {staged.length === 1 ? "change" : "changes"}
              </Button>
              <Button onClick={() => setStaged([])}>Discard</Button>
            </div>
          )}
          {mode === "task" && output && !running && (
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
