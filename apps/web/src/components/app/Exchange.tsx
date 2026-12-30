"use client";
import * as React from "react";
import { BookOpen, Check, ChevronRight, CircleAlert, Copy, FileText, Globe, Library, RotateCw, ShieldAlert, SquareTerminal } from "lucide-react";
import { serverNames, PICTURE_FILE, approveLabel, isFix, onceDecided, splitRequest, type AIToolCall, type FileKind } from "@gleamsuite/core";
import { headline, openMeans, openQuestion, phaseOf, type AskedFile, type FileRun, type HeldChoice, type RunState, type StepLine } from "@gleamsuite/core/agent";
import { KindIcon } from "@/components/drive/KindIcon";
import { LookButton, ShieldNote, useCovered, useUnderlined } from "@/components/editor/Shielded";
import { useToast } from "@gleamsuite/ui";
import { UndoTask } from "@/components/jobs/UndoTask";
import { useTasks } from "@/lib/jobs";
import { copyText } from "@/lib/clipboard";
import type { KeyedTurn } from "@/lib/research";
import { answerText } from "@/components/editor/contextFit";
import { BareNote } from "@/components/editor/FactCheck";
import { PlaceMap, WhereCard } from "@/components/editor/PlaceMap";
import { Fixing } from "@/components/code/Fixing";
import { Said } from "@/components/code/Said";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { PhotoStrip } from "@/components/editor/WebMediaView";
import { VideoCards } from "@/components/editor/WebVideos";
import { isTopic, working, type Attached, type Chat, type ChatView } from "./chat";
import { useApp } from "./context";
import { FileJob } from "./FileJob";
import { AskToRun } from "./AskToRun";
import { Output, withOutput } from "./Output";
import { RunningNow } from "./RunningNow";
import { ShutOut, Undos } from "./Undo";
import { Commands, Counts, NotSeen, WentBy } from "./Looks";
import { SkillCard, WentBySkills } from "./Skills";

