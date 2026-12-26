"use client";
import * as React from "react";
import { ChevronRight, FileText, Presentation, Table2 } from "lucide-react";
import type { FileRun, RunEffect, RunState, RunWord } from "@gleamsuite/core/agent";
import { useToast } from "@gleamsuite/ui";
import { ShieldNote, useCovered } from "@/components/editor/Shielded";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { useJobs } from "@/components/jobs/JobsHost";
import { UndoTask } from "@/components/jobs/UndoTask";
import { ApiError, errorMessage } from "@/lib/api";
import { useTasks } from "@/lib/jobs";
import { answerTo, decideRun, followRun, stopRun, tellRun } from "@/lib/serverRun";
import { working } from "./chat";
import { useApp } from "./context";
import { AskToOpen, Changes, HeldSearch, Notices, doing } from "./Exchange";

const KINDS = { sheet: Table2, slides: Presentation };

/** Follows the work in a file, through the answers to its questions and the messages that waited their turn. */
export function useFileRun(first: string | null, onEffect?: (effect: RunEffect) => void) {
  const [at, setAt] = React.useState<{ first: string | null; id: string | null; run: RunState | null; gone: boolean }>({ first, id: first, run: null, gone: false });
  if (at.first !== first) setAt({ first, id: first, run: null, gone: false });
  const { id } = at;
  const effect = React.useRef(onEffect);
  React.useLayoutEffect(() => {
    effect.current = onEffect;
  });
  React.useEffect(() => {
    if (!id) return;
    const watch = new AbortController();
    let seen = false;
    followRun(id, watch.signal, () => true, (s, effects) => {
      if (watch.signal.aborted) return;
      setAt((was) => ({ ...was, id: s.next ?? id, run: s }));
      // What was already over when it was first looked at has had its effect.
      if (seen || s.status === "running") for (const e of effects) effect.current?.(e);
      seen = true;
    }).catch(() => watch.signal.aborted || setAt((was) => ({ ...was, gone: true })));
    return () => watch.abort();
  }, [id]);
  return at;
}

export function runWords(run: RunState | null): string {
  if (!run) return "Working on it";
  if (run.held || run.opening || run.where || run.question) return "Has a question for you";
  if (working(run)) return run.staged.length && run.ended ? "Making the changes" : doing(run);
  if (run.staged.length) return "Ready for your OK";
  if (run.settled) return run.settled.kind === "applied" ? "Done" : "Discarded";
  return run.ended === "failed" ? "Could not finish" : run.ended === "stopped" ? "Stopped" : "Done";
}

/** Does something to a run, and says so when that did not work. */
export function useAttempt() {
  const toast = useToast();
  return React.useCallback(
    async (what: Promise<unknown>) => {
      try {
        await what;
        return true;
      } catch (err) {
        // Done in the meantime, here or on another device: the server says what became of it.
        if (!(err instanceof ApiError && err.status === 409)) toast(errorMessage(err), "error");
        return false;
      }
    },
    [toast],
  );
}

/**
 * What the work in a file came to so far, and what there is to decide. `here` is for the screen of the file itself: its
 * box takes the answer to a question, and the file shows what was changed.
 */
export function FileRunBody({ id, run, name, here }: { id: string; run: RunState; name: string; here?: boolean }) {
  const attempt = useAttempt();
  const check = useJobs()?.check;
  const { rows } = useTasks();
  const [deciding, setDeciding] = React.useState<"apply" | "discard" | null>(null);
  const [answer, setAnswer] = React.useState("");
  const [sent, setSent] = React.useState<string | null>(null);
  const { status } = run;
  // Decided, or it could not be done and waits again.
  React.useEffect(() => {
    if (status !== "running") setDeciding(null);
    check?.();
  }, [status, check]);
  const busy = working(run);
  const undone = rows.find((r) => r.id === run.job)?.outcome?.undo === "done";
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
  const said = busy ? "" : run.output || run.turn?.said || "";
  const hid = run.turn?.hid ?? run.hid;
  const covered = useCovered([said], hid);
  const [peeks, setPeeks] = React.useState(false);

  return (
    <>
      {said.trim() && (
        <div className="app-card-body">
          <ShieldNote hid={hid} peeks={peeks} onPeek={covered ? () => setPeeks(!peeks) : undefined} />
          <StreamedMarkdown text={said} instead={peeks ? covered?.[0] : null} streaming={false} className="app-said text-text" />
        </div>
      )}
      {!!run.staged.length && (!busy || run.ended) && (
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
      {run.settled?.kind === "applied" && !here && (
        <>
          <Changes items={run.settled.items} off={undone} />
          {!undone && (
            <div className="app-undo">
              <UndoTask id={run.job} />
            </div>
          )}
        </>
      )}
      {run.question && !busy && (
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
          {!here && (
            <form
              className="px-4 pb-4"
              onSubmit={(e) => {
                e.preventDefault();
                void reply(answer);
              }}
            >
              <input className="app-field" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer" aria-label={`Your answer for ${name}`} enterKeyHint="send" />
            </form>
          )}
        </>
      )}
      {run.held && <HeldSearch key={run.held.query} held={run.held} onPick={(choice) => tell({ say: "search", choice })} />}
      {run.opening && <AskToOpen key={run.opening.map((f) => f.id).join()} files={run.opening} onPick={(yes) => tell({ say: "open", files: run.opening!.map((f) => f.id), yes })} />}
      {run.where && (
        <div className="app-more px-4 pb-4">
          <button type="button" className="app-chip" onClick={() => tell({ say: "where" })}>
            Go on without knowing where I am
          </button>
        </div>
      )}
      {!busy && run.notices.length > 0 && (
        <div className="grid gap-3 px-4 pb-4">
          <Notices run={run} />
        </div>
      )}
    </>
  );
}

/**
 * A file whose own assistant took over from the chat. The server works on it, with the app open or not; what it came to
 * is decided on here, without going to the file.
 */
export function FileJob({ given }: { given: FileRun }) {
  const app = useApp();
  const attempt = useAttempt();
  const { rows } = useTasks();
  const { id, run, gone } = useFileRun(given.run);
  const { file } = given;
  const Kind = file.kind in KINDS ? KINDS[file.kind as keyof typeof KINDS] : FileText;
  const busy = !!run && working(run);
  const undone = !!run && rows.find((r) => r.id === run.job)?.outcome?.undo === "done";

  return (
    <section aria-label={`Work in ${file.name}`} className="app-card" data-in>
      <button type="button" className="app-row" onClick={() => app.openFile(file)}>
        <i className="app-kind">
          <Kind size={20} strokeWidth={1.75} />
        </i>
        <span>
          <b>{file.name}</b>
          <small role="status" className="flex items-center gap-2">
            {(busy || (!run && !gone)) && <span className="app-dot" data-busy />}
            <span className="truncate">{undone ? "Undone" : gone && !run ? "No longer worked on" : runWords(run)}</span>
          </small>
        </span>
        <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
      </button>
      {run && id && <FileRunBody id={id} run={run} name={file.name} />}
      {busy && !run.ended && (
        <button type="button" className="app-row text-muted" onClick={() => void attempt(stopRun(id!))}>
          <span>Stop</span>
        </button>
      )}
    </section>
  );
}
