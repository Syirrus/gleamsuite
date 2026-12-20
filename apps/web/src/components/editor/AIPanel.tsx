"use client";
import * as React from "react";
import Link from "next/link";
import { ChevronDown, Mic, Paperclip, Sparkles, Square, X } from "lucide-react";
import { ASK_USER_TOOL, CANNOT_DO_TOOL, READ_RESULT_TOOL, isReadTool, tasksFor, fileHref, type AIAgentMessage, type AIPublicConfig, type AIReferenceInfo, type FileMeta, type AITaskDef, type AIToolCall } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Input, Select, Textarea, cn, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { HISTORY_TOOLS, readHistory, runAgentStep, runAI } from "@/lib/ai";
import type { Collab } from "@/lib/collab";
import type { AIConfig } from "./EditorChrome";
import { StreamedMarkdown } from "./StreamedMarkdown";

const IMAGES_KEY = "gleamsuite.ai.images";

const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n));

/** Markup taken off a line so it reads as plain words in the one-line preview. */
// Underscores inside a word, as in a tool name, are kept; those used for emphasis go.
const plainLine = (line: string) => line.replace(/[*`#>]+|(?<!\w)_+|_+(?!\w)/g, "").replace(/\s+/g, " ").trim();

/**
 * The line that sums up where the reasoning is: the latest heading the model wrote, such as "**Reading the file**",
 * or else the latest finished sentence. It changes only when a thought is complete, so it does not flicker.
 */
function headline(text: string): string {
  const headings = [...text.matchAll(/^\s*(?:#{1,6}\s+(.+)|\*\*(.+?)\*\*:?)\s*$/gm)];
  const heading = headings.at(-1);
  if (heading && heading.index >= text.length - 1500) return plainLine(heading[1] ?? heading[2] ?? "");
  const tail = text.slice(-800);
  const sentences = tail.match(/[^.!?\n]+[.!?]+(?=\s|$)/g);
  const last = sentences?.at(-1) ?? tail.trimEnd().split("\n").pop() ?? "";
  return plainLine(last);
}

/** The model's reasoning as it arrives: one sliding headline while closed, the full text streaming in on a click. */
function Thinking({ text, active }: { text: string; active: boolean }) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  const inner = React.useRef<HTMLDivElement>(null);
  // Follows the newest text while the reader is at the bottom; scrolling up to read stops it until they return.
  const stick = React.useRef(true);
  React.useEffect(() => {
    const el = box.current;
    const content = inner.current;
    if (!open || !el || !content) return;
    stick.current = true;
    el.scrollTop = el.scrollHeight;
    const watch = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    watch.observe(content);
    return () => watch.disconnect();
  }, [open]);
  const line = headline(text);
  return (
    <div className="gs-rise mb-2 rounded-lg border border-border bg-surface-2 text-xs text-muted">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left">
        <span className={cn("size-1.5 shrink-0 rounded-full bg-accent", active && "gs-pulse")} />
        <span className={cn("shrink-0 font-medium text-text", active && "gs-shimmer")}>{active ? "Thinking" : "Thought"}</span>
        <span className="relative min-w-0 flex-1 overflow-hidden">
          {open ? (
            <span className="block truncate italic">{text.length.toLocaleString()} characters</span>
          ) : (
            <span key={line} className="gs-tick block truncate italic">
              {line}
            </span>
          )}
        </span>
        <ChevronDown size={14} className={cn("shrink-0 transition-transform duration-200", open && "rotate-180")} />
      </button>
      <div
        className={cn("gs-collapse", open && "gs-open")}
        onTransitionEnd={() => {
          if (open && stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
        }}
      >
        <div>
          <div
            ref={box}
            // Only the reader scrolling up lets go of the newest text; reaching the bottom again picks it back up.
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 24) stick.current = true;
            }}
            onWheel={(e) => {
              if (e.deltaY < 0) stick.current = false;
            }}
            onTouchMove={() => {
              stick.current = false;
            }}
            className="gs-fade-top max-h-56 overflow-y-auto px-2.5 pb-2 pt-3"
          >
            <div ref={inner}>
              <StreamedMarkdown text={text} streaming={active} keep={6000} className="text-xs leading-relaxed text-muted" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
const AUTO_KEY = "gleamsuite.ai.autoApply";

/** One finished exchange with the assistant, kept so the next request can build on it. */
interface Turn {
  ask: string;
  said: string;
  proposed: string[];
  outcome: "applied" | "discarded" | "pending" | "none";
  question?: string;
}

/** Earlier turns as plain messages. The file itself is sent fresh each time, so this only carries what was asked and done. */
function history(turns: Turn[]): AIAgentMessage[] {
  return turns.slice(-6).flatMap((t): AIAgentMessage[] => [
    { role: "user", content: t.ask.slice(0, 3000) },
    {
      role: "assistant",
      content: [
        t.said.slice(0, 1500),
        t.question ? `I asked the user: ${t.question}` : "",
        t.proposed.length
          ? `Edits I proposed (${t.outcome === "applied" ? "the user applied them; they are in the file now" : t.outcome === "discarded" ? "the user discarded them; they are not in the file" : "not applied; they are not in the file"}):\n${t.proposed.map((p) => `- ${p}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n") || "(No reply.)",
    },
  ]);
}

/** Passages the user put in quotation marks, long enough to be meant as wording rather than a name. */
const quoted = (text: string) =>
  // Quotes are paired off in order first, so the words between two quoted phrases are never mistaken for a quote.
  [...text.matchAll(/"([^"]*)"|\u201c([^\u201d]*)\u201d/g)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter((q) => q.length >= 15);
const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
/** Makes the raw JSON of an edit in progress readable: escaped line breaks and quotes are shown as written. */
const readable = (json: string) => json.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\t/g, "  ");

const MAX_AGENT_ROUNDS = 8;

const MAX_REFS = 8;

/** Lets the user pick other Drive files to give the assistant as reference material. */
function ReferencePicker({ exclude, chosen, onPick, onClose }: { exclude: string; chosen: string[]; onPick: (file: FileMeta) => void; onClose: () => void }) {
  const [q, setQ] = React.useState("");
  const [files, setFiles] = React.useState<FileMeta[] | null>(null);
  React.useEffect(() => {
    let live = true;
    const timer = setTimeout(
      () => {
        api<{ files: FileMeta[] }>(q.trim() ? `/files?q=${encodeURIComponent(q.trim())}` : "/files?view=recent")
          .then((r) => live && setFiles(r.files.filter((f) => f.id !== exclude)))
          .catch(() => live && setFiles([]));
      },
      q ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, exclude]);
  return (
    <Dialog open onClose={onClose} title="Attach files as reference" footer={<Button onClick={onClose}>Done</Button>}>
      <Input autoFocus placeholder="Search your Drive by name or content" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search files" />
      <p className="mt-2 text-xs text-muted">{q.trim() ? "Search results" : "Recently opened"}. A folder stands for the files directly inside it.</p>
      <ul className="mt-2 max-h-72 overflow-y-auto">
        {files === null && <li className="p-2 text-sm text-muted">Loading…</li>}
        {files?.length === 0 && <li className="p-2 text-sm text-muted">No files found.</li>}
        {files?.map((f) => {
          const on = chosen.includes(f.id);
          return (
            <li key={f.id}>
              <button
                type="button"
                disabled={on}
                onClick={() => onPick(f)}
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 disabled:opacity-60"
              >
                <span className="min-w-0 truncate">{f.name}</span>
                <span className="shrink-0 text-xs text-muted">{on ? "Attached" : { doc: "Document", sheet: "Spreadsheet", slides: "Presentation", folder: "Folder", blob: "File" }[f.kind]}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}

/** What a run is doing, for whoever shows the panel's state while the panel itself is out of sight. */
export interface PanelStatus {
  running: boolean;
  /** "Thinking", "Writing an edit" and so on, while running. */
  phase: string;
  /** Minutes and seconds the run has taken. */
  clock: string;
  /** Proposed changes waiting for approval. */
  staged: number;
  /** The assistant asked something and waits for the answer. */
  question: boolean;
  ended: "done" | "stopped" | "failed" | null;
}

/** Side panel that runs module-specific AI tasks and hands the result back to the editor. */
export function AIPanel({
  collab, config, onClose, seed, onStatus, controls, next,
}: {
  /** Told about every change of the run's state. */
  onStatus?: (status: PanelStatus) => void;
  /** Filled with a way to stop the run from outside the panel. */
  controls?: React.RefObject<{ stop: () => void } | null>;
  collab: Pick<Collab, "fileId" | "readOnly">;
  config: AIConfig;
  onClose: () => void;
  /** A request filled in by another part of the editor. With `auto` it is sent at once and its changes are applied. */
  seed?: { text: string; auto?: boolean; review?: boolean } | null;
  /** A file the Drive assistant handed more work to, after this one: offered once this run is done. */
  next?: { name: string; go: () => void } | null;
}) {
  const toast = useToast();
  const tasks = React.useMemo(() => tasksFor(config.module), [config.module]);
  const agent = collab.readOnly ? undefined : config.agent;
  const [task, setTask] = React.useState<AITaskDef>(tasks[0]!);
  /** "agent" = the assistant that proposes edits; otherwise one of the single-answer tasks. */
  const [mode, setMode] = React.useState<"agent" | "task">(agent ? "agent" : "task");
  const [activity, setActivity] = React.useState<string[]>([]);
  const [staged, setStaged] = React.useState<{ call: AIToolCall; summary: string }[]>([]);
  const [instruction, setInstruction] = React.useState("");
  const form = React.useRef<HTMLFormElement>(null);
  /**
   * The next request was handed over rather than typed: "apply" carries it out in one go without asking;
   * "review" (from the Drive assistant) still waits for approval.
   */
  const handoff = React.useRef<"apply" | "review" | null>(null);
  const busy = React.useRef(false);
  React.useEffect(() => {
    if (!seed) return;
    if (agent) setMode("agent");
    setInstruction(seed.text);
    if (!seed.auto || !agent || busy.current) return;
    // A request handed over from Drive starts at once but still waits for approval.
    handoff.current = seed.review ? "review" : "apply";
    const timer = setTimeout(() => form.current?.requestSubmit(), 50);
    return () => clearTimeout(timer);
  }, [seed, agent]);
  const [output, setOutput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  const [sendImages, setSendImages] = React.useState(true);
  /** What the model is doing right now, so a long step never looks frozen. */
  const [live, setLive] = React.useState<{ step: number; thinking: string; edit: { name: string; text: string } | null } | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  /** Parts of the request the model said it cannot do. */
  const [cannot, setCannot] = React.useState<string[]>([]);
  const [preview, setPreview] = React.useState<React.ReactNode | null>(null);
  /** The conversation so far, so "make it shorter" or "undo that idea" can refer back. */
  const [turns, setTurns] = React.useState<Turn[]>([]);
  /** A question the assistant asked instead of guessing; the next message answers it. */
  const [question, setQuestion] = React.useState<{ text: string; options: string[] } | null>(null);
  const [autoApply, setAutoApply] = React.useState(false);
  /** Other Drive files attached as reference material: the ids the user picked, and what each stands for. */
  const [refIds, setRefIds] = React.useState<string[]>([]);
  const [refInfo, setRefInfo] = React.useState<AIReferenceInfo[]>([]);
  const [picking, setPicking] = React.useState(false);
  React.useEffect(() => {
    if (!refIds.length) return setRefInfo([]);
    let live = true;
    api<{ files: AIReferenceInfo[] }>("/ai/references", { body: { ids: refIds } })
      .then((r) => live && setRefInfo(r.files))
      .catch((err) => live && toast(errorMessage(err), "error"));
    return () => {
      live = false;
    };
  }, [refIds, toast]);
  const [recording, setRecording] = React.useState<"off" | "on" | "busy">("off");
  const recorder = React.useRef<MediaRecorder | null>(null);
  const settle = (outcome: Turn["outcome"]) => setTurns((t) => (t.length ? [...t.slice(0, -1), { ...t[t.length - 1]!, outcome }] : t));

  const toggleRecording = async () => {
    if (recording === "on") return recorder.current?.stop();
    if (recording === "busy") return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => void (e.data.size && parts.push(e.data));
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording("busy");
        try {
          const type = (rec.mimeType || "audio/webm").split(";")[0]!;
          const res = await fetch("/api/ai/transcribe", { method: "POST", credentials: "same-origin", headers: { "content-type": type }, body: new Blob(parts, { type }) });
          const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
          if (!res.ok) throw new Error(data.error ?? `Voice input failed (${res.status})`);
          // The words land in the box first, so they can be checked and corrected before anything runs.
          if (data.text) setInstruction((now) => (now.trim() ? `${now.trim()} ${data.text}` : data.text!));
          else toast("Nothing was heard in the recording", "error");
        } catch (err) {
          toast(errorMessage(err), "error");
        } finally {
          setRecording("off");
        }
      };
      recorder.current = rec;
      rec.start();
      setRecording("on");
    } catch {
      toast("The microphone could not be used. Check the browser's permission for this site.", "error");
    }
  };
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
    if (localStorage.getItem(AUTO_KEY) === "on") setAutoApply(true);
  }, []);
  const [status, setStatus] = React.useState<AIPublicConfig | null>(null);
  /** Tokens the conversation filled as of the last model turn. */
  const [used, setUsed] = React.useState(0);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    api<AIPublicConfig>("/ai/config").then(setStatus).catch(() => setStatus(null));
    return () => abort.current?.abort();
  }, []);

  const runAgent = async (signal: AbortSignal, record: { said: string; proposed: { call: AIToolCall; summary: string }[]; question?: string }) => {
    if (!agent) return;
    const input = agent.getInput();
    let images: string[] = [];
    if (agent.getImages && sendImages && !blind) images = await agent.getImages().catch(() => []);
    const earlier = history(turns);
    const messages: AIAgentMessage[] = [...earlier, { role: "user", content: instruction, ...(images.length ? { images } : {}) }];
    if (images.length) setActivity((a) => [...a, images.length === 1 ? "Sent a picture" : `Sent ${images.length} pictures`]);
    const sent = refInfo.filter((r) => r.readable && r.words > 0);
    if (sent.length) setActivity((a) => [...a, `Sent as reference: ${sent.map((r) => r.name).join(", ")}`]);
    const proposed = record.proposed;
    let said = "";
    let verified = false;
    let limit = MAX_AGENT_ROUNDS;
    for (let round = 0; round < limit; round++) {
      const before = said ? `${said}\n\n` : "";
      setLive((l) => ({ step: round + 1, thinking: l?.thinking ?? "", edit: null }));
      const ask = () =>
        runAgentStep(
          { module: config.module, fileId: collab.fileId, ...input, ...(refIds.length ? { references: refIds } : {}), messages },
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
        messages[earlier.length] = { role: "user", content: instruction };
        images = [];
        setOutput("");
        setActivity((a) => [...a, `The model did not accept the picture (${errorMessage(err)}). Continuing without it.`]);
        step = await ask();
      }
      if (step.usage) setUsed(step.usage.inputTokens + step.usage.outputTokens);
      if (step.text.trim()) said = before + step.text.trim();
      record.said = said;
      setOutput(said);
      if (!step.toolCalls.length) {
        if (verified || !proposed.length) return;
        // A file that can work out its own result, such as a spreadsheet's formulas, is checked from that.
        if (agent.check) {
          verified = true;
          limit = round + 3;
          let report: string | null = null;
          try {
            report = await agent.check(proposed.map((p) => p.call));
          } catch {
            /* no report, no check */
          }
          if (!report) return;
          messages.push({ role: "assistant", content: step.text.trim() || "The edits are proposed." });
          messages.push({
            role: "user",
            content: `${report}\n\nCompare this with the request. If a formula shows an error or a value that cannot be right, propose the corrections now, all in this one turn. Leave alone what is already right. If it is fine, reply with one short sentence and call no tools.`,
          });
          setActivity((a) => [...a, "Checked what its formulas would show"]);
          continue;
        }
        // One look at the outcome for models that can see: a picture of the file with the edits applied.
        if (!images.length || !agent.preview) return;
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
          if (call.name === ASK_USER_TOOL) {
            const text = String(call.arguments.question ?? "").trim();
            if (!text) throw new Error("question is empty.");
            const options = Array.isArray(call.arguments.options) ? call.arguments.options.map(String).filter(Boolean).slice(0, 4) : [];
            record.question = text;
            setQuestion({ text, options });
            // The run ends here; the user's next message is the answer.
            return;
          }
          if (call.name === CANNOT_DO_TOOL) {
            const reason = String(call.arguments.reason ?? "").trim() || "No reason was given.";
            setCannot((c) => [...c, reason]);
            result = "Noted, and the user has been told. Do not attempt a workaround for this part. Carry on with any other parts of the request, then reply with a short summary.";
          } else if (call.name === READ_RESULT_TOOL) {
            if (!agent.preview) throw new Error("A result preview is not available for this file.");
            result = proposed.length ? agent.preview(proposed.map((p) => p.call)).text : "Nothing is proposed yet, so the file is unchanged.";
            setActivity((a) => [...a, "Checked the result of its proposed changes"]);
          } else if (isReadTool(call.name)) {
            // In an editor the comments and versions are the open file's; the Drive assistant names a file itself.
            result = HISTORY_TOOLS.includes(call.name) && config.module !== "drive" ? await readHistory(collab.fileId, call) : await agent.read(call);
            const what = call.arguments.range ?? (call.arguments.slide !== undefined ? `slide ${String(call.arguments.slide)}` : "the file");
            const did =
              call.name === "open_item" ? result.replace(" on the user's screen", "")
              : call.name === "read_items" ? `Read ${[call.arguments.items].flat().length === 1 ? "1 file" : `${[call.arguments.items].flat().length} files`}`
              : call.name === "find_items" ? `Searched names and contents for "${String(call.arguments.text ?? "")}"`
              : call.name === "test_formula" ? `Tested a formula in ${String(call.arguments.cell)}`
              : call.name === "trace_cell" ? `Traced ${String(call.arguments.cell)}`
              : call.name === "read_workbook" ? "Looked over every tab"
              : call.name === "read_details" ? `Looked at the details of ${[call.arguments.items].flat().length === 1 ? "1 item" : `${[call.arguments.items].flat().length} items`}`
              : call.name === "look_at_images" ? `Looked at ${[call.arguments.items].flat().length === 1 ? "1 picture" : `${[call.arguments.items].flat().length} pictures`}`
              : call.name === "read_comments" ? "Read the comments"
              : call.name === "list_versions" ? "Looked at the version history"
              : call.name === "read_version" ? `Read saved version ${String(call.arguments.version)}`
              : `Read ${String(what)}`;
            setActivity((a) => [...a, did]);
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
    const handed = handoff.current;
    handoff.current = null;
    busy.current = true;
    let appliedNow = false;
    setRunning(true);
    setOutput("");
    setActivity([]);
    setStaged([]);
    setLive(null);
    setEnded(null);
    setCannot([]);
    setQuestion(null);
    abort.current = new AbortController();
    const record: { said: string; proposed: { call: AIToolCall; summary: string }[]; question?: string } = { said: "", proposed: [] };
    const asked = instruction;
    let outcome: Turn["outcome"] = "none";
    try {
      if (mode === "agent") {
        await runAgent(abort.current.signal, record);
        setEnded("done");
        // Wording the user put in quotation marks must arrive unchanged.
        const written = flat(JSON.stringify(record.proposed.map((p) => p.call.arguments)).replace(/\\"/g, '"'));
        // A handed-over request quotes the text it is about, not text to write, so there is nothing to check.
        const changed = record.proposed.length && !handed ? quoted(asked).filter((q) => !written.includes(flat(q))) : [];
        if (changed.length) {
          setActivity((a) => [...a, `Check the wording: the text you put in quotation marks ("${changed[0]!.slice(0, 60)}${changed[0]!.length > 60 ? "…" : ""}") is not in the proposed changes word for word.`]);
        }
        outcome = record.proposed.length ? "pending" : "none";
        const review = !!agent?.alwaysReview || !!agent?.mustReview?.(record.proposed.map((p) => p.call));
        if ((autoApply || handed === "apply") && !review && record.proposed.length && !changed.length && agent) {
          try {
            await agent.apply(record.proposed.map((p) => p.call));
            appliedNow = true;
            window.dispatchEvent(new Event("gs:ai-applied"));
            outcome = "applied";
            setStaged([]);
            setEnded(null);
            setActivity((a) => [...a, `Applied ${record.proposed.length} ${record.proposed.length === 1 ? "change" : "changes"}: ${record.proposed.map((p) => p.summary).join("; ")}. Undo reverts them together.`]);
          } catch (err) {
            toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
          }
        }
        setInstruction("");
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
      busy.current = false;
      if (handed === "apply") window.dispatchEvent(new CustomEvent("gs:ai-done", { detail: { applied: appliedNow } }));
      setRunning(false);
      setLive((l) => (l ? { ...l, edit: null } : l));
      if (mode === "agent" && (record.said || record.proposed.length || record.question)) {
        if (outcome === "none" && record.proposed.length) outcome = "pending";
        setTurns((t) => [...t, { ask: asked, said: record.said, proposed: record.proposed.map((p) => p.summary), outcome, question: record.question }]);
      }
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
            ? `${staged.length} ${staged.length === 1 ? "change is" : "changes are"} proposed and ${staged.length === 1 ? "waits" : "wait"} for your approval. ${config.module === "drive" ? "Nothing has been changed yet." : "Nothing in the file has changed yet."}`
            : config.module === "drive"
              ? "No changes were proposed, so nothing has been changed."
              : "No changes were proposed, so nothing in the file has changed."
        }`;

  const shortPhase = live?.edit ? "Writing changes" : phase;
  const stagedCount = staged.length;
  const asking = !!question;
  React.useEffect(() => {
    onStatus?.({ running, phase: shortPhase, clock, staged: stagedCount, question: asking, ended: mode === "agent" ? ended : null });
  }, [onStatus, running, shortPhase, clock, stagedCount, asking, ended, mode]);
  React.useEffect(() => {
    if (!controls) return;
    controls.current = { stop: () => abort.current?.abort() };
    return () => {
      controls.current = null;
    };
  }, [controls]);

  const unavailable = status && !status.configured;
  const full = status?.contextTokens ? Math.min(100, Math.round((used / status.contextTokens) * 100)) : 0;
  /** The connection test found the model cannot see pictures, so none are sent. */
  const blind = status?.caps?.vision === false;

  return (
    <aside className="no-print flex w-[22rem] shrink-0 flex-col border-l max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full border-border bg-surface text-text" aria-label="AI assistant">
      <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles size={15} className="gs-spark text-accent" /> AI assistant
        </h2>
        <IconButton label="Close AI assistant" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </header>

      {!unavailable && (status?.contextTokens || used > 0) && (
        <div
          className="border-b border-border px-4 py-1.5 text-xs text-muted"
          title="How much of what the model can hold this conversation uses: the file outline, attached files, your requests and its answers. Start a new conversation to empty it."
        >
          <div className="flex justify-between gap-2">
            <span>Context{mode === "agent" && turns.length > 0 ? ` · ${turns.length} ${turns.length === 1 ? "request" : "requests"}` : ""}</span>
            <span className="tabular-nums">
              {used > 0 ? compact(used) : "0"}
              {status?.contextTokens ? ` of ${compact(status.contextTokens)} tokens` : " tokens used"}
            </span>
          </div>
          {status?.contextTokens ? (
            <>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={cn("h-full rounded-full transition-[width] duration-500 ease-out", full >= 80 ? "bg-danger" : "bg-accent")}
                  style={{ width: `${Math.max(used > 0 ? 2 : 0, full)}%` }}
                />
              </div>
              {full >= 80 && <p className="mt-1 text-danger">Nearly full. Start a new conversation to make room.</p>}
            </>
          ) : null}
        </div>
      )}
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
          <form ref={form} onSubmit={run} className="space-y-2 border-b border-border p-3">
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
              {agent && <option value="agent">{config.module === "drive" ? "Assistant (works with your files)" : "Assistant (can edit this file)"}</option>}
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Textarea
              rows={3}
              placeholder={mode === "agent" ? config.module === "drive"
                    ? "Say what you need, for example: open the budget sheet, or put the spreadsheets in a folder called Finance"
                    : config.module === "slides"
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
              {status?.voice && !running && (
                <Button
                  type="button"
                  aria-pressed={recording === "on"}
                  title={recording === "on" ? "Stop recording" : "Speak your request. The words appear in the box so you can check them first."}
                  disabled={recording === "busy"}
                  onClick={toggleRecording}
                >
                  <Mic size={14} /> {recording === "on" ? "Stop" : recording === "busy" ? "Writing…" : "Speak"}
                </Button>
              )}
              {status?.model && <span className="truncate text-xs text-muted">{status.model}</span>}
            </div>
            {mode === "agent" && status?.refsAllowed !== false && (
              <div className="space-y-1 text-xs text-muted">
                {refInfo.length > 0 && (
                  <>
                    <ul className="space-y-0.5">
                      {refInfo.map((r) => (
                        <li key={r.id} className="flex items-center gap-1.5">
                          <a
                            href={r.kind === "blob" ? `/api/files/${r.id}/download?inline=1` : fileHref({ id: r.id, kind: r.kind } as FileMeta)}
                            target="_blank"
                            rel="noreferrer"
                            className="min-w-0 truncate text-text underline-offset-2 hover:underline"
                          >
                            {r.name}
                          </a>
                          <span className="shrink-0">
                            {!r.readable ? "cannot be read as text, not sent" : r.words === 0 ? "empty" : `${r.words.toLocaleString()} words${r.truncated ? ", first part only" : ""}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p>
                      The text of these files is sent to {status?.model ?? "the model"}
                      {status?.baseUrl ? ` at ${status.baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}` : status?.provider ? ` (${status.provider})` : ""} with each request.{" "}
                      <button type="button" className="underline hover:text-text" onClick={() => setRefIds([])}>
                        Remove all
                      </button>
                    </p>
                  </>
                )}
                {!running && (
                  <button type="button" className="inline-flex items-center gap-1 underline hover:text-text" onClick={() => setPicking(true)}>
                    <Paperclip size={12} /> Attach other files as reference
                  </button>
                )}
              </div>
            )}
            {mode === "agent" && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <label className={agent?.alwaysReview ? "hidden" : "flex items-center gap-2"}>
                  <input
                    type="checkbox"
                    checked={autoApply}
                    onChange={(e) => {
                      setAutoApply(e.target.checked);
                      localStorage.setItem(AUTO_KEY, e.target.checked ? "on" : "off");
                    }}
                  />
                  Apply changes without asking me
                </label>
                {turns.length > 0 && !running && (
                  <button
                    type="button"
                    className="underline hover:text-text"
                    onClick={() => {
                      setTurns([]);
                      setUsed(0);
                      setQuestion(null);
                      setOutput("");
                      setActivity([]);
                      setStaged([]);
                      setEnded(null);
                      setCannot([]);
                    }}
                  >
                    New conversation
                  </button>
                )}
              </div>
            )}
          </form>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {running && mode === "agent" && (
              <p className="mb-2 flex items-center gap-2 text-xs text-muted" role="status">
                <span className="gs-pulse size-1.5 shrink-0 rounded-full bg-accent" />
                <span className="min-w-0 break-words">
                  Step {live?.step ?? 1} of up to {MAX_AGENT_ROUNDS} · <span className="tabular-nums">{clock}</span> · {phase}
                </span>
              </p>
            )}
            {running && live?.edit && (
              <pre className="gs-rise mb-2 max-h-32 overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-2 p-2 font-sans text-xs text-muted">
                {readable(live.edit.text).slice(-700)}
              </pre>
            )}
            {live?.thinking && <Thinking text={live.thinking} active={running && phase === "Thinking"} />}
            {mode === "agent" && turns.length > (running ? 0 : 1) && (
              <details className="mb-2 text-xs text-muted">
                <summary className="cursor-pointer select-none">
                  Earlier in this conversation ({turns.length - (running ? 0 : 1)})
                </summary>
                <ol className="mt-1 list-decimal space-y-1 pl-5">
                  {turns.slice(0, running ? undefined : -1).map((t, i) => (
                    <li key={i} className="break-words">
                      {t.ask.length > 140 ? `${t.ask.slice(0, 140)}…` : t.ask}
                      {t.proposed.length > 0 && ` (${t.proposed.length} ${t.proposed.length === 1 ? "change" : "changes"}, ${t.outcome === "pending" ? "not applied" : t.outcome})`}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            {question && !running && (
              <div className="gs-rise mb-3 rounded-lg border border-accent bg-accent/5 p-2.5 text-sm">
                <p className="mb-1 text-xs font-medium text-muted">The assistant needs to know</p>
                <p className="break-words">{question.text}</p>
                {question.options.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {question.options.map((o) => (
                      <Button
                        key={o}
                        onClick={() => {
                          // Picking an answer sends it: the box is filled, then the form is submitted once it holds the text.
                          setInstruction(o);
                          setTimeout(() => form.current?.requestSubmit(), 0);
                        }}
                      >
                        {o}
                      </Button>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-xs text-muted">{question.options.length ? "Pick one to send it, or type your own answer above and press Ask." : "Type your answer above, then press Ask."}</p>
              </div>
            )}
            {verdict && !question && <p className="mb-2 text-sm font-medium">{verdict}</p>}
            {cannot.length > 0 && (
              <div className="gs-rise mb-3 rounded-lg border border-border bg-surface-2 p-2.5 text-sm">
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
              <div className="gs-rise mb-3 overflow-hidden rounded-lg border border-border">
                <p className="border-b border-border bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-muted">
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
                <StreamedMarkdown text={output} streaming={running} />
              </>
            ) : staged.length > 0 ? null : (
              <p className="text-sm text-muted">{running ? (mode === "agent" ? "" : "Thinking...") : verdict ? "" : mode === "agent" ? "The assistant lists the changes it wants to make. Nothing changes until you apply them." : "The answer appears here. You decide whether it goes into the file."}</p>
            )}
          </div>
          {mode === "agent" && staged.length > 0 && !running && agent && (
            <div className="gs-rise flex flex-wrap gap-2 border-t border-border p-3">
              <Button
                variant="primary"
                onClick={async () => {
                  try {
                    await agent.apply(staged.map((s) => s.call));
                    window.dispatchEvent(new Event("gs:ai-applied"));
                    toast(`Applied ${staged.length} ${staged.length === 1 ? "change" : "changes"}. Undo reverts them together.`);
                    setStaged([]);
                    setEnded(null);
                    settle("applied");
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
                  settle("discarded");
                }}
              >
                Discard
              </Button>
            </div>
          )}
          {next && !running && staged.length === 0 && output && (
            <div className="gs-rise border-t border-border p-3">
              <Button variant="primary" onClick={next.go}>
                Continue in {next.name}
              </Button>
            </div>
          )}
          {picking && (
            <ReferencePicker
              exclude={collab.fileId}
              chosen={refIds}
              onClose={() => setPicking(false)}
              onPick={(f) => {
                if (refIds.length >= MAX_REFS) return toast(`Up to ${MAX_REFS} files or folders can be attached`, "error");
                setRefIds((ids) => (ids.includes(f.id) ? ids : [...ids, f.id]));
              }}
            />
          )}
          <Dialog open={preview !== null} onClose={() => setPreview(null)} title="Preview of the proposed changes" width="max-w-3xl">
            <div className="max-h-[70vh] overflow-y-auto">{preview}</div>
          </Dialog>
          {mode === "task" && output && !running && (
            <div className="gs-rise flex flex-wrap gap-2 border-t border-border p-3">
              {config.onApply && !collab.readOnly && (
                <Button variant="primary" onClick={() => config.onApply!(task, output)}>
                  {config.applyLabel?.(task) ?? "Insert"}
                </Button>
              )}
              <Button
                onClick={async () => {
                  const done = await copyText(output);
                  toast(done ? "Copied" : "Could not copy", done ? undefined : "error");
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