const LONG = 700;
const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.floor(s / 60)} min${s % 60 >= 1 ? ` ${Math.round(s % 60)} s` : ""}`);

/** A line that opens what is behind it. */
function Fold({ className, label, children }: { className: string; label: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={className} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <ChevronRight size={17} strokeWidth={1.75} className="app-turnable" />
      </button>
      {open && children}
    </>
  );
}

export function Question({ text, added, files }: { text: string; added: string[]; files: Attached[] }) {
  const [whole, setWhole] = React.useState(false);
  const { request } = splitRequest(text);
  const long = request.length > LONG && !whole;
  if (isFix(request)) return <Fixing ask={request} />;
  return (
    <>
      {files.length > 0 && (
        <div className="app-me-files">
          {files.map((f) =>
            f.mime?.startsWith("image/") ? (
              <img key={f.id} src={`/api/files/${f.id}/download?inline=1`} alt={f.name} />
            ) : (
              <span key={f.id}>
                {isTopic(f) ? <Library size={15} strokeWidth={1.75} className="shrink-0" /> : <FileText size={15} strokeWidth={1.75} className="shrink-0" />} <span className="truncate">{f.name}</span>
              </span>
            ),
          )}
        </div>
      )}
      <div className="app-me">
        {long ? `${request.slice(0, LONG).trimEnd()}… ` : request}
        {long && (
          <button type="button" className="font-semibold text-accent" onClick={() => setWhole(true)}>
            Show all
          </button>
        )}
      </div>
      {added.map((t, i) => (
        <div key={i} className="app-me">
          {t}
        </div>
      ))}
    </>
  );
}

function Steps({ steps }: { steps: StepLine[] }) {
  return (
    <div className="app-steps">
      {steps.map((s, i) => (
        <span key={i}>
          {s.text}
          {s.detail && <span className="block opacity-75">{s.detail}</span>}
          {s.code?.map((c, n) => (
            <code key={n}>{c}</code>
          ))}
        </span>
      ))}
    </div>
  );
}

/** What it is doing at this moment, in words rather than numbers. */
export function doing(run: RunState): string {
  const phase = phaseOf(run, !!run.held || !!run.opening || !!run.asks || !!run.where);
  if (phase === "Thinking") {
    const thought = headline(run.live?.thinking ?? "");
    return thought && thought.length <= 70 ? thought : phase;
  }
  if (phase !== "Waiting for the model") return phase;
  return run.activity.findLast((s) => s.kind === "step")?.text ?? "Thinking";
}

/** The sources in the order the answer names them, then the rest; the number stands behind each link too. */
function numbered(said: string, sources: { title: string; url: string }[]) {
  const unique = sources.filter((s, i) => sources.findIndex((o) => o.url === s.url) === i);
  const at = (url: string) => {
    const i = said.indexOf(url);
    return i < 0 ? Infinity : i;
  };
  const named = unique.filter((s) => at(s.url) < Infinity).sort((a, b) => at(a.url) - at(b.url));
  return { list: [...named, ...unique.filter((s) => !named.includes(s))], cited: named.length };
}

function Sources({ said, sources }: { said: string; sources: { title: string; url: string }[] }) {
  const { list, cited } = numbered(said, sources);
  return (
    <div className="app-card">
      <Fold className="app-row" label={<span>{plural(list.length, "source")}</span>}>
        <div className="app-sources">
          {list.map((s, i) => (
            <a key={s.url} href={s.url} target="_blank" rel="noreferrer noopener">
              <b>{i < cited ? i + 1 : "·"}</b>
              <span className="min-w-0 break-words">
                {s.title || host(s.url)}
                <small>{host(s.url)}</small>
              </span>
            </a>
          ))}
        </div>
      </Fold>
    </div>
  );
}

/** The text of a document that would be made, to be read before it is. */
function Drafts({ calls }: { calls: AIToolCall[] }) {
  const drafts = calls.filter((c) => c.name === "create_document" && typeof c.arguments.content === "string");
  return drafts.map((c, i) => (
    <Fold key={i} className="app-row" label={<span>Read {drafts.length > 1 ? `“${String(c.arguments.name)}”` : "the text"}</span>}>
      <div className="app-card-body">
        <StreamedMarkdown text={String(c.arguments.content)} streaming={false} className="app-said text-text" />
      </div>
    </Fold>
  ));
}

const SHOWN = 6;
export function Changes({ items, off }: { items: string[]; /** Taken back. */ off?: boolean }) {
  const [all, setAll] = React.useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <>
      <ul className="app-changes" data-off={off || undefined}>
        {shown.map((s, i) => (
          <li key={i}>
            <span className="min-w-0">{s}</span>
          </li>
        ))}
      </ul>
      {shown.length < items.length && (
        <button type="button" className="app-row text-accent" onClick={() => setAll(true)}>
          <span>And {items.length - shown.length} more</span>
        </button>
      )}
    </>
  );
}

/** Work for the assistants of files that the server cannot be yet: it runs in the open app. */
function HandedOver({ ids }: { ids: string[] }) {
  const { rows } = useTasks();
  const app = useApp();
  const mine = rows.filter((r) => r.fileId && ids.includes(r.fileId));
  if (!mine.length) return null;
  const going = mine.some((r) => r.status === "running" || r.status === "queued");
  const words = { queued: "Waiting for its turn", running: "Working on it", paused: "Paused", asking: "Has a question for you", review: "Ready for your OK", done: "Done", failed: "Could not finish", stopped: "Stopped" } as const;
  return (
    <>
      {mine.map((r) => (
        <button key={r.id} type="button" className="app-row" onClick={() => app.openFile({ id: r.fileId!, name: r.title, kind: r.module === "docs" ? "doc" : r.module === "sheets" ? "sheet" : "slides" })}>
          <span className="app-dot" data-busy={r.status === "running" || undefined} style={{ flex: "none" }} />
          <span>
            <b>{r.title}</b>
            <small>{words[r.status]}</small>
          </span>
          <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
        </button>
      ))}
      {going && <p className="app-card-body app-hint">Keep the app open until this is done.</p>}
    </>
  );
}

/** Without the lines that say a file's assistant was asked: its card below says so itself. */
const besides = (items: string[], handed: FileRun[]) => items.filter((s) => !handed.some((h) => s.startsWith(`Then open "${h.file.name}"`)));

function Decision({ run, chat, view, given }: { run: RunState; chat: Chat; view: ChatView; given: FileRun[] }) {
  const handed = React.useRef<string[]>([]);
  const { rows } = useTasks();
  const undone = rows.find((r) => r.id === run.job)?.outcome?.undo === "done";
  const { settled, staged } = run;
  if (settled?.handoffs.length) handed.current = settled.handoffs.map((h) => h.id);
  if (staged.length) {
    const calls = staged.map((s) => s.call);
    const busy = view.deciding !== null || working(run);
    return (
      <section aria-label="Changes for you to decide on" className="app-card" data-in>
        <p className="app-card-head">{staged.length === 1 ? "One change, if you agree" : `${staged.length} changes, if you agree`}</p>
        <Changes items={staged.map((s) => s.summary)} />
        <Drafts calls={calls} />
        <div className="app-two">
          <button type="button" className="app-btn" disabled={busy} onClick={() => void chat.decide(false)}>
            Discard
          </button>
          <button type="button" className="app-btn" data-go disabled={busy} onClick={() => void chat.decide(true)}>
            {view.deciding === "apply" || working(run) ? "Working on it" : approveLabel(calls)}
          </button>
        </div>
      </section>
    );
  }
  if (!settled) return null;
  if (settled.kind === "discarded") return <p className="app-hint">Discarded. Nothing was changed.</p>;
  const items = besides(settled.items, given);
  if (given.length && !items.length) return null;
  return (
    <section aria-label="Changes made" className="app-card">
      <p className="app-card-head">{undone ? "Undone" : "Done"}</p>
      <Changes items={items} off={undone} />
      {!undone && (
        <>
          {settled.file && <FileRow file={settled.file} />}
          <HandedOver ids={handed.current} />
          <div className="app-undo">
            <UndoTask id={run.job} />
          </div>
        </>
      )}
    </section>
  );
}

function FileRow({ file }: { file: { id: string; name: string; kind: string } }) {
  const app = useApp();
  return (
    <button type="button" className="app-row" onClick={() => app.openFile(file)}>
      <i className="app-kind">
        <FileText size={20} strokeWidth={1.75} />
      </i>
      <span>
        <b>{file.name}</b>
        <small>Open</small>
      </span>
      <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-muted" />
    </button>
  );
}

/** Before a search that would carry details out of an attached file: exactly what would be sent. */
export function HeldSearch({ held, onPick }: { held: NonNullable<RunState["held"]>; onPick: (choice: HeldChoice) => void }) {
  const [picked, setPicked] = React.useState<HeldChoice | null>(null);
  const pick = (c: HeldChoice) => {
    setPicked(c);
    onPick(c);
  };
  const pieces = held.pieces.map((p) => p.toLowerCase());
  const parts = held.pieces.length ? held.query.split(new RegExp(`(${held.pieces.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi")) : [held.query];
  return (
    <section aria-label="A search waits for your permission" className="app-card" data-in>
      <p className="app-card-head flex gap-2.5">
        <ShieldAlert size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" /> <span className="min-w-0">This search has details from “{held.name}”</span>
      </p>
      <div className="app-card-body">
        <p className="mb-2 break-words rounded-xl bg-surface-2 px-3.5 py-2.5">
          {parts.map((p, i) => (pieces.includes(p.toLowerCase()) ? <mark key={i} className="rounded bg-accent/20 px-0.5 text-text">{p}</mark> : <React.Fragment key={i}>{p}</React.Fragment>))}
        </p>
        <p className="app-hint">The marked words come from the file. A search goes to the search engines this workspace uses.</p>
      </div>
      <div className="grid gap-2.5 px-4 pb-4">
        <button type="button" className="app-btn" data-go disabled={!!picked} onClick={() => pick("without")}>
          Search without them
        </button>
        <button type="button" className="app-btn" disabled={!!picked} onClick={() => pick("with")}>
          Search with them
        </button>
        <button type="button" className="app-btn" disabled={!!picked} onClick={() => pick("skip")}>
          Do not search
        </button>
      </div>
    </section>
  );
}

/** What was done on servers: commands that ran after a yes, and what was only looked at. */
const didWhat = (all: number, ran: number) => [ran && `Ran ${plural(ran, "command")}`, all > ran && `${ran ? "looked" : "Looked"} at ${plural(all - ran, "thing")}`].filter(Boolean).join(", ");

/** Before an AI outside the network looks into files that were not attached: which ones. */
export function AskToOpen({ files, onPick }: { files: AskedFile[]; onPick: (yes: boolean) => void }) {
  const [picked, setPicked] = React.useState(false);
  // Still there after a while, the answer did not arrive, and can be given again.
  React.useEffect(() => {
    const again = picked ? setTimeout(() => setPicked(false), 5_000) : undefined;
    return () => clearTimeout(again);
  }, [picked]);
  const pick = (yes: boolean) => {
    setPicked(true);
    onPick(yes);
  };
  return (
    <section aria-label="The AI asks to open a file" className="app-card" data-in>
      <p className="app-card-head flex gap-2.5">
        <ShieldAlert size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-accent" /> <span className="min-w-0 break-words">{openQuestion(files)}</span>
      </p>
      <div className="app-card-body">
        <ul className="mb-2.5 grid max-h-60 gap-2.5 overflow-y-auto rounded-xl bg-surface-2 px-3.5 py-3">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3">
              <KindIcon file={{ kind: f.kind as FileKind, mime: PICTURE_FILE.test(f.name) ? "image/" : "" }} size={20} />
              <span className="min-w-0">
                <span className="block break-words font-medium">{f.name}</span>
                {f.where && <small className="block truncate text-[0.8125rem] text-muted">{f.where}</small>}
              </span>
            </li>
          ))}
        </ul>
        <p className="app-hint">{openMeans(files)}</p>
      </div>
      <div className="grid grid-cols-2 gap-2.5 px-4 pb-4">
        <button type="button" className="app-btn" disabled={picked} onClick={() => pick(false)}>
          Don’t allow
        </button>
        <button type="button" className="app-btn" data-go disabled={picked} onClick={() => pick(true)}>
          Allow
        </button>
      </div>
    </section>
  );
}

