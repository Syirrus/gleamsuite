"use client";
import * as React from "react";
import { Undo2, X } from "lucide-react";
import { DEFAULT_SEARCH_DEPTH } from "@gleamsuite/core";
import { newMessage, type FilePlace } from "@gleamsuite/core/agent";
import { errorMessage } from "@/lib/api";
import type { Collab } from "@/lib/collab";
import { answerTo, askServer, openRunIn, stopRun, tellRun } from "@/lib/serverRun";
import { pageLanguage, usesMiles } from "@/lib/whereabouts";
import { working } from "./chat";
import { Composer, countOf } from "./Composer";
import { useApp, useWebSwitch, webKept } from "./context";
import { FileRunBody, runWords, useAttempt, useFileRun } from "./FileJob";
import { UndoTask } from "@/components/jobs/UndoTask";
import type { LiveUndo } from "./liveUndo";

const drafts = new Map<string, string>();
const key = () => `n:${crypto.getRandomValues(new Uint32Array(4)).join("")}`.slice(0, 64);

/**
 * The box below an open file: "Ask for a change". The file's own assistant works on the server, and what it proposes
 * comes back as a card above the box. Once it is agreed to, the file above shows it, as it does for everyone else.
 */
export function AskFile({ collab, place, undo }: { collab: Collab; place: React.RefObject<(() => FilePlace) | null>; undo: LiveUndo }) {
  const app = useApp();
  const web = useWebSwitch(app.status);
  const attempt = useAttempt();
  const { fileId } = collab;
  const [first, setFirst] = React.useState<string | null>(null);
  const { id, run } = useFileRun(first, (e) => e.do === "open" && app.openFile(e.item));
  const [sending, setSending] = React.useState<{ text: string; problem: string | null } | null>(null);
  const [closed, setClosed] = React.useState<string | null>(null);
  const fill = React.useRef<((text: string) => void) | null>(null);

  // What was asked before and is still worked on, or waits for an answer.
  const asked = React.useRef(false);
  React.useEffect(() => {
    let here = true;
    void openRunIn(fileId).then((open) => here && open && !asked.current && setFirst(open));
    return () => {
      here = false;
    };
  }, [fileId]);

  const busy = working(run) || (!!first && !run) || (!!sending && !sending.problem);
  const question = !busy && run?.question ? run.question : null;

  const ask = async (text: string) => {
    if (question && id) {
      if (!(await attempt(answerTo(id, text)))) fill.current?.(text);
      return;
    }
    if (id && working(run)) {
      const { id: message } = newMessage(text);
      if (!(await attempt(tellRun(id, { say: "message", id: message, text, now: false, refs: [] })))) fill.current?.(text);
      return;
    }
    asked.current = true;
    setClosed(null);
    setSending({ text, problem: null });
    try {
      // What was typed here a moment ago is part of what it is asked about.
      if (!collab.readOnly) await collab.live.arrived();
      const { status } = app;
      const made = await askServer({
        key: key(), folderId: null, file: { id: fileId, ...(place.current ? { here: place.current() } : {}) }, title: collab.file.name, page: false, quick: false, instruction: text, answering: null, turns: [], used: run?.used ?? 0,
        refs: [], alsoScans: [], web: webKept(), webChoice: !!status?.webSearch && !status.simple, discover: false, depth: DEFAULT_SEARCH_DEPTH, verdicts: [], allowed: run?.allowed ?? [], handed: null, autoApply: false, research: null, keep: false, brought: [],
        person: { language: pageLanguage(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, miles: usesMiles() },
        ...(id ? { previous: id } : {}),
      });
      setFirst(made.id);
      setSending(null);
    } catch (err) {
      setSending({ text, problem: err instanceof TypeError ? "It could not be sent: there is no connection to your GleamSuite." : errorMessage(err) });
    }
  };

  const applied = run?.settled?.kind === "applied";
  const shown = sending || (first && closed !== first);
  const words = sending ? (sending.problem ?? "Reading it") : runWords(run);
  /** The request whose changes were taken back here, and the one whose changes came in while the file was open. */
  const [undone, setUndone] = React.useState<string | null>(null);
  const [came, setCame] = React.useState<string | null>(null);
  if (applied && undo.assistant && came !== id) setCame(id);
  const { taken } = undo;
  const before = React.useRef(taken);
  React.useEffect(() => {
    if (before.current !== taken && applied) setUndone(id);
    before.current = taken;
  }, [taken, applied, id]);

  return (
    <footer className="app-dock app-ask">
      {shown && (
        <section aria-label="The assistant" className="app-card app-ask-card" data-in data-made={applied || undefined}>
          <div className="app-ask-head">
            <span className="min-w-0 flex-1">
              <b>{sending?.text ?? run?.asked.text ?? "Your request"}</b>
              <small role="status">
                {busy && <span className="app-dot" data-busy />}
                <span className={sending?.problem ? "text-danger" : "truncate"}>{undone && undone === id ? "Undone" : words}</span>
              </small>
            </span>
            {applied && !busy && undo.assistant && undone !== id && (
              <button type="button" className="app-chip" onClick={undo.undo}>
                <Undo2 size={18} strokeWidth={1.75} /> Undo
              </button>
            )}
            {!busy && (
              <button
                type="button"
                className="app-ic"
                aria-label="Close"
                onClick={() => {
                  if (sending) setSending(null);
                  setClosed(first);
                }}
              >
                <X size={20} strokeWidth={1.75} />
              </button>
            )}
          </div>
          {sending?.problem && (
            <div className="app-two">
              <button
                type="button"
                className="app-btn"
                onClick={() => {
                  setSending(null);
                  fill.current?.(sending.text);
                }}
              >
                Change it
              </button>
              <button type="button" className="app-btn" data-go onClick={() => void ask(sending.text)}>
                Try again
              </button>
            </div>
          )}
          {!sending && run && id && (
            <div className="app-ask-said">
              <FileRunBody id={id} run={run} name={collab.file.name} here />
              {applied && came !== id && undone !== id && (
                <div className="app-undo">
                  <UndoTask id={run.job} />
                </div>
              )}
              {busy && run.queue.map((q) => (
                <p key={q.id} className="app-card-body truncate text-muted">
                  Next: {q.text}
                </p>
              ))}
            </div>
          )}
        </section>
      )}
      <Composer
        placeholder={question ? "Your answer" : "Ask for a change"}
        draft={{ get: () => drafts.get(fileId) ?? "", set: (t) => void drafts.set(fileId, t) }}
        busy={busy}
        fill={fill}
        count={{ ...countOf(sending ? null : run, app.status?.contextTokens), texts: () => [run?.asked.text] }}
        options={{ web }}
        file={{ id: fileId, name: collab.file.name, open: true }}
        disabled={!app.online}
        onSend={(text) => void ask(text)}
        onStop={() => id && void attempt(stopRun(id))}
      />
    </footer>
  );
}

/** For someone who may only look at the file: questions about it go to a new chat. */
export function AskAbout({ file }: { file: { id: string; name: string; mime: string | null; kind: string } }) {
  const app = useApp();
  if (!app.status?.configured || !app.status.refsAllowed) return null;
  return (
    <footer className="app-dock app-ask">
      <Composer
        placeholder="Ask about this file"
        draft={{ get: () => drafts.get(file.id) ?? "", set: (t) => void drafts.set(file.id, t) }}
        file={file}
        onSend={(text) => app.begin(text, { refs: [{ id: file.id, name: file.name, mime: file.mime, kind: file.kind }] })}
      />
    </footer>
  );
}
