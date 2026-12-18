"use client";
import * as React from "react";
import Link from "next/link";
import { Sparkles, Square, X } from "lucide-react";
import { CANNOT_DO_TOOL, READ_RESULT_TOOL, isReadTool, tasksFor, type AIAgentMessage, type AIPublicConfig, type AITaskDef, type AIToolCall } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Select, Textarea, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { runAgentStep, runAI } from "@/lib/ai";
import type { Collab } from "@/lib/collab";
import type { AIConfig } from "./EditorChrome";

const IMAGES_KEY = "gleamsuite.ai.images";
/** Makes the raw JSON of an edit in progress readable: escaped line breaks and quotes are shown as written. */
const readable = (json: string) => json.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\t/g, "  ");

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
  /** What the model is doing right now, so a long step never looks frozen. */
  const [live, setLive] = React.useState<{ step: number; thinking: string; edit: { name: string; text: string } | null } | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  /** Parts of the request the model said it cannot do. */
  const [cannot, setCannot] = React.useState<string[]>([]);
  const [preview, setPreview] = React.useState<React.ReactNode | null>(null);
  /** How the last assistant run ended; the closing line is written from this, not from the model's own claim. */
  const [ended, setEnded] = React.useState<"done" | "stopped" | "failed" | null>(null);
  React.useEffect(() => {
    if (!running) return;
    const started = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);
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
    if (agent.getImages && sendImages && !blind) images = await agent.getImages().catch(() => []);
    const messages: AIAgentMessage[] = [{ role: "user", content: instruction, ...(images.length ? { images } : {}) }];
    if (images.length) setActivity((a) => [...a, images.length === 1 ? "Sent a picture" : `Sent ${images.length} pictures`]);
    const proposed: { call: AIToolCall; summary: string }[] = [];
    let said = "";
    let verified = false;
    let limit = MAX_AGENT_ROUNDS;
    for (let round = 0; round < limit; round++) {
      const before = said ? `${said}\n\n` : "";
      setLive((l) => ({ step: round + 1, thinking: l?.thinking ?? "", edit: null }));
      const ask = () =>
        runAgentStep(
          { module: config.module, fileId: collab.fileId, ...input, messages },
          {
            signal,
            onDelta: (t) => setOutput(before + t),
            onThinking: (t) => setLive((l) => (l ? { ...l, thinking: t } : l)),
            onEditing: (name, text) => setLive((l) => (l ? { ...l, edit: { name, text } } : l)),
          },
        );
      let step;
      try {
        step = await ask();
      } catch (err) {
        if (round > 0 || !images.length || (err as Error).name === "AbortError") throw err;
        // Models without vision reject the request; carry on from the text outline alone.
        messages[0] = { role: "user", content: instruction };
        images = [];
        setOutput("");
        setActivity((a) => [...a, `The model did not accept the picture (${errorMessage(err)}). Continuing without it.`]);
        step = await ask();
      }
      if (step.text.trim()) said = before + step.text.trim();
      setOutput(said);
      if (!step.toolCalls.length) {
        // One look at the outcome for models that can see: a picture of the file with the edits applied.
        if (verified || !images.length || !proposed.length || !agent.preview) return;
        verified = true;
        // The check gets two more turns at most: one to correct, one to finish. It must not turn into endless nudging.
        limit = round + 3;
        let picture: string | null = null;
        try {
          picture = (await agent.preview(proposed.map((p) => p.call)).image?.()) ?? null;
        } catch {
          /* no picture, no check */
        }
        if (!picture) return;
        messages.push({ role: "assistant", content: step.text.trim() || "The edits are proposed." });
        messages.push({
          role: "user",
          content:
            "This picture shows the result with your proposed changes applied. Compare it with the request. If something is clearly wrong, such as overlapping or cut-off text or an element in the wrong place, propose the corrections now, all in this one turn. Leave alone what already looks right and what the request did not mention. If it is fine, reply with one short sentence and call no tools.",
          images: [picture],
        });
        setActivity((a) => [...a, "Showed the model a picture of the result to check"]);
        continue;
      }
      messages.push({ role: "assistant", content: step.text, toolCalls: step.toolCalls, providerData: step.providerData });
      for (const call of step.toolCalls) {
        let result: string;
        try {
          if ("__invalid" in call.arguments) throw new Error("The arguments were not valid JSON.");
          if (call.name === CANNOT_DO_TOOL) {
            const reason = String(call.arguments.reason ?? "").trim() || "No reason was given.";
            setCannot((c) => [...c, reason]);
            result = "Noted, and the user has been told. Do not attempt a workaround for this part. Carry on with any other parts of the request, then reply with a short summary.";
          } else if (call.name === READ_RESULT_TOOL) {
            if (!agent.preview) throw new Error("A result preview is not available for this file.");
            result = proposed.length ? agent.preview(proposed.map((p) => p.call)).text : "Nothing is proposed yet, so the file is unchanged.";
            setActivity((a) => [...a, "Checked the result of its proposed changes"]);
          } else if (isReadTool(call.name)) {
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
    setActivity((a) => [...a, verified ? "Finished checking the result." : "Stopped after the step limit."]);
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setOutput("");
    setActivity([]);
    setStaged([]);
    setLive(null);
    setEnded(null);
    setCannot([]);
    abort.current = new AbortController();
    try {
      if (mode === "agent") {
        await runAgent(abort.current.signal);
        setEnded("done");
        return;
      }
      const extra = config.getInput(task);
      await runAI(task.id, { instruction, ...extra }, { fileId: collab.fileId, onDelta: setOutput, signal: abort.current.signal });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        if (mode === "agent") setEnded("stopped");
      } else {
        if (mode === "agent") {
          setEnded("failed");
          setActivity((a) => [...a, errorMessage(err)]);
        }
        toast(errorMessage(err), "error");
      }
    } finally {
      setRunning(false);
      setLive((l) => (l ? { ...l, edit: null } : l));
    }
  };

  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  const phase = live?.edit
    ? `Writing an edit (${live.edit.name || "tool"}), ${live.edit.text.length.toLocaleString()} characters`
    : output && !live?.thinking
      ? "Answering"
      : live?.thinking
        ? "Thinking"
        : "Waiting for the model";
  const verdict =
    mode !== "agent" || running || !ended
      ? null
      : `${ended === "stopped" ? "Stopped. " : ended === "failed" ? "The request failed. " : ""}${
          staged.length
            ? `${staged.length} ${staged.length === 1 ? "change is" : "changes are"} proposed and ${staged.length === 1 ? "waits" : "wait"} for your approval. Nothing in the file has changed yet.`
            : "No changes were proposed, so nothing in the file has changed."
        }`;

  const unavailable = status && !status.configured;
  /** The connection test found the model cannot see pictures, so none are sent. */
  const blind = status?.caps?.vision === false;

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
            {mode === "agent" && status?.caps && !status.caps.tools && (
              <p className="text-xs text-muted">
                This model did not pass the tool test in AI settings, so it may not be able to propose edits. Summaries and drafts still work.
              </p>
            )}
            {mode === "agent" && status?.simple && (
              <p className="text-xs text-muted">Simple mode is on: the assistant has only its basic tools.</p>
            )}
            {mode === "agent" && agent?.getImages && blind && (
              <p className="text-xs text-muted">Pictures are not sent: this model did not recognise the test picture in AI settings.</p>
            )}
            {mode === "agent" && agent?.getImages && !blind && (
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
                // The key keeps this from being the same element as the Ask button: otherwise the click that
                // stops a run can land on Ask as the buttons swap, and start the request again.
                <Button
                  key="stop"
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    abort.current?.abort();
                  }}
                >
                  <Square size={13} /> Stop
                </Button>
              ) : (
                <Button key="ask" type="submit" variant="primary" disabled={!instruction.trim()}>
                  {mode === "agent" ? "Ask" : "Generate"}
                </Button>
              )}
              {status?.model && <span className="truncate text-xs text-muted">{status.model}</span>}
            </div>
          </form>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {running && mode === "agent" && (
              <p className="mb-2 text-xs text-muted" role="status">
                Step {live?.step ?? 1} of up to {MAX_AGENT_ROUNDS} · {clock} · {phase}
              </p>
            )}
            {running && live?.edit && (
              <pre className="mb-2 max-h-32 overflow-hidden whitespace-pre-wrap break-words rounded-md border border-border bg-surface-2 p-2 font-sans text-xs text-muted">
                {readable(live.edit.text).slice(-700)}
              </pre>
            )}
            {live?.thinking && (
              <details className="mb-2 text-xs text-muted">
                <summary className="cursor-pointer select-none">The model&apos;s thinking ({live.thinking.length.toLocaleString()} characters)</summary>
                <pre className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap break-words font-sans">{live.thinking.slice(-6000)}</pre>
              </details>
            )}
            {verdict && <p className="mb-2 text-sm font-medium">{verdict}</p>}
            {cannot.length > 0 && (
              <div className="mb-3 rounded-md border border-border bg-surface-2 p-2.5 text-sm">
                <p className="mb-1 text-xs font-medium text-muted">The assistant cannot do this yet</p>
                {cannot.map((reason, i) => (
                  <p key={i} className="break-words">
                    {reason}
                  </p>
                ))}
              </div>
            )}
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
              <>
                {verdict && <p className="mb-1 text-xs text-muted">What the model said:</p>}
                <pre className="whitespace-pre-wrap break-words font-sans text-sm">{output}</pre>
              </>
            ) : staged.length > 0 ? null : (
              <p className="text-sm text-muted">{running ? (mode === "agent" ? "" : "Thinking...") : verdict ? "" : mode === "agent" ? "The assistant lists the changes it wants to make. Nothing changes until you apply them." : "The answer appears here. You decide whether it goes into the file."}</p>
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
                    setEnded(null);
                  } catch (err) {
                    toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
                  }
                }}
              >
                Apply {staged.length} {staged.length === 1 ? "change" : "changes"}
              </Button>
              {agent.preview && (
                <Button
                  onClick={() => {
                    try {
                      setPreview(agent.preview!(staged.map((s) => s.call)).view);
                    } catch (err) {
                      toast(`Could not build the preview: ${errorMessage(err)}`, "error");
                    }
                  }}
                >
                  Preview
                </Button>
              )}
              <Button
                onClick={() => {
                  setStaged([]);
                  setEnded(null);
                }}
              >
                Discard
              </Button>
            </div>
          )}
          <Dialog open={preview !== null} onClose={() => setPreview(null)} title="Preview of the proposed changes" width="max-w-3xl">
            <div className="max-h-[70vh] overflow-y-auto">{preview}</div>
          </Dialog>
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
