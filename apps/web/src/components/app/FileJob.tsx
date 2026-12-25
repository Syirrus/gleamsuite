"use client";
import * as React from "react";
import { ChevronRight, FileText, Presentation, Table2 } from "lucide-react";
import type { FileRun, RunState, RunWord } from "@gleamsuite/core/agent";
import { useToast } from "@gleamsuite/ui";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { useJobs } from "@/components/jobs/JobsHost";
import { UndoTask } from "@/components/jobs/UndoTask";
import { ApiError, errorMessage } from "@/lib/api";
import { useTasks } from "@/lib/jobs";
import { answerTo, decideRun, followRun, stopRun, tellRun } from "@/lib/serverRun";
import { working } from "./chat";
import { useApp } from "./context";
import { Changes, HeldSearch, Notices, doing } from "./Exchange";

const KINDS = { sheet: Table2, slides: Presentation };

/** Follows the work in a file, through the answers to its questions. */
function useFileRun(given: FileRun) {
  const [id, setId] = React.useState(given.run);
  const [run, setRun] = React.useState<RunState | null>(null);
  const [gone, setGone] = React.useState(false);
  React.useEffect(() => {
    const watch = new AbortController();
    followRun(id, watch.signal, () => true, (s) => {
      if (watch.signal.aborted) return;
      setRun(s);
      if (s.next) setId(s.next);
    }).catch(() => watch.signal.aborted || setGone(true));
    return () => watch.abort();
  }, [id]);
  return { id, run, gone };
}

function words(run: RunState | null): string {
  if (!run) return "Working on it";
  if (run.held || run.where || run.question) return "Has a question for you";
  if (working(run)) return run.staged.length && run.ended ? "Making the changes" : doing(run);
  if (run.staged.length) return "Ready for your OK";
  if (run.settled) return run.settled.kind === "applied" ? "Done" : "Discarded";
  return run.ended === "failed" ? "Could not finish" : run.ended === "stopped" ? "Stopped" : "Done";
}

/**
 * A file whose own assistant took over from the chat. The server works on it, with the app open or not; what it came to
 * is decided on here, without going to the file.
 */
export function FileJob({ given }: { given: FileRun }) {
  const app = useApp();
  const jobs = useJobs();
  const toast = useToast();
  const { rows } = useTasks();
  const { id, run, gone } = useFileRun(given);
  const [deciding, setDeciding] = React.useState<"apply" | "discard" | null>(null);
  const [answer, setAnswer] = React.useState("");
  const [sent, setSent] = React.useState<string | null>(null);
  const status = run?.status;
  const check = jobs?.check;
  // Decided, or it could not be done and waits again.
  React.useEffect(() => {
    if (status !== "running") setDeciding(null);
    check?.();
  }, [status, check]);
  const { file } = given;
  const Kind = file.kind in KINDS ? KINDS[file.kind as keyof typeof KINDS] : FileText;
  const busy = !!run && working(run);
  const waits = !!run && !run.settled && (!!run.staged.length || !!run.question);
  const undone = !!run && rows.find((r) => r.id === run.job)?.outcome?.undo === "done";

  const attempt = async (what: Promise<unknown>) => {
    try {
      await what;
      return true;
    } catch (err) {
      // Done in the meantime, here or on another device: the server says what became of it.
      if (!(err instanceof ApiError && err.status === 409)) toast(errorMessage(err), "error");
      return false;
    }
  };
  const decide = async (apply: boolean) => {
    setDeciding(apply ? "apply" : "discard");
    if (!(await attempt(decideRun(id, apply)))) setDeciding(null);
  };
  const reply = async (text: string) => {
    if (sent === id || !text.trim()) return;
    setSent(id);
    if (!(await attempt(answerTo(id, text.trim())))) setSent(null);
    else setAnswer("");
  };
  const tell = (word: RunWord) => void attempt(tellRun(id, word));
  const said = run && !busy ? run.output || run.turn?.said || "" : "";

  return (
    <section aria-label={`Work in ${file.name}`} className="app-card" data-in>
      <button
        type="button"
        className="app-row"
        onClick={() => {
          if (waits || busy) jobs?.openWith(file.id, id);
          app.openFile(file);
        }}
      >
        <i className="app-kind">
          <Kind size={20} strokeWidth={1.75} />
        </i>
        <span>
          <b>{file.name}</b>
          <small role="status" className="flex items-center gap-2">
            {(busy || (!run && !gone)) && <span className="app-dot" data-busy />}
            <span className="truncate">{undone ? "Undone" : gone && !run ? "No longer worked on" : words(run)}</span>
          </small>
        </span>
        <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
      </button>
      {said.trim() && (
        <div className="app-card-body">
          <StreamedMarkdown text={said} streaming={false} className="app-said text-text" />
        </div>
      )}
      {run && !!run.staged.length && (!busy || run.ended) && (
        <>
          <Changes items={run.staged.map((s) => s.summary)} />
          <div className="app-two">
            <button type="button" className="app-btn" disabled={!!deciding || busy} onClick={() => void decide(false)}>
              Discard
            </button>
            <button type="button" className="app-btn" data-go disabled={!!deciding || busy} onClick={() => void decide(true)}>
              {deciding === "apply" || busy ? "Working on it" : `Make ${run.staged.length === 1 ? "this change" : `${run.staged.length} changes`}`}
            </button>
          </div>
        </>
      )}
      {run?.settled?.kind === "applied" && (
        <>
          <Changes items={run.settled.items} off={undone} />
          {!undone && (
            <div className="app-undo">
              <UndoTask id={run.job} />
            </div>
          )}
        </>
      )}
      {run?.question && !busy && (
        <>
          <p className="app-card-body">{run.question.text}</p>
          {run.question.options.length > 0 && (
            <div className="app-more px-4 pb-4">
              {run.question.options.map((o) => (
                <button key={o} type="button" className="app-chip" disabled={sent === id} onClick={() => void reply(o)}>
                  {o}
                </button>
              ))}
            </div>
          )}
          <form
            className="px-4 pb-4"
            onSubmit={(e) => {
              e.preventDefault();
              void reply(answer);
            }}
          >
            <input className="app-field" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer" aria-label={`Your answer for ${file.name}`} enterKeyHint="send" />
          </form>
        </>
      )}
      {run?.held && <HeldSearch key={run.held.query} held={run.held} onPick={(choice) => tell({ say: "search", choice })} />}
      {run?.where && (
        <div className="app-more px-4 pb-4">
          <button type="button" className="app-chip" onClick={() => tell({ say: "where" })}>
            Go on without knowing where I am
          </button>
        </div>
      )}
      {run && !busy && run.notices.length > 0 && (
        <div className="grid gap-3 px-4 pb-4">
          <Notices run={run} />
        </div>
      )}
      {busy && !run.ended && (
        <button type="button" className="app-row text-muted" onClick={() => void attempt(stopRun(id))}>
          <span>Stop</span>
        </button>
      )}
    </section>
  );
}