/** `again`: asks the same once a file that was left out has been looked through. */
export function Notices({ run, again }: { run: RunState; again?: (ready: string[]) => void }) {
  return run.notices.map((n, i) => (
    <p key={i} role={n.kind === "error" ? "alert" : undefined} className="app-note" data-bad={(n.kind === "error" && !n.look) || undefined}>
      <CircleAlert size={19} strokeWidth={1.75} className="mt-0.5 shrink-0" /> {" "}
      <span className="min-w-0 break-words">
        {n.text}
        {n.look && <LookButton files={n.look} again={again} className="app-look" />}
      </span>
    </p>
  ));
}

export interface ExchangeProps {
  chat: Chat;
  /** Its place in the chat. */
  at: number;
  view: ChatView;
  /** Said and done, or the one that is followed. */
  turn: KeyedTurn | null;
  run: RunState | null;
  steps: { steps: StepLine[]; seconds: number; searched: boolean } | null;
  files: Attached[];
  /** The files whose own assistants took over from here. */
  handed: FileRun[];
  /** The last one there is: only it offers what to do next. */
  last: boolean;
  onAsk: (text: string, files?: Attached[]) => void;
  /** Asks the same again with the web; null where that cannot be done. */
  onLookUp: (() => void) | null;
  onMake: () => void;
  onCheck: (said: string) => void;
  end: React.Ref<HTMLDivElement>;
}

/** One question and its answer: at work, just finished, or from long ago, always drawn the same. */
export const Exchange = React.memo(function Exchange({ chat, at, view, turn, run, steps, files, handed, last, onAsk, onLookUp, onMake, onCheck, end }: ExchangeProps) {
  const toast = useToast();
  const app = useApp();
  const busy = working(run);
  const wrote = run ? run.output || run.turn?.said || "" : (turn?.said ?? "");
  const said = !busy && (turn?.outcome === "applied" || turn?.outcome === "discarded") ? onceDecided(wrote) : wrote;
  const lines = run ? run.activity : (steps?.steps ?? []);
  const did = lines.some((s) => s.kind === "step");
  const done = run?.turn ?? turn;
  const changes = turn?.outcome === "applied" ? besides(turn.proposed, handed) : (turn?.proposed ?? []);
  const sources = busy ? [] : (done?.sources ?? []);
  const media = run ? run.media : (turn?.media ?? []);
  const map = run ? run.map : (turn?.map ?? null);
  // What comes with the answer stands above it only when it was there first: text being read is never pushed down.
  const above = React.useRef<boolean | null>(null);
  const [whole, setWhole] = React.useState(false);
  if (media.length || map) above.current ??= !said || !busy;
  const { list } = numbered(said, done?.sources ?? run?.found ?? []);
  const order = React.useRef(new Map<string, number>());
  order.current = new Map(list.filter((s) => said.includes(s.url)).map((s, i) => [s.url, i + 1]));
  const number = React.useCallback((url: string) => order.current.get(url), []);
  const asks = run?.question ?? (turn?.question ? { text: turn.question, options: [] } : null);
  const looked = run ? run.searched || run.found.length > 0 : !!steps?.searched || sources.length > 0;
  // What ran on servers. While it works, the steps have it.
  const looks = done?.looks ?? [];
  const ran = Math.max(looks.filter((l) => l.command).length, lines.reduce((n, s) => n + (s.kind === "step" ? (s.code?.length ?? 0) : 0), 0));
  const ranHere = Math.max(looks.filter((l) => l.agreed).length, lines.filter((l) => /^Ran on /.test(l.text)).length);
  const servers = [...new Set(looks.map((l) => l.server))];
  const written = withOutput(looks);
  const [reads, setReads] = React.useState(false);
  const seconds = run?.seconds ?? steps?.seconds ?? 0;
  const asked = run?.asked.text ?? turn?.ask ?? "";
  const hid = busy ? run?.hid : (done?.hid ?? run?.hid);
  const covered = useCovered([asked, said], hid, !busy);
  const [peeks, setPeeks] = React.useState(false);
  // Also in a chat that is opened again.
  const next = run ? run.nextSteps : (turn?.offered ?? []);
  const answer = React.useRef<HTMLDivElement>(null);
  useUnderlined(answer, !busy && !peeks && !!covered, hid, said);
  const shows = (media.length > 0 || map) && (
    <>
      {map && <PlaceMap map={map} page={false} />}
      {media.length > 0 && (
        <>
          <PhotoStrip media={media} max={3} />
          <VideoCards media={media} max={2} />
        </>
      )}
    </>
  );
  return (
    <>
      <Question text={(peeks && covered?.[0]) || asked} added={(run ? run.added.map((a) => a.text) : turn?.added) ?? []} files={files} />
      <div ref={end} className="app-ai">
        {/* The line stays once there are steps, and gives its place to the text when there are none: nothing moves. */}
        {(did || looks.length > 0 || (busy && !said)) && (
          <Fold
            className="app-work"
            label={
              busy && !said ? (
                <>
                  <span className="app-dot" data-busy />
                  <span role="status">{doing(run!)}</span>
                </>
              ) : (
                <span>
                  {ran ? `${didWhat(ran, ranHere)}${servers.length ? ` on ${serverNames(servers)}` : ""}` : looked ? (view.research ? "Researched" : "Looked it up") : "Looked in your files"}
                  {!busy && seconds >= 1 ? ` in ${clock(seconds)}` : ""}
                </span>
              )
            }
          >
            {lines.length > 0 ? <Steps steps={lines} /> : looks.length > 0 ? <Commands looks={looks} /> : <p className="app-steps">Nothing to show yet.</p>}
          </Fold>
        )}
        {!busy && view.addon && <ShutOut looks={looks} />}
        {!busy && said.trim() && view.addon && <NotSeen looks={looks} doubt={done?.doubt} />}
        {above.current && shows}
        {said.trim() && <ShieldNote hid={hid} peeks={peeks} onPeek={covered ? () => setPeeks(!peeks) : undefined} />}
        {said.trim() && <div ref={answer} className="contents"><Said turn={at} onWhole={setWhole} lively={!!run} atOnce={!!run && view.atOnce} number={number} text={said} instead={peeks ? covered?.[1] : null} streaming={busy} className="gs-answer app-said text-text" /></div>}
        {!above.current && shows}
        {!busy && (whole || !said.trim()) && !!done?.counts?.length && <Counts counts={done.counts} folderId={chat.folderId} onOpen={app.openFile} />}
        {busy && said && !run!.staged.length && !/^Writing the reply$/.test(phaseOf(run!, false)) && (
          <p className="app-work">
            <span className="app-dot" data-busy />
            <span role="status">{doing(run!)}</span>
          </p>
        )}
        {busy && run?.running && <RunningNow key={run.running.ask} run={run.running} />}
        {run?.held && <HeldSearch key={run.held.query} held={run.held} onPick={chat.search} />}
        {run?.opening && <AskToOpen key={run.opening.map((f) => f.id).join()} files={run.opening} onPick={chat.open} />}
        {run?.asks && <AskToRun key={run.asks.map((a) => a.id).join()} asks={run.asks} onPick={chat.run} />}
        {run?.where && (
          <div className="app-where">
            <WhereCard key={view.whereProblem ?? run.where.problem} what={run.where.what} exact={run.where.exact} problem={view.whereProblem ?? run.where.problem} onAnswer={(a) => void chat.where(a)} />
          </div>
        )}
        {!busy && !said.trim() && !asks && !run?.staged.length && !run?.notices.length && !done?.proposed.length && (
          <p className="app-hint">{run?.ended === "stopped" ? "Stopped." : "There was no written answer."}</p>
        )}
        {!busy && run?.ended === "stopped" && said.trim() && <p className="app-hint">Stopped here.</p>}
        {!busy && done?.bare && (
          <div className="app-bare">
            <BareNote why={done.bare} />
          </div>
        )}
        {asks && !busy && (
          <section aria-label="The assistant has a question" className="app-card" data-in={run ? "" : undefined}>
            <p className="app-card-head pb-4">{asks.text}</p>
            {last && asks.options.length > 0 && (
              <div className="app-more px-4 pb-4">
                {asks.options.map((o) => (
                  <button key={o} type="button" className="app-chip" onClick={() => onAsk(o)}>
                    {o}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
        {run ? (
          !busy || run.staged.length || run.settled ? <Decision run={run} chat={chat} view={view} given={handed} /> : null
        ) : (
          !!turn && changes.length > 0 && (
            <section aria-label="Changes" className="app-card">
              <p className="app-card-head">{turn.outcome === "applied" ? "Changes made" : turn.outcome === "discarded" ? "Changes you discarded" : "Changes that were not made"}</p>
              <Changes items={changes} />
            </section>
          )
        )}
        {handed.map((h) => (
          <FileJob key={h.file.id} given={h} />
        ))}
        {run && !busy && <Notices run={run} again={last ? (ready) => (chat.mayOpen(ready), onAsk(run.asked.text, files)) : undefined} />}
        {run?.problem && !busy && <p className="app-hint">{run.problem}</p>}
        {!busy && view.addon && <Undos looks={looks} />}
        {!busy && !!done?.by?.length && <WentBySkills by={done.by} />}
        {!busy && !!done?.docs?.length && <WentBy docs={done.docs} />}
        {sources.length > 0 && <Sources said={said} sources={sources} />}
        {!busy && last && done?.bare && onLookUp && (
          <div className="app-more">
            <button type="button" className="app-chip" onClick={onLookUp}>
              <Globe size={18} strokeWidth={1.75} /> Look it up
            </button>
          </div>
        )}
        {!busy && last && view.research && said.trim() && (
          <div className="app-more">
            <button type="button" className="app-chip" onClick={onMake}>
              <BookOpen size={18} strokeWidth={1.75} /> Make a document
            </button>
            {sources.length > 0 && (
              <button type="button" className="app-chip" onClick={() => onCheck(said)}>
                <Check size={18} strokeWidth={1.75} /> Check the facts
              </button>
            )}
          </div>
        )}
        {!busy && last && next.length > 0 && !run?.staged.length && (
          <div className="app-more">
            {next.map((s) => (
              <button key={s} type="button" className="app-chip" onClick={() => onAsk(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {!busy && done?.skill && <SkillCard skill={done.skill} fresh={!!run} />}
        {!busy && (said.trim() || last || written.length > 0) && (
          <div className="app-acts">
            {said.trim() && (
              <button
                type="button"
                className="app-ic"
                aria-label="Copy the answer"
                onClick={async () => {
                  const ok = await copyText(done ? answerText({ ...done, said }) : said);
                  toast(ok ? "Copied" : "Could not copy", ok ? undefined : "error");
                }}
              >
                <Copy size={19} strokeWidth={1.75} />
              </button>
            )}
            {last && (
              <button type="button" className="app-ic" aria-label="Ask this again" onClick={() => onAsk(run?.asked.text ?? turn?.ask ?? "")}>
                <RotateCw size={19} strokeWidth={1.75} />
              </button>
            )}
            {written.length > 0 && (
              <button type="button" className="app-act" onClick={() => setReads(true)}>
                <SquareTerminal size={19} strokeWidth={1.75} /> Output
              </button>
            )}
          </div>
        )}
        {reads && <Output looks={written} onClose={() => setReads(false)} />}
      </div>
    </>
  );
}, (a, b) =>
  // One that is over, and not the last, only changes with what is said in it.
  !a.run && !b.run && !a.last && !b.last && a.turn === b.turn && a.steps === b.steps && a.files === b.files && a.handed === b.handed && a.chat === b.chat && a.view.research === b.view.research,
);
