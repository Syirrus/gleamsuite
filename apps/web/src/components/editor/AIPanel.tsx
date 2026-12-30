"use client";
import * as React from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowDown, ArrowRight, ArrowUp, Ban, BookOpen, BookOpenText, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleExclamationPoint, Clock, Compass, EyeOff, Globe, Image as ImageIcon, Library, ListPlus, MessageCircleQuestionMark, Paperclip, Plus, RefreshCw, RotateCcw, ScanText, ShieldAlert, Sparkles, Square, SquarePen, TriangleExclamationPoint, X,
} from "lucide-react";
import { answerToKeep, asksWhatWasDone, newFileNames, proposedText, saysItActed, type MapAsk, type MapView, MAX_ATTACHED, MAX_BROUGHT, PICTURE_FILE, programIn, lookFurther, newSubject, type ResearchInfo, NOTHING_ATTACHED, shownWithout, withoutFile, ADD_DRAWING_TOOL, DEFAULT_SEARCH_DEPTH, SEARCH_DEPTHS, type SearchDepth, type WebMedia, type FactSource, type FileKind, type WebResult, tasksFor, type AIPublicConfig, type AIReferenceInfo, type AIReferences, type FileMeta, type AITaskDef, type AIToolCall, type AIHeldReason, researchTitle } from "@gleamsuite/core";
import { EMPTY_VIEW, type Carried, carriedOf, type FilePlace, type FileRun, type Handoff, type RunEffect, type RunRequest, type RunState, type RunWord, headline, leftSomething, mustWait, openMeans, openQuestion, phaseOf, runLoop, turnOf, wordingChanged, type AgentHost, type AskedFile, type HeldChoice, type HeldQuery, type JobSnapshot, type Notice, type RunInput, type RunRecord, type RunView, type Show, type StepLine } from "@gleamsuite/core/agent";
import { Button, Dialog, IconButton, Input, Menu, type MenuItem, Textarea, cn, useToast } from "@gleamsuite/ui";
import { Glide, glideToEnd, heightOf } from "@/lib/glide";
import { comeFrom } from "@/lib/motion";
import { askAIStatus, useAIStatus } from "@/lib/aiStatus";
import { hideWords, useTyped } from "@/lib/anonymizer";
import { lookThrough, mayGo, useLookAtNew } from "@/lib/review";
import { mentionAt, namedFirst } from "@/lib/mention";
import { ApiError, api, errorMessage } from "@/lib/api";
import { askServer, decideRun, fileOfRun, followRun, stopRun, takeHandoffs, tellRun } from "@/lib/serverRun";
import { copyText } from "@/lib/clipboard";
import { SCAN_POLL, aboutTime, readScans, unfinished } from "@/lib/scans";
import { drivePicture, runAgentStep, runAI } from "@/lib/ai";
import { applyLogged, tellChanges } from "@/lib/changeLog";
import type { Collab } from "@/lib/collab";
import type { AIConfig } from "./EditorChrome";
import { StreamedMarkdown } from "./StreamedMarkdown";
import { BareNote, FactCheckButton, FactCheckDialog, webSources, type Verdict } from "./FactCheck";
import { PhotoStrip } from "./WebMediaView";
import { LeadVideo, VideoCards, videoPlaying } from "./WebVideos";
import { answerText, splitRequest, type Turn } from "./contextFit";
import { HintLine } from "./HintLine";
import { Said } from "@/components/code/Said";
import { CodeContext, useCode } from "@/components/code/useCode";
import { WorkedFrom, type Given } from "./WorkedFrom";
import { EarlierTurns } from "./EarlierTurns";
import { BranchButton, CopyButton, Fold, FromSites, PageTurns, Question, madeFrom, sourceAt } from "./PageTurns";
import { PlaceMap, WhereCard, type WhereAnswer } from "./PlaceMap";
import { keepWhereabouts, locate, pageLanguage, startOf, usesMiles, whereabouts } from "@/lib/whereabouts";
import { KIND_LABEL, KindIcon } from "@/components/drive/KindIcon";
import { useAssistant } from "@/components/assistant/context";
import "@/components/assistant/search.css";
import { ago, clearRecent, readRecent, removeRecent, saveRecent, type RecentSearch } from "@/components/assistant/recentSearches";
import { CheckResearch } from "@/components/research/CheckResearch";
import { ReadForThis, ResearchSources, listed, useSavedResearch } from "@/components/research/ResearchSources";
import { Topics } from "@/components/research/ResearchList";
import { OpenNow } from "@/components/research/OpenNow";
import { Starts } from "@/components/code/Starts";
import { TitleMenu } from "@/components/research/TitleMenu";
import { SavingChoice } from "@/components/research/RecentResearch";
import { RESEARCH_CHECKED, fetchResearch, linkResearch, listResearch, markSentence, newKey, researchSources, saveChecked, type Checked, type Keeper } from "@/lib/research";
import { inOrder, useBrought } from "./useBrought";
import { AttachedFiles } from "./AttachedFiles";
import { DrawingThumb, LiveDrawing } from "./DrawingView";
import { CounterPlace, useCounter } from "./Counter";
import { OptionSwitch, Options, OptionsButton } from "./Options";
import { LookButton, ShieldNote, useCovered, useUnderlined } from "./Shielded";
import { useSlim, useWriting } from "./useSlim";
import { AddedMessages, MAX_QUEUED, QueueTray, newMessage, nowFirst, type AddedMessage, type QueueHold, type QueuedMessage } from "./MessageQueue";
import { SearchDepthButton } from "./SearchDepth";
import { DeepButton, SearchModeSwitch, depthOf } from "./SearchMode";
import { SpeakButton, SpokenMark, useSpokenField } from "./DictationMark";
import { useVoice } from "@/lib/dictation";
import { mod } from "./Shortcuts";

/** Comes with the first program. */
const CodePane = dynamic(() => import("@/components/code/CodePane").then((m) => m.CodePane), { ssr: false });

const IMAGES_KEY = "gleamsuite.ai.images";

/** A token count in full, so it can be watched climbing: 7,712. */
/** "38 s", or "1 min 12 s". */
const lasted = (s: number) => (s < 60 ? `${Math.max(1, s)} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`);
const exact = (n: number) => Math.round(n).toLocaleString("en-US");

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
    <div className="text-xs text-muted">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:text-text">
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
const WEB_KEY = "gleamsuite.ai.web";
const DISCOVER_KEY = "gleamsuite.search.discover";
const DEPTH_KEY = "gleamsuite.search.depth";
const BESIDE_KEY = "gleamsuite.search.sources";
/** So wide is the page before the sources stand beside the conversation; the stylesheet says the same. */
const BESIDE_FROM = 896;

/** The same page, however its address is written. */
const plainUrl = (url: string) => url.replace(/#.*$/, "").replace(/\/$/, "");

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/**
 * Re:Search's source cards, above the answer: one per page found, the pages it read marked, rising in one after
 * another as the search comes back. Once the answer is written, the pages it cites stand out.
 */
/** Holds the answer's place while the model works: a live label and lines of light, so a long think never looks stuck. */
function AnswerComing({ label, page }: { label: string; page: boolean }) {
  return (
    <div className="gs-rise space-y-2.5" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-xs text-muted">
        <span className="relative flex size-2 shrink-0">
          <span className="absolute inset-0 animate-ping rounded-full bg-accent/60 motion-reduce:animate-none" />
          <span className="relative size-2 rounded-full bg-accent" />
        </span>
        <span key={label} className="gs-shimmer gs-md-in font-medium">{label}</span>
      </p>
      <div className="space-y-2" aria-hidden>
        {(page ? ["92%", "100%", "78%"] : ["90%", "64%"]).map((w, i) => (
          <div key={i} className="gs-skeleton h-2.5 rounded-full" style={{ width: w, animationDelay: `${i * 160}ms` }} />
        ))}
      </div>
    </div>
  );
}

function SourceCards({ results, reply, max = 6, maxFound = max }: { results: WebResult[]; reply: string; max?: number; maxFound?: number }) {
  const unique = results.filter((r, i) => results.findIndex((o) => o.url === r.url) === i);
  const usual = unique.filter((r) => !r.discovered);
  // Pages read earlier leave room for what a new search found.
  const kept = usual.filter((r) => r.kept);
  const fresh = usual.filter((r) => !r.kept);
  const main = [...kept.slice(0, Math.max(Math.floor(max / 2), max - fresh.length)), ...fresh].slice(0, max);
  const found = unique.filter((r) => r.discovered).slice(0, maxFound);
  const card = (r: WebResult, i: number, independent: boolean) => {
    const cited = !!reply && reply.includes(r.url);
    return (
      <li key={r.url} className="gs-card-in min-w-0" style={{ animationDelay: `${i * 70}ms` }}>
        <a
          href={r.url}
          target="_blank"
          rel="noreferrer noopener"
          title={r.kept ? `From your sources: ${r.title}` : r.snippet || r.title}
          className={cn(
            "group flex h-full flex-col justify-between gap-2.5 rounded-xl border p-3 transition duration-200 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md",
            "gs-tile",
            independent ? "border-dashed bg-accent/[0.04]" : "bg-surface",
            cited ? "border-accent/40" : "border-border",
          )}
        >
          <span className="line-clamp-2 text-[13px] font-medium leading-snug">{r.title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-accent/15 text-[9px] font-semibold uppercase text-accent">{host(r.url)[0]}</span>
            <span className="truncate">{host(r.url)}</span>
            {r.kept ? <Library size={12} className="ml-auto shrink-0 text-accent" aria-label="From your sources" /> : r.text && <BookOpen size={12} className="ml-auto shrink-0 text-accent" aria-label="Read in full" />}
          </span>
        </a>
      </li>
    );
  };
  return (
    <>
      {main.length > 0 && (
        <section aria-label="Sources">
          <ol className="grid grid-cols-2 gap-2 @lg:grid-cols-3">{main.map((r, i) => card(r, i, false))}</ol>
        </section>
      )}
      {found.length > 0 && (
        <section aria-label="Off the beaten path" className="gs-rise">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-accent">
              <Compass size={13} /> Off the beaten path
            </span>
            <span className="text-muted">Independent sites the big search engines didn&apos;t show</span>
          </h2>
          <ol className="grid grid-cols-2 gap-2 @lg:grid-cols-3">{found.map((r, i) => card(r, i + main.length, true))}</ol>
        </section>
      )}
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A request put in the box from elsewhere. `auto` sends it too; `typed` treats it as if the person had typed it. */
export interface Seed {
  text: string;
  auto?: boolean;
  review?: boolean;
  typed?: boolean;
  /** What comes along with a request that was handed over. */
  carried?: Carried;
}
/** Sent once, however often the panel is drawn anew. */
const sentSeeds = new WeakSet<Seed>();

/** The request in front, as a heading. On Re:Search it is that of its article: see PageTurns.tsx. */
function RequestHeading({ text, answering }: { text: string; answering: string | null }) {
  const { request, material } = splitRequest(text);
  return (
    <div className="gs-rise">
      {answering && <p className="mb-1 line-clamp-2 text-xs text-muted">Your answer to “{answering}”</p>}
      <h1 className="line-clamp-4 whitespace-pre-wrap break-words text-lg font-semibold leading-snug tracking-tight">{request || "Work handed over from Drive"}</h1>
      {material && <p className="mt-1 text-xs text-muted">With material handed over from Drive</p>}
    </div>
  );
}

/**
 * What the assistant did, as a timeline. It stays open while the assistant works, ending with what it is doing now;
 * afterwards it folds to one line, such as "Done in 0:41 · 7 steps", that opens again on a click.
 */
function StepList({
  steps, running, ended, clock, now, edit, drawing, done, page = false, children,
}: {
  steps: StepLine[];
  running: boolean;
  ended: "done" | "stopped" | "failed" | null;
  clock: string;
  /** What it is doing at this moment, when the reasoning box above does not already say so. */
  now: string | null;
  edit: string | null;
  /** What is being written is a drawing, so it is shown as one. */
  drawing: boolean;
  /** What to say once it is done, instead of how long it took. */
  done?: string;
  /** On Re:Search: a quiet line, without a box around it. */
  page?: boolean;
  /** More to read about it, under its steps. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const shown = running || open;
  const count = steps.filter((s) => s.kind === "step").length;
  const title = running ? "Working" : ended === "stopped" ? `Stopped after ${clock}` : ended === "failed" ? `Failed after ${clock}` : (done ?? `Done in ${clock}`);
  const body = steps.length > 0 || (running && !!now) || (!running && !!children);
  return (
    <div className="text-xs text-muted">
      <button
        type="button"
        aria-expanded={body ? shown : undefined}
        disabled={running || !body}
        onClick={() => setOpen((o) => !o)}
        className={page ? "rs-line" : "flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors enabled:hover:text-text disabled:cursor-default"}
      >
        {page && !running && ended === "done" ? null : running ? (
          <span className="gs-pulse size-1.5 shrink-0 rounded-full bg-accent" />
        ) : ended === "done" ? (
          <Check size={13} strokeWidth={2.5} className="gs-pop -mx-px shrink-0 text-accent" />
        ) : (
          <span className={cn("size-1.5 shrink-0 rounded-full", ended === "failed" ? "bg-danger" : "bg-muted")} />
        )}
        <span className={cn("shrink-0", !page && "font-medium text-text", page && running && "gs-shimmer")}>{title}</span>
        {(!page || running) && <span className="min-w-0 flex-1 truncate tabular-nums">{running ? clock : count ? `· ${plural(count, "step")}` : ""}</span>}
        {!running && body && (page ? <ChevronRight size={15} /> : <ChevronDown size={14} className={cn("shrink-0 transition-transform duration-200", open && "rotate-180")} />)}
      </button>
      {body && (
        <div className={cn("gs-collapse", shown && "gs-open")}>
          <div>
            <ol className="relative space-y-1.5 px-2.5 pb-2.5 pt-0.5 empty:hidden before:absolute before:top-2 before:bottom-3 before:left-[1.03rem] before:w-px before:bg-border">
              {steps.map((s, i) => (
                <li key={i} className="gs-rise relative flex gap-2.5">
                  <span className={cn("relative flex h-[1.125rem] w-3 shrink-0 items-center justify-center", page ? "bg-bg" : "bg-surface-2")}>
                    {s.kind === "retry" ? (
                      <RotateCcw size={10} strokeWidth={2.5} />
                    ) : s.kind === "note" ? (
                      <span className="size-1.5 rounded-full border border-muted" />
                    ) : (
                      <span className="size-1.5 rounded-full bg-accent/70" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1 break-words leading-[1.125rem]">
                    {s.text}
                    {s.detail && <span className="block opacity-75">{s.detail}</span>}
                  </span>
                </li>
              ))}
              {running && now && (
                <li key={`now-${now}`} className="gs-rise relative flex gap-2.5">
                  <span className={cn("relative flex h-[1.125rem] w-3 shrink-0 items-center justify-center", page ? "bg-bg" : "bg-surface-2")}>
                    <span className="gs-pulse size-2 rounded-full border-[1.5px] border-accent" />
                  </span>
                  <span className="min-w-0 flex-1 leading-[1.125rem]">
                    <span className="gs-shimmer font-medium">{now}</span>
                    {edit && drawing && <LiveDrawing text={edit} />}
                    {edit && !drawing && (
                      <pre className="gs-fade-top mt-1 max-h-28 overflow-hidden whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-2 font-sans text-[11px] leading-snug">
                        {readable(edit).slice(-600)}
                      </pre>
                    )}
                  </span>
                </li>
              )}
            </ol>
            {!running && children && <div className="space-y-2.5 px-2.5 pb-3">{children}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/** A search held back because it would send details from an attached file; it goes out only if the user says so. */
interface HeldSearch extends HeldQuery {
  answer: (choice: HeldChoice) => void;
}

/** Asks before a web search that would carry details out of an attached file, showing exactly what would be sent. */
function HeldSearchCard({ held }: { held: HeldSearch }) {
  const [picked, setPicked] = React.useState<HeldChoice | null>(null);
  const pick = (c: HeldChoice) => {
    setPicked(c);
    held.answer(c);
  };
  // The details from the file stand out in the query, so it is clear what would leave.
  const marked = held.pieces.length ? held.query.split(new RegExp(`(${held.pieces.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi")) : [held.query];
  const choices: { id: HeldChoice; label: string; hint: string }[] = [
    { id: "with", label: "Search with it", hint: `Also allows "${held.name}" in this conversation's other searches` },
    { id: "without", label: "Search without it", hint: "The assistant searches again with general words only" },
    { id: "skip", label: "Skip the search", hint: "It answers from your files and what it knows" },
  ];
  return (
    <section aria-label="Search waiting for your permission" className="gs-ask rounded-xl border border-accent/50 bg-accent/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
        <ShieldAlert size={14} /> This search uses details from "{held.name}"
      </p>
      <p className="mt-2 break-words rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[13px] leading-relaxed text-text">
        {marked.map((part, i) =>
          held.pieces.some((p) => p.toLowerCase() === part.toLowerCase()) ? (
            <mark key={i} className="rounded-[3px] bg-accent/20 px-0.5 text-text">
              {part}
            </mark>
          ) : (
            <React.Fragment key={i}>{part}</React.Fragment>
          ),
        )}
      </p>
      <p className="mt-1.5 text-xs text-muted">The highlighted parts come from the file. Searches go to this workspace's search service and on to the search engines it uses.</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {choices.map((c, i) => (
          <button
            key={c.id}
            type="button"
            disabled={picked !== null}
            onClick={() => pick(c.id)}
            style={{ animationDelay: `${140 + i * 70}ms` }}
            className={cn(
              "gs-rise flex w-full flex-col rounded-lg border bg-surface px-3 py-2 text-left text-sm leading-snug text-text",
              "transition-[background-color,border-color,opacity,transform] duration-150 active:scale-[0.99]",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              picked === c.id ? "border-accent bg-accent/10" : "border-border enabled:hover:border-accent/60 enabled:hover:bg-accent/5",
              picked !== null && picked !== c.id && "opacity-50",
            )}
          >
            <span className="font-medium">{c.label}</span>
            <span className="text-xs text-muted">{c.hint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Files that an AI outside the network wants to look into, though they are not attached; it may only if the user says so. */
interface Opening {
  files: AskedFile[];
  answer: (yes: boolean) => void;
}

function AskToOpenCard({ opening: { files, answer } }: { opening: Opening }) {
  const [picked, setPicked] = React.useState(false);
  // Still there after a while, the answer did not arrive, and can be given again.
  React.useEffect(() => {
    const again = picked ? setTimeout(() => setPicked(false), 5_000) : undefined;
    return () => clearTimeout(again);
  }, [picked]);
  const pick = (yes: boolean) => {
    setPicked(true);
    answer(yes);
  };
  return (
    <section aria-label="The AI asks to open a file" className="gs-ask rounded-xl border border-accent/50 bg-accent/5 p-3">
      <p className="flex items-start gap-1.5 text-sm font-medium text-text">
        <ShieldAlert size={16} className="mt-0.5 shrink-0 text-accent" /> <span className="min-w-0 break-words">{openQuestion(files)}</span>
      </p>
      <ul className="mt-2 max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-surface">
        {files.map((f) => (
          <li key={f.id} className="flex items-center gap-2.5 px-3 py-2 text-sm text-text">
            <KindIcon file={{ kind: f.kind as FileKind, mime: PICTURE_FILE.test(f.name) ? "image/" : "" }} size={16} />
            <span className="min-w-0">
              <span className="block break-words">{f.name}</span>
              {f.where && <span className="block truncate text-xs text-muted">{f.where}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs leading-relaxed text-muted">{openMeans(files)}</p>
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="secondary" disabled={picked} onClick={() => pick(false)}>
          Don’t allow
        </Button>
        <Button size="sm" variant="primary" disabled={picked} onClick={() => pick(true)}>
          Allow
        </Button>
      </div>
    </section>
  );
}

/** One answer or next step the person can tap: it sends itself, as if they had typed it. */
function ChoiceButton({ label, delay, picked, faded, disabled, onPick, className }: { label: string; delay: number; picked: boolean; faded: boolean; disabled: boolean; onPick: () => void; className?: string }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPick}
      style={{ animationDelay: `${delay}ms` }}
      className={cn(
        "gs-rise group flex items-start gap-2 rounded-lg border bg-surface px-3 py-2 text-left text-sm leading-snug text-text",
        "transition-[background-color,border-color,opacity,transform] duration-150 active:scale-[0.99]",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        picked ? "border-accent bg-accent/10" : "border-border enabled:hover:border-accent/60 enabled:hover:bg-accent/5",
        faded && "opacity-50",
        className,
      )}
    >
      <span className="min-w-0 flex-1 break-words">{label}</span>
      <ArrowRight
        size={14}
        className="mt-[3px] shrink-0 -translate-x-1 text-accent opacity-0 transition duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100"
      />
    </button>
  );
}

/** What the assistant offered to do next, under its reply: a tap sends it as the next request. */
function NextSteps({ items, disabled, page, onPick }: { items: string[]; disabled: boolean; page: boolean; onPick: (text: string) => void }) {
  const [picked, setPicked] = React.useState<string | null>(null);
  if (page)
    return (
      <section aria-label="Suggested next steps" className="rs-next">
        {items.map((o, i) => (
          <button key={o} type="button" className="rs-pill gs-rise" data-picked={picked === o || undefined} disabled={disabled || picked !== null} style={{ animationDelay: `${160 + i * 70}ms` }} onClick={() => (setPicked(o), onPick(o))}>
            {o}
          </button>
        ))}
      </section>
    );
  return (
    <section aria-label="Suggested next steps" className="flex flex-wrap gap-1.5">
      {items.map((o, i) => (
        <ChoiceButton
          key={o}
          label={o}
          delay={160 + i * 70}
          picked={picked === o}
          faded={picked !== null && picked !== o}
          disabled={disabled || picked !== null}
          onPick={() => {
            setPicked(o);
            onPick(o);
          }}
          className="max-w-full"
        />
      ))}
    </section>
  );
}

/** A question the assistant asked instead of guessing. Each choice is a card that sends itself; any answer can be typed. */
function QuestionCard({ text, options, onPick }: { text: string; options: string[]; onPick: (answer: string) => void }) {
  const [picked, setPicked] = React.useState<string | null>(null);
  return (
    <section aria-label="Question from the assistant" className="gs-ask rounded-xl border border-accent/50 bg-accent/5 p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
        <MessageCircleQuestionMark size={14} /> Question
      </p>
      <p className="mt-1.5 break-words text-sm leading-relaxed text-text">{text}</p>
      {options.length > 0 && (
        <div className="mt-3 flex flex-col gap-1.5">
          {options.map((o, i) => (
            <ChoiceButton
              key={o}
              label={o}
              delay={140 + i * 70}
              picked={picked === o}
              faded={picked !== null && picked !== o}
              disabled={picked !== null}
              onPick={() => {
                setPicked(o);
                onPick(o);
              }}
              className="w-full"
            />
          ))}
        </div>
      )}
      <p className="mt-2.5 text-xs text-muted">{options.length ? "Or write your own answer in the box below." : "Write your answer in the box below."}</p>
    </section>
  );
}

/** A list of changes in a card: proposed and waiting, or already applied. */
function ChangesCard({ items, applied, note, footer, calls }: { items: string[]; applied: boolean; note: string; footer?: React.ReactNode; calls?: AIToolCall[] }) {
  return (
    <section className="gs-rise overflow-hidden rounded-xl border border-border bg-surface">
      <header className="flex items-center gap-1.5 border-b border-border bg-surface-2 px-3 py-2 text-xs">
        {applied && <CircleCheck size={13} className="gs-pop shrink-0 text-accent" />}
        <span className="font-medium text-text">{applied ? `Applied ${plural(items.length, "change")}` : "Proposed changes"}</span>
        <span className="ml-auto text-right text-muted">{note}</span>
      </header>
      <ol className="divide-y divide-border">
        {items.map((item, i) => (
          <li key={i} className={cn("gs-rise flex gap-2.5 px-3 py-2 text-sm leading-snug", applied && "text-muted")}>
            <span className="mt-px flex size-[1.125rem] shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] tabular-nums text-muted">
              {applied ? <Check size={11} strokeWidth={2.5} className="text-accent" /> : i + 1}
            </span>
            <span className="min-w-0 break-words">
              {item}
              {calls?.[i]?.name === ADD_DRAWING_TOOL && <DrawingThumb svg={calls[i].arguments.svg} alt={String(calls[i].arguments.description ?? "The drawing")} />}
            </span>
          </li>
        ))}
      </ol>
      {footer && <footer className="border-t border-border px-3 py-2 empty:hidden">{footer}</footer>}
    </section>
  );
}

/**
 * What became of the changes behind an answer that was opened again. Proposals do not outlast the page, and "I saved it
 * to your Drive" is not true of one that was never applied.
 */
function Outcome({ turn, onAgain }: { turn: Pick<Turn, "proposed" | "outcome">; onAgain: () => void }) {
  const lost = turn.outcome !== "applied" && turn.outcome !== "discarded";
  return (
    <div className="gs-rise flex items-start gap-1.5 text-xs text-muted">
      {lost ? <CircleExclamationPoint size={13} className="mt-0.5 shrink-0 text-danger" /> : turn.outcome === "applied" ? <CircleCheck size={13} className="mt-0.5 shrink-0 text-accent" /> : <X size={13} className="mt-0.5 shrink-0" />}
      <div className="min-w-0">
        <p>
          {lost ? `Whatever the answer says: ${turn.proposed.length === 1 ? "this change was" : "these changes were"} only proposed and never applied.` : turn.outcome === "applied" ? "Changes made:" : "Changes you discarded:"}
          {lost && (
            <>
              {" "}
              <button type="button" onClick={onAgain} className="font-medium text-accent underline-offset-2 hover:underline">
                Do it again
              </button>
            </>
          )}
        </p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {turn.proposed.map((p, i) => (
            <li key={i} className="break-words">
              {p}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Makes the raw JSON of an edit in progress readable: escaped line breaks and quotes are shown as written. */
const readable = (json: string) => json.replace(/\\n/g, "\n").replace(/\\"/g, '"').replace(/\\t/g, "  ");

/** How far, in pixels, text fades out at an edge of the results. */
const FADE = 40;

/**
 * The message split into plain text and the files picked with @, each found by its name where it was put, so the
 * files can be drawn as pills. Names that were edited away are simply not found.
 */
function mentionParts(text: string, mentions: { id: string; name: string }[]): { text: string; file?: string }[] {
  const spans: { start: number; end: number; id: string }[] = [];
  for (const m of mentions) {
    let from = 0;
    for (;;) {
      const at = text.indexOf(m.name, from);
      if (at < 0) break;
      const end = at + m.name.length;
      if (!spans.some((x) => at < x.end && end > x.start)) {
        spans.push({ start: at, end, id: m.id });
        break;
      }
      from = at + 1;
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const out: { text: string; file?: string }[] = [];
  let i = 0;
  for (const x of spans) {
    if (x.start > i) out.push({ text: text.slice(i, x.start) });
    out.push({ text: text.slice(x.start, x.end), file: x.id });
    i = x.end;
  }
  if (i < text.length) out.push({ text: text.slice(i) });
  return out;
}

/** The text box's own spacing and type, copied onto the layer behind it so the two line up letter for letter. */
const PILL_LOOK = "gs-mention-pill rounded-[5px] text-accent";
const MIRRORED = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "tabSize"] as const;

/** How many files the @ list offers at once. */
const MENTION_ROWS = 6;
/** What @ and the paperclip offer: a file, or a subject from Research. */
type Pickable = { file: FileMeta } | { research: ResearchInfo };
/** Whether a name has every word of what was typed, as far as it was typed. */
const matches = (name: string, typed: string) => typed.toLowerCase().split(/\s+/).every((w) => name.toLowerCase().includes(w));

/** Lets the user pick other Drive files to give the assistant as reference material. */
function ReferencePicker({ exclude, without, chosen, onPick, onBring, onClose }: {
  exclude: string;
  /** The conversation's own research, which goes along anyway. */
  without?: string | null;
  chosen: string[];
  onPick: (file: FileMeta) => void;
  onBring: (research: ResearchInfo) => void;
  onClose: () => void;
}) {
  const [research, setResearch] = React.useState<ResearchInfo[]>([]);
  React.useEffect(() => {
    listResearch().then((r) => setResearch(inOrder(r.research)), () => {});
  }, []);
  const [q, setQ] = React.useState("");
  const field = React.useRef<HTMLInputElement>(null);
  const { voice } = useVoice();
  const spoken = useSpokenField(field, { whole: true });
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
  const subjects = research.filter((r) => r.id !== without && matches(r.title, q.trim())).slice(0, q.trim() ? 8 : 4);
  const row = "flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-surface-2 disabled:opacity-60";
  return (
    <Dialog open onClose={onClose} title="Attach files as reference" footer={<Button onClick={onClose}>Done</Button>}>
      <div {...spoken.boxProps} className="gs-speakable rounded-md">
        <Input ref={field} autoFocus placeholder="Search your Drive and your research" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search files" style={voice ? { paddingRight: 76 } : undefined} />
        {voice && (
          <div className="absolute inset-y-0 right-0.5 flex items-center">
            <SpeakButton spoken={spoken} label="Say what to search for" />
          </div>
        )}
        <SpokenMark spoken={spoken} />
      </div>
      {subjects.length > 0 && (
        <>
          <p className="mt-3 text-xs text-muted">Research. Its answers and the parts of its sources that fit go along.</p>
          <ul className="mt-1 max-h-40 overflow-y-auto">
            {subjects.map((r) => (
              <li key={r.id}>
                <button type="button" disabled={chosen.includes(r.id)} onClick={() => onBring(r)} className={row}>
                  <BookOpenText size={16} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate">{r.title}</span>
                  <span className="shrink-0 text-xs text-muted">{chosen.includes(r.id) ? "Attached" : plural(r.sources, "source")}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-3 text-xs text-muted">{q.trim() ? "Files found" : "Recently opened"}. A folder stands for the files directly inside it.</p>
      <ul className="mt-1 max-h-72 overflow-y-auto">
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
                className={row}
              >
                <KindIcon file={f} size={16} />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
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
  /** A conversation is going: something was asked, or one was reopened. */
  talking: boolean;
  /** Something is written in the box that was not sent. */
  draft: boolean;
  /** Waiting for room in the server's context pool before the first step. */
  waiting: boolean;
  /** Tokens per second: live while a step streams, then the run's average. */
  rate: number | null;
  /** Tokens the conversation fills now, and the model's context size when known. */
  used: number;
  window: number | null;
  /** The latest line of the model's reasoning. */
  thought: string;
  /** The question the assistant is waiting on, with its suggested answers. */
  ask: { text: string; options: string[] } | null;
  /** What was asked in the current or last request. */
  request: string;
  /** Why the staged changes wait although auto-apply is on. */
  held: AIHeldReason | null;
  /** Messages waiting their turn: the assistant is not finished while there are any. */
  queued: number;
}

/** Ways to work the panel from outside it: the task list stops a run or answers a question with these. */
export interface PanelControls {
  stop: () => void;
  /** Sends a message as if it was typed: the answer to the assistant's question, or a new request. */
  send: (text: string) => void;
  /** The research that was brought into the conversation, to go with what is made from it. */
  brought: () => { id: string; title: string }[];
}

/** How a question goes to a conversation of its own: with its own sources or all of them as a copy, or moved there. */
export type Branch = "own" | "all" | "move";

/** How the panel takes part in background tasks: it waits for room before it starts, and saves as it goes. */
export interface PanelJob {
  /** Before a request's first step. Resolves when the request may run; rejects (as an abort) when it was stopped. */
  gate: (info: { request: string; reserve: number; signal: AbortSignal; resume: boolean }) => Promise<void>;
  save: (snapshot: JobSnapshot) => void;
  /** The proposed changes were made, one line for each. */
  applied: (items: string[]) => void;
  /** The server works on the request instead, as a run of its own that is listed as `job`. */
  follows?: (run: string, job: string, title: string) => void;
}

/** What is needed around the panel for requests that the server works on. Kinds of files it cannot work in have none of it. */
export interface ServerSide {
  folderId: string | null;
  /** What the task list calls a request asked now. */
  title: string;
  /** A run to show and go on with: one from before this page was opened, or from another device. */
  follow: string | null;
  /** On screen, where opening a file or going on in one makes sense. */
  shown: () => boolean;
  effect: (effect: RunEffect) => void;
  /** The changes were made on the server. */
  applied: (file: NonNullable<RunState["settled"]>["file"]) => void;
  handoffs: (list: Handoff[]) => void;
  /** Work that the assistants of files took over, on the server too. */
  handed?: (runs: FileRun[]) => void;
  /** The file whose assistant this is. */
  file?: {
    id: string;
    here: () => FilePlace | undefined;
    /** Resolves once the server has everything that was changed here. */
    arrived: () => Promise<void>;
    /** Opened from the app on the phone, whose requests always run on the server. */
    inApp: () => boolean;
  };
}

/** A run that the server works on, as a panel follows it. */
interface Remote {
  /** Null until the server has the request. */
  id: string | null;
  /** The request was typed here, so it comes back to the box when it is stopped or fails. */
  mine: boolean;
  watch: AbortController;
  state: RunState | null;
  working: boolean;
  /** Stop was pressed before the server had the request. */
  stop: boolean;
  /** Its changes were seen waiting: working again, it makes them. */
  reviewed: boolean;
  /** The words that its changes put into files, kept to check them once they are made. */
  goesIn: string;
  /** What was read and shown earlier in this conversation. */
  before: { evidence: FactSource[]; links: string };
  /** Messages of the queue that the server has not heard of yet, and the line they are told in. */
  unsent: Set<string>;
  line: Promise<unknown>;
  town: string | null;
  handing: boolean;
}
const VIEW_KEYS = Object.keys(EMPTY_VIEW) as (keyof RunView)[];

/** Side panel that runs module-specific AI tasks and hands the result back to the editor. */
export function AIPanel({
  collab, config, onClose, seed, onStatus, controls, next, layout = "panel", job, restore, undo, keeper: given, start, onNew, onBranch, saving, kind, server, focus = 0,
}: {
  /** When the person asked to write here, as a time. */
  focus?: number;
  /** Set where the server can work on requests by itself. */
  server?: ServerSide;
  /** Saves this conversation in Research; null keeps nothing. A file's assistant has one of its own. */
  keeper?: Keeper | null;
  /** Research opened again: its conversation so far, and what was marked while checking it. */
  start?: { turns: Turn[]; checks: ReadonlyMap<string, Verdict> } | null;
  /** Starts another conversation beside this one, where there can be several. */
  onNew?: () => void;
  /** Goes on from one question in a conversation of its own. */
  onBranch?: (key: string, how: Branch) => Promise<void>;
  /** Before the first question: whether this one is kept, and the choice not to. */
  saving?: { on: boolean; choose: (on: boolean) => void } | null;
  /** On the search page: a quick question, which wants only its answer, or research with all that goes with it. */
  kind?: { quick: boolean; choose: (quick: boolean) => Promise<boolean> } | null;
  /** Takes part in background tasks: waits for room in the pool and saves for Resume. */
  job?: PanelJob;
  /** A saved task to show again, and carry on with when it stopped mid-way. `key` changes for each restore. */
  restore?: { key: number; snapshot: JobSnapshot } | null;
  /** "page" draws the assistant as Re:Search: a full page with the search box in front, researching on the web. */
  layout?: "panel" | "page";
  /** Told about every change of the run's state. */
  onStatus?: (status: PanelStatus) => void;
  /** Takes back the changes just applied, where the editor has no Undo of its own: Drive. */
  undo?: React.ReactNode;
  /** Filled with a way to stop the run from outside the panel. */
  controls?: React.RefObject<PanelControls | null>;
  collab: Pick<Collab, "fileId" | "readOnly">;
  config: AIConfig;
  onClose: () => void;
  /** A request filled in by another part of the editor. With `auto` it is sent at once and its changes are applied. */
  seed?: Seed | null;
  /** A file the Drive assistant handed more work to, after this one: offered once this run is done. */
  next?: { name: string; go: () => void; label?: string } | null;
}) {
  const toast = useToast();
  const page = layout === "page";
  const tasks = React.useMemo(() => tasksFor(config.module), [config.module]);
  const agent = collab.readOnly ? undefined : config.agent;
  /** The research at hand: what the file was made from, and what the person brought in. */
  const brought = useBrought(collab.fileId, given, (checks) => setVerdicts((now) => new Map([...checks, ...now])));
  const { keeper } = brought;
  /** What a file's assistant looked up is kept; what it was asked about the file itself is not research. */
  const ofFile = !!keeper?.fileId;
  const [task, setTask] = React.useState<AITaskDef>(tasks[0]!);
  /** "agent" = the assistant that proposes edits; otherwise one of the single-answer tasks. */
  const [picked, setMode] = React.useState<"agent" | "task" | null>(null);
  // Until the person picks: the assistant, as soon as the file is ready for it. The panel may be open before that.
  const mode = picked ?? (agent ? "agent" : "task");
  /** What the assistant did on the way, shown as a timeline. */
  const [activity, setActivity] = React.useState<StepLine[]>([]);
  /** What the AI service only got as labels, in the request that is shown. */
  const [hid, setHid] = React.useState<RunView["hid"]>([]);
  /** Warnings and failures, shown after the reply. */
  const [notices, setNotices] = React.useState<Notice[]>([]);
  /** The request being worked on, and the question it answers when it is an answer. */
  /** The request on screen, and how many finished ones came before it. */
  const [asked, setAsked] = React.useState<{ text: string; answering: string | null; before: number } | null>(null);
  /** Changes applied or thrown away from this run, so the outcome stays in view. */
  const [settled, setSettled] = React.useState<{ kind: "applied" | "discarded"; items: string[]; /** What went into the file. */ text?: string } | null>(null);
  const [staged, setStaged] = React.useState<{ call: AIToolCall; summary: string }[]>([]);
  const [instruction, setInstruction] = React.useState("");
  const form = React.useRef<HTMLFormElement>(null);
  /**
   * The next request was handed over rather than typed: "apply" carries it out in one go without asking;
   * "review" (from the Drive assistant) still waits for approval.
   */
  const handoff = React.useRef<"apply" | "review" | null>(null);
  const carrying = React.useRef<Carried | undefined>(undefined);
  const busy = React.useRef(false);
  const seeded = React.useRef<typeof seed>(null);
  React.useEffect(() => {
    if (!seed || sentSeeds.has(seed)) return;
    // Text that only waits in the box is put there once: whatever the person makes of it stays.
    if (!seed.auto && seeded.current === seed) return;
    seeded.current = seed;
    if (agent) setMode("agent");
    setInstruction(seed.text);
    if (!seed.auto || !agent || busy.current) return;
    // A request handed over from Drive starts at once but still waits for approval; one sent with a button counts as typed.
    handoff.current = seed.typed ? null : seed.review ? "review" : "apply";
    carrying.current = seed.carried;
    const timer = setTimeout(() => {
      if (seed.typed) sentSeeds.add(seed);
      form.current?.requestSubmit();
    }, 50);
    return () => clearTimeout(timer);
  }, [seed, agent]);
  const [output, setOutput] = React.useState("");
  const [running, setRunning] = React.useState(false);
  /** Waiting for room in the server's context pool. */
  const [waiting, setWaiting] = React.useState(false);
  const [sendImages, setSendImages] = React.useState(true);
  React.useEffect(() => {
    if (focus) box.current?.focus({ preventScroll: true });
  }, [focus]);
  /** What the model is doing right now, so a long step never looks frozen. */
  /** How fast the model writes, in tokens per second: live while a step streams, then the run's average. */
  const [rate, setRate] = React.useState<number | null>(null);
  const [live, setLive] = React.useState<{ step: number; thinking: string; edit: { name: string; text: string } | null } | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  /** Parts of the request the model said it cannot do. */
  const [cannot, setCannot] = React.useState<string[]>([]);
  const [preview, setPreview] = React.useState<React.ReactNode | null>(null);
  /** The conversation so far, so "make it shorter" or "undo that idea" can refer back. */
  const [turns, setTurns] = React.useState<Turn[]>([]);
  /** A question the assistant asked instead of guessing; the next message answers it. */
  const [question, setQuestion] = React.useState<{ text: string; options: string[] } | null>(null);
  /** What the assistant offered to do next, as buttons under its reply. */
  const [nextSteps, setNextSteps] = React.useState<string[]>([]);
  /** The request for next steps after a reply, stopped when anything new starts. */
  const nextAsk = React.useRef<AbortController | null>(null);
  /**
   * Messages written while the assistant works. They run one after another as requests of their own; one sent "now"
   * goes into the running work at its next step. The ref is what a run reads between renders.
   */
  const [queue, setQueue] = React.useState<QueuedMessage[]>([]);
  const queueRef = React.useRef<QueuedMessage[]>([]);
  const changeQueue = (fn: (q: QueuedMessage[]) => QueuedMessage[]) => {
    queueRef.current = fn(queueRef.current);
    setQueue(queueRef.current);
  };
  const [added, setAdded] = React.useState<AddedMessage[]>([]);
  const addedRef = React.useRef<AddedMessage[]>([]);
  const changeAdded = (fn: (a: AddedMessage[]) => AddedMessage[]) => {
    addedRef.current = fn(addedRef.current);
    setAdded(addedRef.current);
  };
  /** The last request was stopped or failed: what waits behind it does not start by itself. */
  const [paused, setPaused] = React.useState(false);
  /** What the current task last saved, so a change of the queue alone is saved too. */
  const lastSaved = React.useRef<JobSnapshot | null>(null);
  /** The mark of the file that the proposed changes count slides or paragraphs in. */
  const madeFor = React.useRef("");
  /** Changes must land in the file they were made for: loaded anew, it may have been edited in the meantime. */
  const onSameFile = () => {
    const agent = config.agent;
    if (!agent?.basis || agent.basis() === madeFor.current) return;
    // Saved before marks were kept: the file as it is now is the best there is to go by.
    if (!madeFor.current) return void agent.getInput();
    if (agent.resume?.(madeFor.current)) return;
    throw new Error("The file was edited after these changes were proposed, so they could land in the wrong place. Discard them and ask again.");
  };
  const saveJob = (asked: JobSnapshot) => {
    const snapshot: JobSnapshot = {
      ...asked,
      ...(keeper?.id ? { research: { id: keeper.id, title: keeper.title || "Research" } } : {}),
      ...(brought.now.current.length ? { brought: brought.now.current } : {}),
    };
    lastSaved.current = snapshot;
    job?.save(snapshot);
  };
  /** The request the server works on, or worked on last; null for one that ran here. */
  const remote = React.useRef<Remote | null>(null);
  /** The server makes the changes that were agreed to. */
  const [making, setMaking] = React.useState(false);
  /** Passes a change of the queue on, one after another. What a run that just ended does not take stays here, and is asked next. */
  const tellQueue = (word: RunWord) => {
    const r = remote.current;
    if (!r) return;
    r.line = r.line.then(async () => {
      if (!r.id) return;
      try {
        await tellRun(r.id, word);
        if (word.say === "message") r.unsent.delete(word.id);
      } catch {
        /* it stays in this panel's queue */
      }
    });
  };
  const sentNow = React.useRef(() => {});
  const enqueue = (text: string, now: boolean) => {
    if (!text.trim()) return;
    if (queueRef.current.length >= MAX_QUEUED) return toast(`Up to ${MAX_QUEUED} messages can wait`, "error");
    const message = newMessage(text, now);
    remote.current?.unsent.add(message.id);
    changeQueue((q) => nowFirst([...q, message]));
    tellQueue({ say: "message", id: message.id, text, now, refs: refIds });
    sentNow.current();
    setInstruction("");
    setMention(null);
  };
  const [autoApply, setAutoApply] = React.useState(false);
  /** Why the last run's changes wait although auto-apply is on. */
  const [waitsWhy, setWaitsWhy] = React.useState<AIHeldReason | null>(null);
  /** The person lets the assistant search the web; only offered when an admin connected a search service. */
  const [webOn, setWebOn] = React.useState(false);
  /** Discover on Re:Search: also ask independent engines, for the sites big search engines tend to miss. Kept in this browser. */
  const [discoverOn, setDiscoverOn] = React.useState(false);
  /** How far a request may research, kept in this browser; what that allows is sized to the model's context. */
  const [depth, setDepth] = React.useState<SearchDepth>(DEFAULT_SEARCH_DEPTH);
  const quickly = page && !!kind?.quick;
  const studying = page && !quickly;
  /** In a topic, one question at a time may be a quick one. */
  const [fast, setFast] = React.useState(false);
  const brief = quickly || (page && fast);
  /** The run after which a quick question was made research, for a word about it. */
  const [promoted, setPromoted] = React.useState<number | null>(null);
  /** The topic as it is saved: its sources stand beside the conversation, or open over it. */
  const topic = useSavedResearch(studying ? (keeper?.id ?? null) : null);
  const { home, openResearch } = useAssistant();
  const [sourcesOpen, setSourcesOpen] = React.useState(false);
  /** The sources stand beside the conversation, where there is room. Kept in this browser. */
  const [beside, setBeside] = React.useState(false);
  React.useEffect(() => {
    try {
      setBeside(page && localStorage.getItem(BESIDE_KEY) === "1");
    } catch {
      // Not kept: they come when they are asked for.
    }
  }, [page]);
  const [source, setSource] = React.useState<{ id: string } | null>(null);
  const wide = React.useRef<HTMLDivElement>(null);
  const showSources = (on: boolean, id?: string) => {
    setSource(id ? { id } : null);
    if ((wide.current?.clientWidth ?? 0) < BESIDE_FROM) return setSourcesOpen(on);
    setBeside(on);
    try {
      localStorage.setItem(BESIDE_KEY, on ? "1" : "0");
    } catch {
      // It still applies to this visit.
    }
  };
  const chooseDepth = (d: SearchDepth) => {
    setDepth(d);
    try {
      localStorage.setItem(DEPTH_KEY, d);
    } catch {
      // Not kept, but it still applies to this visit.
    }
  };
  React.useEffect(() => {
    try {
      setDiscoverOn(localStorage.getItem(DISCOVER_KEY) === "1");
      const kept = localStorage.getItem(DEPTH_KEY);
      if (SEARCH_DEPTHS.some((d) => d.id === kept)) setDepth(kept as SearchDepth);
    } catch {
      // Storage is off: Discover starts off.
    }
  }, []);
  const toggleDiscover = () =>
    setDiscoverOn((on) => {
      try {
        localStorage.setItem(DISCOVER_KEY, on ? "0" : "1");
      } catch {
        // Not kept, but it still applies to this visit.
      }
      return !on;
    });
  /** What this run found on the web, so the reply's sources can be shown, and whether it searched at all. */
  const [found, setFound] = React.useState<WebResult[]>([]);
  /** The texts read in this conversation, for checking answers against them. */
  const [readSoFar, setEvidence] = React.useState<FactSource[]>([]);
  /** What the last request was given of a conversation too long to go along whole; null when all of it did. */
  const [workedFrom, setWorkedFrom] = React.useState<Given | null>(null);
  const [closedHints, setClosedHints] = React.useState<ReadonlySet<string>>(new Set());
  /** The person came back to a file's conversation after a day or more. */
  const [away, setAway] = React.useState(false);
  /** An answer about what was changed, or about what the file says, is checked against the file too. Any other is not: what stands in the file may be wrong itself. */
  const [aboutFile, setAboutFile] = React.useState<FactSource | null>(null);
  /** Every address the model was shown: in the file, in what was asked, and in what its tools brought back. */
  const [shownLinks, setShownLinks] = React.useState("");
  const evidence = React.useMemo(() => {
    const read = aboutFile ? [...readSoFar, aboutFile] : readSoFar;
    // An answer may repeat what the person asked, or the name of a file it proposes. That is no claim; what the model said before proves nothing.
    const named = newFileNames([...turns.flatMap((t) => t.proposed), ...staged.map((s) => s.summary), ...(settled?.items ?? [])]);
    const own = read.length ? [...turns.map((t) => splitRequest(t.ask).request), asked?.text ?? "", ...named, shownLinks].filter(Boolean).join("\n\n") : "";
    return own ? [...read, { title: "What you asked in this conversation", text: own, own: true }] : read;
  }, [readSoFar, aboutFile, turns, asked, shownLinks, staged, settled]);
  /** The answer on screen has no source behind it: the app says so. */
  const [bare, setBare] = React.useState<Turn["bare"] | null>(null);
  /** The attached files the answer on screen had. */
  const [answeredFrom, setAnsweredFrom] = React.useState<string[]>([]);
  /** The answer whose facts are being checked. */
  const [checking, setChecking] = React.useState<string | null>(null);
  /** The check of the whole conversation, as Research shows it. */
  const [checkingAll, setCheckingAll] = React.useState(false);
  /** What the person said about sentences they checked, by the sentence. */
  const [verdicts, setVerdicts] = React.useState<ReadonlyMap<string, Verdict>>(new Map());
  // The same research may be checked on its own page while this conversation is open.
  const heard = React.useRef<string[]>([]);
  heard.current = [...(keeper?.id ? [keeper.id] : []), ...brought.list.map((b) => b.id)];
  React.useEffect(() => {
    const take = (e: Event) => {
      const { id, text, verdict } = (e as CustomEvent<Checked>).detail;
      if (!heard.current.includes(id)) return;
      setVerdicts((now) => {
        const next = new Map(now);
        next.delete(text);
        if (verdict) next.set(text, verdict);
        return next;
      });
    };
    window.addEventListener(RESEARCH_CHECKED, take);
    return () => window.removeEventListener(RESEARCH_CHECKED, take);
  }, []);
  const [media, setMedia] = React.useState<WebMedia[]>([]);
  const lead = media.some((m) => m.lead);
  const [searched, setSearched] = React.useState(false);
  const [looking, setLooking] = React.useState(false);
  /** A search on its way, so the live line can say so; `deep` when it also reads the top pages. */
  const [searching, setSearching] = React.useState<{ deep: boolean; map?: boolean } | null>(null);
  /** Re:Search's recent searches, kept in this browser; which one this conversation is; and whether it was reopened from the list. */
  const [recent, setRecent] = React.useState<RecentSearch[]>([]);
  const searchId = React.useRef<string | null>(null);
  const [reopened, setReopened] = React.useState(false);
  React.useEffect(() => {
    if (page) setRecent(readRecent());
  }, [page]);
  /** Other Drive files attached as reference material: the ids the user picked, and what each stands for. */
  const [refIds, setRefIds] = React.useState<string[]>([]);
  const [refInfos, setRefInfos] = React.useState<AIReferences>(NOTHING_ATTACHED);
  const refInfo = refInfos.files;
  const refIdsRef = React.useRef(refIds);
  refIdsRef.current = refIds;
  const refInfoRef = React.useRef(refInfo);
  refInfoRef.current = refInfo;
  /** Files that are mostly text, whose scanned pages the user wants read as well. */
  const [alsoScans, setAlsoScans] = React.useState<string[]>([]);
  /** Goes up when a scan is finished, to hear anew what is sent of the files. */
  const [refRound, setRefRound] = React.useState(0);
  /** A request waiting for scans to be read, and whether the user would rather have an answer now. */
  const [scanning, setScanning] = React.useState<{ total: number; done: number; left?: number } | null>(null);
  const enoughScans = React.useRef(false);
  /** The request had text from a scan to go by. */
  const [fromScan, setFromScan] = React.useState(false);
  const [picking, setPicking] = React.useState(false);
  /** Typing @ offers files to attach, narrowed by what follows it. */
  const [mention, setMention] = React.useState<{ at: number; q: string } | null>(null);
  const [mentionFiles, setMentionFiles] = React.useState<Pickable[] | null>(null);
  const [mentionRow, setMentionRow] = React.useState(0);
  const box = React.useRef<HTMLTextAreaElement | null>(null);
  /** A search waiting for the user's permission, and the attached files the user allowed in searches this conversation. */
  const [held, setHeld] = React.useState<HeldSearch | null>(null);
  /** Files that wait for the same, and those that the user let it open in this conversation. */
  const [opening, setOpening] = React.useState<Opening | null>(null);
  const opens = React.useRef(new Set<string>());
  /** Places on a map for the answer, and a request about what is near waiting to hear where the person is. */
  const [map, setMap] = React.useState<MapView | null>(null);
  const [where, setWhere] = React.useState<{ what: string; exact: boolean; problem?: string; answer: (a: WhereAnswer) => void } | null>(null);
  const allowedInSearch = React.useRef(new Set<string>());
  /** Files picked with @, drawn as pills in the message for as long as their name is in it. */
  const [mentions, setMentions] = React.useState<{ id: string; name: string }[]>([]);
  const mirror = React.useRef<HTMLDivElement | null>(null);
  // A sent message clears the box; its files stay attached for the follow-ups.
  React.useEffect(() => {
    if (!instruction) setMentions([]);
  }, [instruction]);
  // A file taken off with its chip's ✕ is no longer a pill either.
  React.useEffect(() => {
    const there = (m: { id: string }) => refIds.includes(m.id) || brought.now.current.some((b) => b.id === m.id);
    setMentions((ms) => (ms.every(there) ? ms : ms.filter(there)));
  }, [refIds, brought.list, brought.now]);
  const pills = mentions.length > 0 && mentionParts(instruction, mentions).some((p) => p.file);
  /** The layer that draws the pills lies exactly over the text box: the same size, scrolled as far. */
  const alignPills = () => {
    const [ta, layer] = [box.current, mirror.current];
    if (!ta || !layer) return;
    const cs = getComputedStyle(ta);
    for (const k of MIRRORED) layer.style[k] = cs[k];
    // The text box's scroll bar, when it has one, narrows its text.
    layer.style.width = `${ta.clientWidth}px`;
    layer.style.height = `${ta.clientHeight}px`;
    layer.scrollTop = ta.scrollTop;
  };
  // A narrower panel breaks the text into other lines.
  React.useEffect(() => {
    const ta = box.current;
    if (!pills || !ta) return;
    const watch = new ResizeObserver(alignPills);
    watch.observe(ta);
    return () => watch.disconnect();
  }, [pills]);
  React.useLayoutEffect(() => {
    if (pills) alignPills();
  });
  const mentionQuery = mention?.q.trim() ?? null;
  React.useEffect(() => {
    if (mentionQuery === null) return setMentionFiles(null);
    let live = true;
    const timer = setTimeout(
      () => {
        void Promise.all([
          api<{ files: FileMeta[] }>(mentionQuery ? `/files?q=${encodeURIComponent(mentionQuery)}` : "/files?view=recent").then((r) => r.files, () => []),
          listResearch().then((r) => r.research, () => []),
        ]).then(([all, research]) => {
          if (!live) return;
          const q = mentionQuery.toLowerCase();
          const files = namedFirst(all.filter((f) => f.id !== collab.fileId), q);
          const subjects = inOrder(research.filter((r) => r.id !== keeper?.id && matches(r.title, q))).slice(0, q ? MENTION_ROWS - 1 : 3);
          setMentionFiles([
            ...subjects.map((research) => ({ research })),
            ...files.map((file) => ({ file })),
          ].slice(0, MENTION_ROWS + Math.min(subjects.length, 2)));
          setMentionRow(0);
        });
      },
      mentionQuery ? 150 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [mentionQuery, collab.fileId, keeper]);
  const attach = (f: FileMeta) => {
    if (refIds.includes(f.id)) return;
    if (refIds.length >= MAX_ATTACHED) return toast(`Up to ${MAX_ATTACHED} files or folders can be attached`, "error");
    setRefIds((ids) => (ids.includes(f.id) ? ids : [...ids, f.id]));
  };
  const bring = (r: ResearchInfo) => {
    if (brought.add(r) === "full") toast(`Up to ${MAX_BROUGHT} subjects can go along`, "error");
  };
  /** Taken off the list at once; the server then says what is sent of the files that are left. */
  const detach = (ids: string[], gone: { file: string } | { folder: string }) => {
    setRefIds(ids);
    const left = shownWithout(refInfos, gone, ids);
    dropScans(refInfo.filter((f) => !left.files.some((o) => o.id === f.id)));
    setRefInfos((now) => shownWithout(now, gone, ids));
  };
  /** Scans of files that were taken off are not read any further. */
  const dropScans = (files: AIReferenceInfo[]) => {
    const ids = files.filter(unfinished).map((f) => f.id);
    if (ids.length) readScans(ids, { stop: true }).catch(() => {});
    setAlsoScans((now) => now.filter((id) => !files.some((f) => f.id === id)));
  };
  /** Puts the file's name where "@…" was typed, as plain words, and attaches the file. */
  const pickMention = (row: Pickable) => {
    if (!mention) return;
    const f = "research" in row ? { id: row.research.id, name: row.research.title } : row.file;
    const end = mention.at + 1 + mention.q.length;
    const rest = instruction.slice(end);
    const name = `${f.name}${/^\s/.test(rest) ? "" : " "}`;
    setInstruction(instruction.slice(0, mention.at) + name + rest);
    setMention(null);
    if ("research" in row) bring(row.research);
    else attach(row.file);
    setMentions((ms) => (ms.some((m) => m.id === f.id) ? ms : [...ms, { id: f.id, name: f.name }]));
    const caret = mention.at + name.length;
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(caret, caret);
    });
  };
  React.useEffect(() => {
    if (!refIds.length) return setRefInfos(NOTHING_ATTACHED);
    let live = true;
    api<AIReferences>("/ai/references", { body: { ids: refIds } })
      .then((r) => {
        if (!live) return;
        setRefInfos(r);
        if (!r.gone.length) return;
        setRefIds((ids) => ids.filter((id) => !r.gone.includes(id)));
        toast(`${plural(r.gone.length, "attached file")} ${r.gone.length === 1 ? "was" : "were"} deleted or ${r.gone.length === 1 ? "is" : "are"} no longer shared with you, so ${r.gone.length === 1 ? "it was" : "they were"} taken off`);
      })
      .catch((err) => live && toast(errorMessage(err), "error"));
    return () => {
      live = false;
    };
  }, [refIds, refRound, toast]);
  // Once a file was looked through, its label says what goes of it.
  React.useEffect(() => {
    const again = () => setRefRound((n) => n + 1);
    window.addEventListener("gs:looked", again);
    return () => window.removeEventListener("gs:looked", again);
  }, []);
  /** Has the scans among the attached files read as soon as they are attached, and shows how far it is on their labels. */
  const scans = refInfo.filter((f) => !f.held && unfinished(f) && (f.scan!.whole || alsoScans.includes(f.id))).map((f) => f.id).join(" ");
  React.useEffect(() => {
    if (!scans) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const look = async () => {
      try {
        const files = await readScans(scans.split(" "), { again: first });
        first = false;
        if (!live) return;
        const now = new Map(files.map((f) => [f.id, f.scan]));
        setRefInfos((r) => ({ ...r, files: r.files.map((f) => (now.get(f.id) ? { ...f, scan: now.get(f.id)! } : f)) }));
        if (files.some((f) => f.scan?.state === "done")) setRefRound((n) => n + 1);
      } catch {
        /* the next time may do */
      }
      if (live) timer = setTimeout(look, SCAN_POLL);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scans]);
  /** Reads what is left of a file's scanned pages: those between its text, or the rest after something went wrong. */
  const readRest = (f: AIReferenceInfo) => {
    // With the anonymizer on they are looked through before they go.
    if (status?.anonymizer?.on) return void lookThrough([{ id: f.id, name: f.name, rest: true }]);
    setAlsoScans((now) => [...new Set([...now, f.id])]);
    setRefInfos((r) => ({ ...r, files: r.files.map((o) => (o.id === f.id && o.scan ? { ...o, scan: { ...o.scan, problem: undefined, state: "waiting" } } : o)) }));
  };
  /** Spoken words land in the box first, so they can be checked and corrected before anything runs. */
  const spoken = useSpokenField(box, { dress: (text) => mentionParts(text, mentions).map((p) => ({ text: p.text, look: p.file && PILL_LOOK })) });
  /** Its last words are still on their way. */
  const writing = spoken.state === "busy" || spoken.state === "summing";
  const settle = (outcome: Turn["outcome"]) => setTurns((t) => (t.length ? [...t.slice(0, -1), { ...t[t.length - 1]!, outcome }] : t));

  /** How the last assistant run ended; the closing line is written from this, not from the model's own claim. */
  const [ended, setEnded] = React.useState<"done" | "stopped" | "failed" | null>(null);
  /** When a run of the server's began, which may be long before it is watched here. */
  const startedAt = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (!running) return;
    const started = startedAt.current ?? Date.now();
    const tick = () => setElapsed(Math.floor((Date.now() - started) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [running]);
  React.useEffect(() => {
    if (localStorage.getItem(IMAGES_KEY) === "off") setSendImages(false);
    if (localStorage.getItem(AUTO_KEY) === "on") setAutoApply(true);
    if (localStorage.getItem(WEB_KEY) === "on") setWebOn(true);
  }, []);
  const status = useAIStatus();
  // Each finished request, and what came of the last one, is saved in Research.
  React.useEffect(() => {
    // What the server works on, it also saves.
    if (remote.current) return;
    const kept = keeper?.fileId ? turns.filter((t) => t.from?.length || t.seen?.length || t.sources?.length) : turns;
    if (kept.length && (page || keeper?.id)) keeper?.sync(kept);
  }, [page, turns, keeper]);
  // A file stays open for days. Whoever comes back to it may well want something else than when they left.
  React.useEffect(() => {
    setAway(false);
    if (page || !turns.length) return;
    const since = Date.now();
    const look = () => document.visibilityState === "visible" && Date.now() - since > 20 * 3_600_000 && setAway(true);
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [page, turns]);
  // Where no research is kept, each finished request on Re:Search updates the conversation in this browser's list.
  const inBrowser = page && !!status && !status.research;
  React.useEffect(() => {
    if (!inBrowser || !turns.length) return;
    searchId.current ??= `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    setRecent(saveRecent({ id: searchId.current, title: splitRequest(turns[0]!.ask).request, at: Date.now(), turns }));
  }, [inBrowser, turns]);
  /** Tokens the conversation filled as of the last model turn. */
  const [used, setUsed] = React.useState(0);
  /** While a run streams: what it has used so far, estimated from what was sent and what the model has written. */
  const [liveUsed, setLiveUsed] = React.useState<number | null>(null);
  const [compacted, setCompacted] = React.useState<RunView["compacted"]>(null);
  const compactedRef = React.useRef(compacted);
  const abort = React.useRef<AbortController | null>(null);
  /** Counts runs, so each run's parts start fresh: folded, unpicked. */
  const [runId, setRunId] = React.useState(0);
  /**
   * The results scroll along as a run adds to them, and on through the end of the reply to the question or changes
   * below it. Scrolling up, or clicking anything in them, lets go until the next request.
   */
  const feed = React.useRef<HTMLDivElement>(null);
  /** On Re:Search the feed is not there before the first request, so what watches it starts when it comes. */
  const [feedThere, setFeedThere] = React.useState<HTMLDivElement | null>(null);
  const feedRef = React.useCallback((el: HTMLDivElement | null) => {
    feed.current = el;
    setFeedThere(el);
  }, []);
  /**
   * Text fades out where it runs past either edge of the results, with a soft shadow there, as in Gemini. Both grow
   * with how far there is to scroll, up to FADE pixels, so they ease in rather than switching on.
   */
  const edges = (el: HTMLElement) => {
    const box = el.parentElement;
    if (!box) return;
    const above = Math.max(0, el.scrollTop);
    const below = Math.max(0, el.scrollHeight - el.clientHeight - el.scrollTop);
    box.style.setProperty("--gs-ft", `${Math.min(above, FADE)}px`);
    box.style.setProperty("--gs-fb", `${Math.min(below, FADE)}px`);
    box.style.setProperty("--gs-st", String(Math.min(above / FADE, 1)));
    box.style.setProperty("--gs-sb", String(Math.min(below / FADE, 1)));
  };
  const feedInner = React.useRef<HTMLDivElement>(null);
  const follow = React.useRef(true);
  /** On the page a new question goes to the top and its answer fills the space below it, as in the app on the phone. */
  const newest = React.useRef<HTMLElement>(null);
  const boxed = React.useRef<HTMLDivElement>(null);
  const newestEnd = React.useRef<HTMLSpanElement>(null);
  const flow = React.useRef<Glide | null>(null);
  const letGo = React.useCallback(() => {
    follow.current = false;
    flow.current?.letGo();
  }, []);
  const [far, setFar] = React.useState(false);
  const works = React.useRef(running);
  works.current = running;
  /** Asked just now, its article is as high as the page, so that it can go all the way up. */
  const makeRoom = React.useRef(() => {});
  makeRoom.current = () => {
    const [el, item] = [feed.current, newest.current];
    if (!page || !el || !item) return;
    item.style.minHeight = reopened ? "" : `${Math.max(0, heightOf(el) - parseFloat(getComputedStyle(el).paddingTop) - 30)}px`;
  };
  React.useLayoutEffect(() => {
    const el = feedThere;
    if (!page || !el || !feedInner.current) return;
    const g = (flow.current = new Glide(el, {
      marks: () => (newest.current && newestEnd.current ? { question: newest.current, end: newestEnd.current } : null),
      busy: () => works.current && !videoPlaying(),
      onAway: setFar,
      onRide: () => makeRoom.current(),
    }));
    makeRoom.current();
    g.jump();
    const watch = new ResizeObserver(() => {
      makeRoom.current();
      g.kick();
      edges(el);
    });
    watch.observe(el);
    watch.observe(feedInner.current);
    return () => {
      watch.disconnect();
      g.destroy();
      flow.current = null;
      setFar(false);
    };
  }, [feedThere, page]);
  const ranBefore = React.useRef(runId);
  React.useLayoutEffect(() => {
    const again = ranBefore.current !== runId;
    ranBefore.current = runId;
    if (!page) return;
    makeRoom.current();
    if (!again) return void flow.current?.jump();
    const [item, below] = [newest.current, boxed.current];
    // It rises from the box it was written in.
    if (item?.firstElementChild && below && turns.length) comeFrom(item.firstElementChild, Math.max(14, Math.min(320, below.getBoundingClientRect().top - item.getBoundingClientRect().top - 60)), true);
    flow.current?.follow();
  }, [runId, reopened, page]);
  React.useEffect(() => {
    const el = feedThere;
    const content = feedInner.current;
    if (page || !el || !content) return;
    const glide = glideToEnd(el, () => follow.current && !videoPlaying());
    const watch = new ResizeObserver(() => {
      glide.kick();
      edges(el);
    });
    // The feed itself shrinks when the bar with Apply appears below it, so both are watched.
    watch.observe(content);
    watch.observe(el);
    return () => {
      watch.disconnect();
      glide.stop();
    };
  }, [feedThere, page]);

  React.useEffect(() => {
    void askAIStatus();
    return () => {
      abort.current?.abort();
      // The server goes on without anyone watching.
      remote.current?.watch.abort();
      remote.current = null;
    };
  }, []);
  /** The settings as they are now: a model may have been loaded again with another context since the panel opened. */
  const freshStatus = async (): Promise<AIPublicConfig | null> => {
    return (await askAIStatus({ signal: AbortSignal.timeout(4_000) })) ?? status;
  };

  /** The timeline and the hand-off as of the last render, for what a task saves mid-run. */
  const activityRef = React.useRef<StepLine[]>([]);
  activityRef.current = activity;
  const handedRef = React.useRef<"apply" | "review" | null>(null);
  const carriedRef = React.useRef<Carried | undefined>(undefined);
  /** A saved task waiting for its state to be shown before it carries on. */
  const pendingResume = React.useRef<JobSnapshot | null>(null);
  const [resumeTick, setResumeTick] = React.useState(0);

  /** The page as the assistant's loop sees it: what it shows becomes state, and what it asks goes to the person. */
  const setters: { [K in keyof RunView]: (next: RunView[K] | ((now: RunView[K]) => RunView[K])) => void } = {
    output: setOutput, activity: setActivity, notices: setNotices, question: setQuestion, nextSteps: setNextSteps, staged: setStaged, cannot: setCannot,
    live: setLive, used: setUsed, liveUsed: setLiveUsed, rate: setRate,
    compacted: (next) => setCompacted((compactedRef.current = typeof next === "function" ? next(compactedRef.current) : next)),
    waiting: setWaiting, searching: setSearching, scanning: setScanning, looking: setLooking, searched: setSearched,
    found: setFound, evidence: setEvidence, media: setMedia, map: setMap, fromScan: setFromScan, answeredFrom: setAnsweredFrom, aboutFile: setAboutFile,
    workedFrom: setWorkedFrom, shownLinks: setShownLinks,
    still: (next) => {
      follow.current = !(typeof next === "function" ? next(!follow.current) : next);
      if (!follow.current) flow.current?.letGo();
    },
    queue: (next) => changeQueue((now) => (typeof next === "function" ? next(now) : next)),
    added: (next) => changeAdded((now) => (typeof next === "function" ? next(now) : next)),
    hid: setHid,
  };
  const show: Show = (key, next) => setters[key](next);

  /** Where the person is, asked once and then remembered in this browser; null when they rather not say. */
  const findStart = async (ask: MapAsk, signal: AbortSignal): Promise<NonNullable<MapView["from"]> | null> => {
    let problem: string | undefined;
    let kept = whereabouts();
    while (!signal.aborted) {
      if (!kept) {
        const answer = await new Promise<WhereAnswer>((resolve) => {
          if (signal.aborted) return resolve(null);
          signal.addEventListener("abort", () => resolve(null), { once: true });
          setWhere({ what: ask.of, exact: !!ask.route, problem, answer: resolve });
        });
        setWhere(null);
        if (!answer) break;
        kept = answer;
      }
      try {
        const start = await startOf(kept);
        keepWhereabouts(kept);
        return start;
      } catch (err) {
        problem = errorMessage(err);
        kept = null;
      }
    }
    return null;
  };

  /** What the programs of the conversation add to a request. */
  const programNow = React.useRef<ReturnType<typeof useCode>["ready"]>(async () => ({ turns, byHand: false }));
  const runAgent = async (signal: AbortSignal, record: RunRecord, instruction: string, answering: string | null, from?: JobSnapshot) => {
    if (!agent) return;
    const host: AgentHost = {
      tools: agent,
      api,
      step: runAgentStep,
      show,
      now: (key) => ({ activity: activityRef.current, queue: queueRef.current, added: addedRef.current, compacted: compactedRef.current })[key] as RunView[typeof key],
      status: freshStatus,
      attached: () => ({ ids: refIdsRef.current, info: refInfoRef.current }),
      enoughScans,
      madeFor,
      keeper,
      brought,
      person: { language: pageLanguage(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, miles: usesMiles() },
      tellChanges: (o) => tellChanges(agent.changes?.(), o),
      picture: drivePicture,
      mayISearch: async (query, signal) => {
        const choice = await new Promise<HeldChoice>((resolve) => {
          if (signal.aborted) return resolve("skip");
          signal.addEventListener("abort", () => resolve("skip"), { once: true });
          setHeld({ ...query, answer: resolve });
        });
        setHeld(null);
        return choice;
      },
      mayIOpen: async (files, signal) => {
        const yes = await new Promise<boolean>((resolve) => {
          if (signal.aborted) return resolve(false);
          signal.addEventListener("abort", () => resolve(false), { once: true });
          setOpening({ files, answer: resolve });
        });
        setOpening(null);
        return yes;
      },
      start: findStart,
      ...(job ? { gate: job.gate } : {}),
      save: saveJob,
    };
    const { byHand: _byHand, ...program } = await programNow.current();
    const input: RunInput = {
      module: config.module, fileId: collab.fileId, page, quick: brief, instruction, answering, ...program, used, alsoScans, web: webOn, webChoice, discover: discoverOn,
      depth: page && kind ? depthOf(brief, depth) : depth, verdicts, images: sendImages, allowed: allowedInSearch.current, opens: opens.current, handed: handedRef.current, carried: carriedRef.current,
    };
    await runLoop(host, input, record, signal, from);
  };

  /* ---------------- requests that the server works on ---------------- */

  /** Shows a run as the server says it is: what the loop sets in this panel itself when a request runs here. */
  const draw = (r: Remote, s: RunState, effects: RunEffect[]) => {
    const prev = r.state;
    r.state = s;
    const changed = (k: keyof RunState) => !prev || !Object.is(prev[k], s[k]);
    if (s.staged.length && changed("staged")) r.goesIn = proposedText(s.staged.map((c) => c.call));
    for (const k of VIEW_KEYS) {
      if (!changed(k)) continue;
      if (k === "queue") changeQueue((now) => [...s.queue, ...now.filter((m) => r.unsent.has(m.id) && !s.queue.some((q) => q.id === m.id) && !s.added.some((a) => a.id === m.id))]);
      else if (k === "evidence") setEvidence([...r.before.evidence, ...s.evidence.filter((e) => !r.before.evidence.some((b) => b.title === e.title && b.url === e.url && b.text === e.text))]);
      else if (k === "shownLinks") setShownLinks([...new Set([...r.before.links.split("\n"), ...s.shownLinks.split("\n")].filter(Boolean))].join("\n"));
      else show(k, s[k] as never);
    }
    if (changed("asked") || changed("turns")) setAsked({ ...s.asked, before: s.turns.length });
    if (changed("turns") || changed("turn")) {
      setTurns(s.turn ? [...s.turns, s.turn] : s.turns);
      setBare(s.turn?.bare ?? null);
    }
    if (changed("waits")) setWaitsWhy(s.waits);
    if (changed("allowed")) for (const id of s.allowed) allowedInSearch.current.add(id);
    if (changed("opens")) for (const id of s.opens ?? []) opens.current.add(id);
    if (changed("brought") && (prev || !r.mine)) brought.put(s.brought);
    if (!prev && !r.mine) setRefIds(s.refs);
    if (changed("settled")) {
      setSettled(s.settled && { kind: s.settled.kind, items: s.settled.items, text: r.goesIn || undefined });
      if (prev && s.settled?.kind === "applied") {
        if (server?.file) window.dispatchEvent(new Event("gs:ai-applied"));
        server?.applied(s.settled.file);
        if (s.settled.runs?.length) server?.handed?.(s.settled.runs);
      }
    }
    if (changed("held")) setHeld(s.held && { ...s.held, answer: (choice) => (setHeld(null), answerRun(r, { say: "search", choice })) });
    if (changed("opening")) setOpening(s.opening && { files: s.opening, answer: (yes) => answerRun(r, { say: "open", files: s.opening!.map((f) => f.id), yes }) });
    if (changed("where")) void sayWhere(r, s.where);
    if (changed("research") || changed("problem") || (changed("status") && !!s.turn)) {
      keeper?.told({ research: s.research, quick: s.quick, problem: s.problem, saved: !!prev && changed("status") && !!s.turn && !!s.research });
    }

    const going = s.status === "running" || s.status === "queued";
    if (s.status === "review") r.reviewed = true;
    const makes = going && !!s.ended && s.staged.length > 0 && (r.reviewed || !prev);
    setMaking(makes);
    const working = going && !makes;
    if (working !== r.working || !prev) {
      r.working = working;
      busy.current = working;
      if (working) {
        startedAt.current = Date.now() - s.seconds * 1000;
        setRunning(true);
        setEnded(null);
      } else {
        setRunning(false);
        setElapsed(s.seconds);
        setPaused(s.ended !== "done");
        if (r.mine && prev && server?.file && handedRef.current === "apply") window.dispatchEvent(new CustomEvent("gs:ai-done", { detail: { applied: s.settled?.kind === "applied" } }));
        if (r.mine && prev && s.ended !== "done") {
          setInstruction((now) => (now.trim() ? now : s.asked.text));
          // An attached file that was deleted stops a request. Asking about them again takes it off the list.
          if (s.ended === "failed") setRefIds((ids) => (ids.length ? [...ids] : ids));
        }
      }
    }
    if (!working) setEnded(s.ended);
    if (server) {
      for (const e of effects) if (e.do !== "open" || (server.shown() && !document.hidden)) server.effect(e);
      if (s.settled?.handoffs.length && !going && !r.handing && r.id && server.shown() && !document.hidden) {
        r.handing = true;
        takeHandoffs(r.id).then((list) => list.length && server.handoffs(list), () => (r.handing = false));
      }
    }
    // Asked on from here, on this device or another, or the next in the queue: this panel goes along.
    if (s.next && changed("next")) followOn(s.next, { mine: r.mine });
  };
  const drawNow = React.useRef(draw);
  drawNow.current = draw;

  const answerRun = (r: Remote, word: RunWord) => {
    if (r.id) tellRun(r.id, word).catch((err) => !(err instanceof ApiError && err.status === 409) && toast(errorMessage(err), "error"));
  };
  /** Tells the server where the person is: as they chose before in this browser, or as they answer now. */
  const sayWhere = async (r: Remote, ask: RunState["where"]) => {
    const town = r.town;
    r.town = null;
    if (!ask) {
      // The town they typed was found, so it is remembered.
      if (town) keepWhereabouts({ way: "town", name: town });
      return setWhere(null);
    }
    const tell = async (answer: WhereAnswer): Promise<void> => {
      if (!answer) {
        setWhere(null);
        return answerRun(r, { say: "where" });
      }
      if (answer.way === "town") {
        setWhere(null);
        r.town = answer.name;
        return answerRun(r, { say: "where", town: answer.name });
      }
      try {
        const { lat, lon } = await locate();
        keepWhereabouts(answer);
        setWhere(null);
        if (remote.current === r && r.state?.where) answerRun(r, { say: "where", point: { lat, lon } });
      } catch (err) {
        if (remote.current === r && r.state?.where) setWhere({ ...ask, problem: errorMessage(err), answer: (a) => void tell(a) });
      }
    };
    const kept = ask.problem ? null : whereabouts();
    if (kept && server?.shown() && !document.hidden) return tell(kept);
    setWhere({ ...ask, answer: (a) => void tell(a) });
  };

  /** Follows a run in this panel, in place of the one it followed before. */
  const followOn = (id: string, o: { mine: boolean; unsent?: Set<string> }) => {
    const old = remote.current;
    old?.watch.abort();
    const r: Remote = {
      id, mine: o.mine, watch: new AbortController(), state: null, working: false, stop: false, reviewed: false, goesIn: "", before: { evidence: readSoFar, links: shownLinks }, unsent: o.unsent ?? old?.unsent ?? new Set(),
      line: Promise.resolve(), town: null, handing: false,
    };
    remote.current = r;
    followRun(id, r.watch.signal, () => server?.shown() ?? true, (s, effects) => {
      if (remote.current !== r) return;
      if (!r.state) job?.follows?.(id, s.job, s.title);
      drawNow.current(r, s, effects);
    }).catch((err) => {
      if (remote.current !== r) return;
      // Followed on to one that is gone since: what is on screen stays as it is.
      if (!r.state && old?.state && !old.working) return void (remote.current = old);
      // Done and taken off the task list since: the conversation is still here.
      if (r.state && !r.working) return;
      busy.current = false;
      setRunning(false);
      setMaking(false);
      setNotices((n) => [...n, { kind: "error", text: errorMessage(err) }]);
    });
    return r;
  };

  /** Hands a request to the server. False when it does not take any, so that it runs here. */
  const askOnServer = async (instruction: string, answering: string | null, queued: QueuedMessage | undefined, before: Remote | null): Promise<boolean> => {
    if (!server) return false;
    const now = status ?? (await freshStatus());
    const inApp = !!server.file?.inApp();
    if (!now?.serverRuns && !inApp) return false;
    const last = before?.state;
    const wait: Remote = {
      id: null, mine: true, watch: new AbortController(), state: null, working: true, stop: false, reviewed: false, goesIn: "", before: { evidence: readSoFar, links: shownLinks }, unsent: new Set(), line: Promise.resolve(),
      town: null, handing: false,
    };
    before?.watch.abort();
    remote.current = wait;
    keeper?.expect(splitRequest(turns[0]?.ask ?? instruction).request);
    await brought.ready.current;
    let file: Pick<RunRequest, "file" | "pictures"> = {};
    if (server.file) {
      try {
        await server.file.arrived();
      } catch (err) {
        if (remote.current === wait) remote.current = before;
        throw err;
      }
      const pictures = sendImages && now?.caps?.vision !== false && agent?.getImages ? await agent.getImages().catch(() => []) : [];
      const here = server.file.here();
      file = { file: { id: server.file.id, ...(here ? { here } : {}) }, ...(pictures.length ? { pictures } : {}) };
      if (remote.current !== wait) return true;
    }
    const { byHand: _byHand, ...program } = await programNow.current();
    if (remote.current !== wait) return true;
    const answers = !!last?.question && !!answering;
    const taken = queueRef.current;
    try {
      const { id } = await askServer({
        // The same message or answer sent from two places is one request.
        key: (queued && before?.id ? `q:${before.id}:${queued.id}` : answers ? `a:${before!.id}` : `n:${crypto.getRandomValues(new Uint32Array(4)).join("")}`).slice(0, 64),
        folderId: server.folderId, ...file, title: server.title, page, quick: brief, instruction, answering, ...program, used, refs: refIdsRef.current, alsoScans, web: webOn, webChoice, discover: discoverOn,
        depth: page && kind ? depthOf(brief, depth) : depth, verdicts: [...verdicts], allowed: [...allowedInSearch.current], opens: [...opens.current], handed: handedRef.current, ...(carriedRef.current ? { carried: carriedRef.current } : {}), autoApply, research: keeper?.id ?? null, keep: !!keeper,
        brought: brought.now.current, person: { language: pageLanguage(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, miles: usesMiles() },
        ...(answers ? { continue: last.job } : {}), ...(before?.id ? { previous: before.id } : {}), queue: taken.map(({ id, text, now }) => ({ id, text, now })),
      });
      // The panel went on to something else in the meantime.
      if (remote.current !== wait) return true;
      const late = queueRef.current.filter((m) => !taken.some((t) => t.id === m.id));
      const r = followOn(id, { mine: true, unsent: new Set(late.map((m) => m.id)) });
      r.working = true;
      for (const m of late) tellQueue({ say: "message", id: m.id, text: m.text, now: !!m.now, refs: refIdsRef.current });
      for (const m of taken) if (!queueRef.current.some((q) => q.id === m.id)) tellQueue({ say: "unqueue", id: m.id });
      if (wait.stop) halt();
      return true;
    } catch (err) {
      if (remote.current !== wait) return true;
      remote.current = before;
      if (err instanceof ApiError && err.status === 403 && !(await freshStatus())?.serverRuns) return false;
      throw err;
    }
  };

  /** Stops what is going on, wherever it runs. */
  const halt = () => {
    const r = remote.current;
    if (!r?.working) return abort.current?.abort();
    if (!r.id) return void (r.stop = true);
    stopRun(r.id).catch((err) => toast(`It could not be stopped: ${errorMessage(err)}`, "error"));
  };

  // A run from before this page was opened, or from another device, is shown and gone on with.
  const wanted = server?.follow ?? null;
  React.useEffect(() => {
    if (!wanted || remote.current?.id === wanted || busy.current) return;
    reset();
    setMode("agent");
    setEvidence([]);
    setAboutFile(null);
    followOn(wanted, { mine: false });
  }, [wanted]);

  const run = (e: React.FormEvent) => {
    e.preventDefault();
    // Sending while still speaking first writes down what was said, to be looked over.
    if (spoken.state === "on") return void spoken.finish();
    if (writing) return;
    if (busy.current) {
      if (mode === "agent") enqueue(instruction, false);
      return;
    }
    sentNow.current();
    void execute(instruction);
  };

  /** Runs a request: one from the queue, typed or handed over, or with `from` a saved task carried on from where it stopped. */
  const execute = async (instruction: string, from?: JobSnapshot, queued?: QueuedMessage) => {
    const handed = from ? from.handed : handoff.current;
    handoff.current = null;
    handedRef.current = handed;
    carriedRef.current = from ? from.carried : carrying.current;
    carrying.current = undefined;
    busy.current = true;
    let appliedNow = false;
    let endedAs: "done" | "stopped" | "failed" = "done";
    let heldNow: AIHeldReason | null = null;
    const answering = from ? from.answering : (question?.text ?? null);
    setRunning(true);
    if (!from) {
      setOutput("");
      setActivity([]);
      setStaged([]);
      setFound([]);
      setSearched(false);
    }
    setPaused(false);
    // What waits goes along with this request; the task before it must not bring it back a second time.
    if (!from && lastSaved.current?.queue?.length) job?.save({ ...lastSaved.current, queue: [] });
    lastSaved.current = null;
    if (!from) changeAdded(() => []);
    setNotices([]);
    setSettled(null);
    setWaitsWhy(null);
    setLive(null);
    setEnded(null);
    setCannot([]);
    if (!from) setAboutFile(null);
    setRate(null);
    setMedia([]);
    setMap(null);
    setBare(null);
    // A follow-up in a reopened search is new work, with its own progress.
    setReopened(false);
    if (mode === "agent" || from) {
      setAsked({ text: instruction, answering, before: turns.length });
      // The request moves from the box into the conversation; it comes back if the run fails or is stopped.
      // One from the queue leaves the box alone: something else may be half written there.
      if (!from && !queued) setInstruction("");
    }
    setRunId((n) => n + 1);
    setQuestion(null);
    nextAsk.current?.abort();
    setNextSteps([]);
    follow.current = true;
    abort.current = new AbortController();
    if (server && !from && mode === "agent") {
      const before = remote.current;
      startedAt.current = null;
      try {
        if (await askOnServer(instruction, answering, queued, before)) return;
      } catch (err) {
        busy.current = false;
        setRunning(false);
        setEnded("failed");
        setPaused(true);
        setNotices((n) => [...n, { kind: "error", text: errorMessage(err) }]);
        if (queued && box.current?.value.trim()) changeQueue((q) => [queued, ...q]);
        else setInstruction((now) => (now.trim() ? now : instruction));
        toast(errorMessage(err), "error");
        return;
      }
    }
    remote.current = null;
    startedAt.current = null;
    const record: RunRecord = { said: from?.said ?? "", proposed: from ? [...from.proposed] : [], searched: from?.searched || undefined, found: from?.found, kept: from?.kept };
    const asked = instruction;
    const agentMode = mode === "agent" || !!from;
    let outcome: Turn["outcome"] = "none";
    try {
      if (agentMode) {
        await runAgent(abort.current.signal, record, instruction, answering, from);
        setEnded("done");
        // Wording the user put in quotation marks must arrive unchanged.
        const changed = wordingChanged(asked, record, handed);
        if (changed !== null) {
          setNotices((n) => [...n, { kind: "warn", text: `Check the wording: what you put in quotation marks (“${changed.slice(0, 60)}${changed.length > 60 ? "…" : ""}”) is not in the proposed changes word for word.` }]);
        }
        outcome = record.proposed.length ? "pending" : "none";
        const review = mustWait(record, agent, turns);
        const wanted = autoApply || handed === "apply";
        if (wanted && review && record.proposed.length) {
          heldNow = review;
          setWaitsWhy(heldNow);
        }
        if (wanted && !review && record.proposed.length && changed === null && agent) {
          try {
            await agent.ready?.();
            onSameFile();
            await applyLogged(agent.changes?.(), { ask: asked, did: record.proposed.map((p) => p.summary) }, () => agent.apply(record.proposed.map((p) => p.call), carriedOf(record)));
            appliedNow = true;
            tie(record.with);
            job?.applied(record.proposed.map((p) => p.summary));
            window.dispatchEvent(new Event("gs:ai-applied"));
            outcome = "applied";
            setStaged([]);
            setEnded(null);
            setSettled({ kind: "applied", items: record.proposed.map((p) => p.summary), text: proposedText(record.proposed.map((p) => p.call)) });
          } catch (err) {
            toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
          }
        }
        return;
      }
      const extra = config.getInput(task);
      await runAI(task.id, { instruction: asked, ...extra }, { fileId: collab.fileId, onDelta: setOutput, signal: abort.current.signal });
    } catch (err) {
      if (queued && box.current?.value.trim()) changeQueue((q) => [queued, ...q]);
      else if (agentMode) setInstruction((now) => (now.trim() ? now : asked));
      setPaused(true);
      if ((err as Error).name === "AbortError") {
        endedAs = "stopped";
        if (agentMode) setEnded("stopped");
      } else {
        endedAs = "failed";
        if (agentMode) {
          setEnded("failed");
          // An attached file that was deleted stops a request. Asking about them again takes it off the list.
          setRefIds((ids) => (ids.length ? [...ids] : ids));
          setNotices((n) => [...n, { kind: "error", text: errorMessage(err) }]);
        }
        toast(errorMessage(err), "error");
      }
    } finally {
      busy.current = false;
      if (handed === "apply") window.dispatchEvent(new CustomEvent("gs:ai-done", { detail: { applied: appliedNow } }));
      setRunning(false);
      setLive((l) => (l ? { ...l, edit: null } : l));
      // Sent "now" but not read before the end: first in line instead.
      if (queueRef.current.some((q) => q.now)) changeQueue((q) => q.map((m) => ({ ...m, now: false })));
      const taken = addedRef.current.filter((a) => a.when !== "next").map((a) => a.text);
      let nextTurns = turns;
      if (agentMode && leftSomething(record)) {
        const key = newKey();
        keeper?.settle(key, [...refIdsRef.current, ...opens.current]);
        const turn = turnOf(record, {
          key, asked, taken, outcome, turns, sourced: page || (!ofFile && !!keeper?.id), done: endedAs === "done", attached: refIdsRef.current.length > 0, outline: agent?.getInput().context,
        });
        setBare(turn.bare ?? null);
        nextTurns = [...turns, turn];
        setTurns((t) => [...t, turn]);
      }
      // How it ended, for a Resume on another device: the question to answer, or the changes to review.
      if (agentMode && job) {
        const pending = !appliedNow && endedAs === "done" ? record.proposed : [];
        // Messages that start right after this go on with their own task; only a queue that is held stays with this one.
        const holds = endedAs !== "done" || !!record.question || pending.length > 0;
        saveJob({
          v: 1, phase: "ended", instruction: asked, answering, input: {}, basis: madeFor.current, refIds, web: false, depth, messages: [], proposed: pending, said: record.said,
          round: 0, limit: 0, verified: false, searches: 0, context: used, activity: activityRef.current, turns: nextTurns, handed,
          // What is kept in Research needs no second copy of its pages in the task.
          searched: !!record.searched, found: (record.found ?? []).map(({ text, ...r }) => (text && !r.source ? { ...r, text } : r)), question: record.question ? { text: record.question, options: record.options ?? [] } : null, ended: endedAs,
          held: pending.length ? heldNow : null, queue: holds ? queueRef.current : [], added: addedRef.current,
        });
      }
      if (agentMode && record.askNext && !record.question && !abort.current?.signal.aborted && !queueRef.current.length) {
        const ctl = new AbortController();
        nextAsk.current = ctl;
        record.askNext(ctl.signal).then(
          (items) => {
            if (ctl.signal.aborted || !items.length) return;
            setNextSteps(items);
            // Remembered with the turn, so a typed "yes" later still makes sense to the model.
            setTurns((t) => (t.length ? [...t.slice(0, -1), { ...t[t.length - 1]!, offered: items }] : t));
          },
          () => {
            /* no next steps is fine */
          },
        );
      }
    }
  };

  /** A new request replaces an open question and proposed changes, so what waits holds until those are dealt with. */
  const hold: QueueHold = question ? "question" : staged.length ? "review" : paused ? "paused" : null;
  React.useEffect(() => {
    if (running || busy.current || hold || mode !== "agent" || !agent || !queue.length) return;
    const first = queue[0]!;
    const next = () => {
      changeQueue((q) => q.filter((m) => m.id !== first.id));
      void execute(first.text, undefined, first);
    };
    const r = remote.current;
    // The server goes on with its queue by itself. Should it not, this does; asked by both, it is still asked once.
    if (r?.state?.queue.some((m) => m.id === first.id) && r.state.ended === "done" && r.state.settled?.kind !== "discarded") {
      const timer = setTimeout(next, 3_000);
      return () => clearTimeout(timer);
    }
    next();
  }, [running, hold, mode, agent, queue]);
  // Adding to the queue or taking from it is saved with the task, so a reload does not lose it.
  React.useEffect(() => {
    const s = lastSaved.current;
    if (!s || s.queue === queue || (s.phase === "ended" && !hold)) return;
    saveJob({ ...s, queue });
  }, [queue, hold]);

  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  const reading = scanning ? `Reading the scan, page ${Math.min(scanning.done + 1, scanning.total)} of ${scanning.total}` : null;
  const phase = phaseOf({ scanning, waiting, searching, looking, live, output }, !!(where || held || opening));
  // The timeline names only what nothing else on screen shows: the reasoning box says "Thinking", the reply shows itself.
  const now = phase === "Writing changes" || phase === "Drawing" || phase === "Waiting for the model" || phase === "Waiting for your answer" || searching || reading ? phase : null;
  const shortPhase = phase;
  const stagedCount = staged.length;
  const asking = !!question;
  const thought = live?.thinking ? headline(live.thinking) : "";
  const usedNow = running && liveUsed !== null ? liveUsed : used;
  React.useEffect(() => {
    onStatus?.({
      running, phase: shortPhase, clock, staged: stagedCount, question: asking, ended: mode === "agent" ? ended : null, talking: turns.length > 0 || !!asked, draft: !!instruction.trim(),
      waiting, rate, used: usedNow, window: status?.contextTokens ?? null, thought, ask: question, request: asked?.text ?? "",
      held: stagedCount ? waitsWhy : null, queued: queue.length,
    });
  }, [onStatus, running, shortPhase, clock, stagedCount, asking, ended, mode, turns.length, asked, !instruction.trim(), waiting, rate, usedNow, status?.contextTokens, thought, question, waitsWhy, queue.length]);
  const haltNow = React.useRef(halt);
  haltNow.current = halt;
  React.useEffect(() => {
    if (!controls) return;
    controls.current = {
      stop: () => haltNow.current(),
      send: (text) => {
        setInstruction(text);
        // Sent once the box holds the text, as a picked answer is.
        setTimeout(() => form.current?.requestSubmit(), 0);
      },
      brought: () => brought.now.current,
    };
    return () => {
      controls.current = null;
    };
  }, [controls, brought.now]);

  // A saved task is shown as it was left. One that stopped mid-way carries on once that is on screen.
  React.useEffect(() => {
    if (!restore || busy.current) return;
    const s = restore.snapshot;
    reset();
    setMode("agent");
    setTurns(s.turns);
    setRefIds(s.refIds);
    if (s.brought) brought.put(s.brought);
    // An ended task has its own request at the end of the list, unless it stopped before it said anything.
    setAsked({ text: s.instruction, answering: s.answering, before: s.turns.length - (s.phase === "ended" && s.turns.at(-1)?.ask === s.instruction ? 1 : 0) });
    setOutput(s.said);
    setActivity(s.activity);
    setFound(s.found);
    setEvidence(webSources(s.found));
    setAnsweredFrom(s.refIds);
    setSearched(s.searched);
    setStaged(s.proposed);
    madeFor.current = s.basis ?? "";
    changeQueue(() => (s.queue ?? []).map((m) => ({ ...m, now: false })));
    changeAdded(() => s.added ?? []);
    if (s.phase === "ended") {
      // Opening an old task must not set off what was waiting behind it.
      setPaused(!s.question && !s.proposed.length);
      setWaitsWhy(s.held ?? null);
      setQuestion(s.question ?? null);
      setEnded(s.ended ?? "done");
      return;
    }
    pendingResume.current = s;
    setResumeTick((t) => t + 1);
  }, [restore]);
  React.useEffect(() => {
    const s = pendingResume.current;
    if (!s || !resumeTick || busy.current) return;
    pendingResume.current = null;
    void execute(s.instruction, s);
  }, [resumeTick]);

  /** Empties the results: for a new conversation, or another task. */
  const reset = () => {
    remote.current?.watch.abort();
    remote.current = null;
    setMaking(false);
    setHeld(null);
    setOpening(null);
    setWhere(null);
    changeQueue(() => []);
    changeAdded(() => []);
    setPaused(false);
    lastSaved.current = null;
    setReopened(false);
    setWaitsWhy(null);
    setQuestion(null);
    nextAsk.current?.abort();
    setNextSteps([]);
    setOutput("");
    setActivity([]);
    setNotices([]);
    setAsked(null);
    setSettled(null);
    setStaged([]);
    setEnded(null);
    setCannot([]);
    setLive(null);
    setFound([]);
    setMedia([]);
    setMap(null);
    setHid([]);
    setBare(null);
    setSearched(false);
  };
  const newConversation = () => {
    if (onNew) return onNew();
    reset();
    setTalk((n) => n + 1);
    hidHere.clear();
    setEvidence([]);
    setAboutFile(null);
    setWorkedFrom(null);
    setClosedHints(new Set());
    setVerdicts(new Map());
    allowedInSearch.current.clear();
    opens.current.clear();
    setTurns([]);
    setUsed(0);
    searchId.current = null;
  };
  /** Opens a recent search as it was left: its last answer in front with its sources, the rest folded above. */
  const [talk, setTalk] = React.useState(0);
  const reopen = (entry: Pick<RecentSearch, "id" | "turns">, checks: ReadonlyMap<string, Verdict> = new Map()) => {
    const last = entry.turns.at(-1);
    if (!last) return;
    reset();
    setTalk((n) => n + 1);
    hidHere.clear();
    setEvidence([]);
    setAboutFile(null);
    setWorkedFrom(null);
    setClosedHints(new Set());
    setVerdicts(checks);
    allowedInSearch.current.clear();
    opens.current.clear();
    setUsed(0);
    setTurns(entry.turns);
    searchId.current = entry.id;
    setAsked({ text: last.ask, answering: null, before: entry.turns.length - 1 });
    setOutput(last.said);
    setFound((last.sources ?? []).map((src) => ({ ...src, snippet: "" })));
    setMedia(last.media ?? []);
    setMap(last.map ?? null);
    setBare(last.bare ?? null);
    setHid(last.hid ?? []);
    setReopened(true);
    setNextSteps(last.offered ?? []);
    setRunId((n) => n + 1);
  };
  // Research opened again, once, as it was left.
  const started = React.useRef(false);
  React.useEffect(() => {
    if (!start?.turns.length || started.current) return;
    started.current = true;
    // Its latest request is still open on the server, which shows the whole conversation.
    if (wanted) return setVerdicts(start.checks);
    reopen({ id: "", turns: start.turns }, start.checks);
  }, [start]);
  const showPreview = async () => {
    const calls = staged.map((s) => s.call);
    const r = remote.current;
    try {
      if (r?.id) return setPreview(await agent!.previewOf!(await fileOfRun(r.id), calls));
      onSameFile();
      setPreview(agent!.preview!(calls).view);
    } catch (err) {
      toast(`Could not build the preview: ${errorMessage(err)}`, "error");
    }
  };
  const applying = React.useRef(false);
  /** Something from this research is in the file now, so each leads to the other. */
  const tie = (research: Turn["with"]) => {
    if (research?.length && collab.fileId) void linkResearch(research.map((r) => r.id), collab.fileId, true);
  };
  const applyStaged = async () => {
    // Saving a drawing takes a moment: a second click meanwhile must not add it twice.
    if (!agent || applying.current) return;
    applying.current = true;
    const r = remote.current;
    if (r?.id) {
      setMaking(true);
      try {
        await decideRun(r.id, true);
      } catch (err) {
        setMaking(false);
        toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
      } finally {
        applying.current = false;
      }
      return;
    }
    const items = staged.map((s) => s.summary);
    try {
      await agent.ready?.();
      onSameFile();
      await applyLogged(agent.changes?.(), { ask: turns.at(-1)?.ask ?? "", did: items }, () => agent.apply(staged.map((s) => s.call), carriedOf(turns.at(-1))));
      window.dispatchEvent(new Event("gs:ai-applied"));
      tie(turns.at(-1)?.with);
      job?.applied(items);
      setStaged([]);
      setSettled({ kind: "applied", items, text: proposedText(staged.map((s) => s.call)) });
      settle("applied");
    } catch (err) {
      toast(`Could not apply the changes: ${errorMessage(err)}`, "error");
    } finally {
      applying.current = false;
    }
  };
  const discardStaged = () => {
    if (applying.current) return;
    const r = remote.current;
    if (r?.id) return void decideRun(r.id, false).catch((err) => toast(errorMessage(err), "error"));
    setSettled({ kind: "discarded", items: staged.map((s) => s.summary) });
    setStaged([]);
    settle("discarded");
  };
  const earlier = turns.slice(0, asked?.before);
  const goesIn = React.useMemo(() => (staged.length ? proposedText(staged.map((s) => s.call)) : ""), [staged]) || (settled?.kind === "applied" ? settled.text : "");
  /** The answer says it did something. Asked about earlier changes, that is what it should say. */
  const claims = !!asked && !asksWhatWasDone(splitRequest(asked.text).request) && saysItActed(output);
  const toCheck = goesIn ? `${output}\n\n### What goes into the file\n\n${goesIn}` : answerToKeep(asked?.text ?? "", output);
  const nothing = config.module === "drive" ? "Nothing has changed." : "Nothing in the file has changed.";

  const unavailable = status && !status.configured;
  // The meter follows the run live, then settles on the model's own count.
  const shownUsed = running && liveUsed !== null ? liveUsed : used;
  // The counter stands where the box is while it works. Something typed, or a click on it, brings the box back.
  const counter = useCounter({ on: running, asks: !!question || staged.length > 0 || !!held || !!opening || !!where, empty: !instruction.trim() && spoken.state === "off", field: box });
  sentNow.current = counter.sent;
  /* One line at rest. */
  const atWriting = useWriting(box, boxed);
  const starts = page && !asked && !output && !running && turns.length === 0;
  const slim = counter.shown || (!atWriting && !instruction && spoken.state === "off" && !picking);
  useSlim(boxed, feed, slim);
  const [choosing, setChoosing] = React.useState(false);
  const [hidHere] = React.useState(() => new Set<string>());
  const typed = useTyped(instruction);
  const safe = !!status?.anonymizer?.on;
  /** What was attached by itself, not with a folder: looked through at once, and otherwise before a request goes. */
  const single = refInfos.files.filter((f) => !refInfos.folders.some((folder) => folder.id === f.folderId));
  useLookAtNew(single, !picking);
  const passed = React.useRef(false);
  const submit = (e: React.FormEvent) => {
    const going = [...(collab.fileId && ["docs", "sheets", "slides"].includes(config.module) ? [{ id: collab.fileId, name: "", open: true }] : []), ...single];
    if (!safe || running || passed.current || !going.length || !instruction.trim() || spoken.state === "on") {
      passed.current = false;
      return run(e);
    }
    e.preventDefault();
    void mayGo(going).then((may) => {
      passed.current = may;
      if (may) form.current?.requestSubmit();
    });
  };
  const covered = useCovered([asked?.text, output], hid, mode === "agent" && !running);
  const [peeks, setPeeks] = React.useState(false);
  const answerBox = React.useRef<HTMLDivElement>(null);
  useUnderlined(answerBox, !running && !peeks && !!covered, hid, output);
  /** The connection test found the model cannot see pictures, so none are sent. */
  const blind = status?.caps?.vision === false;

  const placeholder = (hero: boolean) => slim
    ? asked || turns.length ? "Ask a follow-up" : page ? "Ask anything" : mode !== "agent" ? task.label : config.module === "drive" ? "Ask for anything" : "Ask for a change"
    : running && mode === "agent"
    ? `Add a message: Enter queues it, ${mod("Enter")} sends it now`
    : hero
    ? "Ask anything, for example: what is the current state of cancer vaccines?"
    : page
      ? "Ask a follow-up, or say what to make from this: a document, a spreadsheet, a presentation"
      : mode !== "agent"
        ? task.placeholder
        : asked || turns.length
          ? "Ask a follow-up, or for something else"
          : config.module === "drive"
          ? "Ask for anything, for example: open the budget sheet, or put the spreadsheets in a folder called Finance"
          : config.module === "slides"
            ? "Say what to change, for example: tidy up this slide"
            : config.module === "docs"
              ? "Say what to change, for example: add a summary at the top"
              : "Say what to change, for example: put a total in D10";
  /** The side panel's quieter choices, in one menu: what the assistant does, then how it works. */
  const modes: MenuItem[] = tasks.length
    ? [
        ...(agent
          ? [
              {
                label: config.module === "drive" ? "Assistant: works with your files" : "Assistant: can edit this file",
                checked: mode === "agent",
                onSelect: () => {
                  setMode("agent");
                  reset();
                },
              },
            ]
          : []),
        ...tasks.map((t) => ({
          label: t.label,
          checked: mode === "task" && task.id === t.id,
          onSelect: () => {
            setMode("task");
            setTask(t);
            reset();
          },
        })),
      ]
    : [];
  const toggles: { label: string; picture: boolean; on: boolean; set: () => void }[] = [
    ...(mode === "agent" && agent?.getImages && !blind
      ? [
          {
            label: agent.imagesLabel ?? "Show it a picture", picture: true, on: sendImages,
            set: () => {
              localStorage.setItem(IMAGES_KEY, sendImages ? "off" : "on");
              setSendImages(!sendImages);
            },
          },
        ]
      : []),
    ...(mode === "agent" && !agent?.alwaysReview
      ? [
          {
            label: "Apply changes without asking", picture: false, on: autoApply,
            set: () => {
              localStorage.setItem(AUTO_KEY, autoApply ? "off" : "on");
              setAutoApply(!autoApply);
            },
          },
        ]
      : []),
  ];
  const chip = (on: boolean) =>
    cn(
      "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
      on ? "border-accent/50 bg-accent/12 text-accent" : "border-border text-muted hover:border-accent/40 hover:text-text",
    );
  const webChoice = !page && mode === "agent" && !!status?.webSearch && !status.simple;

  /**
   * The box to ask in, the same on Re:Search and in the side panels: one field where Enter sends, with the few
   * choices it needs along its bottom edge.
   */
  const mentionsOn = mode === "agent" && status?.refsAllowed !== false;
  // Hidden while nothing matches, so a stray @ in a sentence costs nothing.
  const mentionOpen = mentionsOn && mention !== null && !!mentionFiles?.length;
  const stopButton = (
    <button
      key="stop"
      type="button"
      aria-label="Stop"
      title="Stop"
      className={cn("flex shrink-0 items-center justify-center rounded-full border border-border bg-surface text-text transition-colors hover:bg-surface-2", page ? "size-10" : "size-8")}
      onClick={(e) => {
        e.preventDefault();
        halt();
      }}
    >
      <Square size={page ? 14 : 12} className="fill-current" />
    </button>
  );
  /** Quick or research: for the whole conversation before its first question, and then for the questions to come. */
  const choosePace = (quick: boolean) => {
    if (!kind) return;
    if (!asked && !turns.length) return void (setFast(false), kind.choose(quick));
    // A topic stays one, whatever is asked in it.
    if (!quickly) return setFast(quick);
    if (!quick) keepIt();
  };
  const keepIt = () => void kind?.choose(false).then((done) => done && setPromoted(runId));
  const composer = (hero: boolean) => (
    // Above what follows it, so the @ list can open over it.
    <form ref={form} onSubmit={submit} className="relative z-20 w-full">
      <QueueTray
        items={queue}
        running={running}
        hold={hold}
        page={page}
        onNow={(id) => {
          const text = queue.find((m) => m.id === id)?.text;
          changeQueue((q) => nowFirst(q.map((m) => (m.id === id ? { ...m, now: true } : m))));
          if (!text) return;
          tellQueue({ say: "unqueue", id });
          tellQueue({ say: "message", id, text, now: true });
        }}
        onEdit={(item) => {
          changeQueue((q) => q.filter((m) => m.id !== item.id));
          tellQueue({ say: "unqueue", id: item.id });
          setInstruction((text) => (text.trim() ? `${item.text}\n\n${text}` : item.text));
          box.current?.focus();
        }}
        onRemove={(id) => {
          changeQueue((q) => q.filter((m) => m.id !== id));
          tellQueue({ say: "unqueue", id });
        }}
        onContinue={() => setPaused(false)}
      />
      <CounterPlace
        counter={counter} figures={{ rate, used: shownUsed, window: status?.contextTokens ?? null, compacted, texts: () => [...turns.flatMap((t) => [t.ask, t.said]), asked?.text] }} look={page ? "line" : "strip"} tall={page ? "page" : "panel"} hint={mode === "agent" ? "Type to add a message" : null}
        className={cn("gs-glass border border-border shadow-sm", page ? "gs-face-page rounded-[28px] bg-surface" : "gs-face-panel rounded-2xl bg-bg")} stop={stopButton}
        pane={{
          open: choosing, label: "Options", close: () => setChoosing(false),
          children: (
            <Options
              status={status} onDone={() => setChoosing(false)}
              here={{ texts: () => [instruction, asked?.text, output, ...turns.flatMap((t) => [t.ask, t.said])], files: [...(collab.fileId ? [collab.fileId] : []), ...refIds, ...refInfo.map((f) => f.id)], added: hidHere }}
              web={webChoice ? { on: webOn, set: (on) => (localStorage.setItem(WEB_KEY, on ? "on" : "off"), setWebOn(on)) } : null}
              jobs={page || running || modes.length < 2 ? undefined : { now: mode === "task" ? task.label : (modes.find((m) => m.checked)?.label ?? ""), items: modes }}
              more={!page && toggles.map(({ picture, label, set, on }) => (
                <OptionSwitch
                  key={label} label={label} on={on && !(picture && safe)} set={set} disabled={running || (picture && safe)}
                  icon={picture ? <ImageIcon size={18} strokeWidth={1.75} /> : <CheckCheck size={18} strokeWidth={1.75} />}
                  about={!picture ? undefined : safe ? "Held back by the anonymizer" : "For models that see pictures"}
                />
              ))}
            />
          ),
        }}
      >
      <div
        ref={boxed}
        {...spoken.boxProps}
        className={cn(
          "gs-searchbox gs-glass border border-border shadow-sm transition-[border-color,box-shadow] duration-200 focus-within:border-accent/70 focus-within:ring-4 focus-within:ring-accent/15",
          page ? "gs-face-page rounded-[28px] bg-surface" : "gs-face-panel rounded-2xl bg-bg",
        )}
      >
        {pills && (
          <div ref={mirror} aria-hidden className="gs-pills pointer-events-none absolute left-0 top-0 overflow-hidden whitespace-pre-wrap break-words text-text">
            {mentionParts(instruction, mentions).map((p, i) =>
              p.file ? (
                // The pill's padding is drawn as a shadow, so the letters stay exactly where the text box has them.
                <span key={i} className={PILL_LOOK}>
                  {p.text}
                </span>
              ) : (
                <React.Fragment key={i}>{p.text}</React.Fragment>
              ),
            )}
            {/* A last empty line still takes its height, as in the text box. */}
            {"\u200b"}
          </div>
        )}
        <Textarea
          ref={box}
          aria-label={page ? "Search or ask" : "Ask the assistant"}
          placeholder={placeholder(hero)}
          value={instruction}
          aria-autocomplete={mentionsOn ? "list" : undefined}
          aria-expanded={mentionsOn ? mentionOpen : undefined}
          aria-controls={mentionOpen ? "gs-mention-list" : undefined}
          aria-activedescendant={mentionOpen ? `gs-mention-${mentionRow}` : undefined}
          onChange={(e) => {
            const text = e.target.value;
            setInstruction(text);
            setMention(mentionsOn ? mentionAt(text, e.target.selectionStart) : null);
            // Deleting a pill's name takes its file out of the request too.
            if (mentions.length) {
              const kept = new Set(mentionParts(text, mentions).flatMap((p) => (p.file ? [p.file] : [])));
              const gone = mentions.filter((m) => !kept.has(m.id));
              if (gone.length) {
                setMentions(mentions.filter((m) => kept.has(m.id)));
                for (const m of gone) if (brought.list.some((b) => b.id === m.id)) brought.drop(m.id);
                setRefIds((ids) => ids.filter((id) => !gone.some((m) => m.id === id)));
              }
            }
          }}
          onScroll={(e) => {
            const { scrollTop } = e.currentTarget;
            e.currentTarget.toggleAttribute("data-more", scrollTop > 1);
            if (mirror.current) mirror.current.scrollTop = scrollTop;
          }}
          // With pills, the layer behind draws the text and the box keeps only the caret and selection.
          style={pills ? { color: "transparent", caretColor: "var(--text)" } : undefined}
          onSelect={(e) => {
            // Moving the caret away from an "@…" closes the list.
            const t = e.currentTarget;
            if (mention && t.selectionStart !== mention.at + 1 + mention.q.length) setMention(mentionsOn ? mentionAt(t.value, t.selectionStart) : null);
          }}
          onBlur={() => setMention(null)}
          onKeyDown={(e) => {
            if (mentionOpen && mentionFiles) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const step = e.key === "ArrowDown" ? 1 : -1;
                return setMentionRow((r) => (r + step + mentionFiles.length) % mentionFiles.length);
              }
              if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                return pickMention(mentionFiles[mentionRow]!);
              }
            }
            if (mention && e.key === "Escape") {
              // Closes the list only, not the panel around it.
              e.preventDefault();
              e.stopPropagation();
              return setMention(null);
            }
            // Enter sends, as in a search box; Shift+Enter starts a new line.
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!instruction.trim()) return;
            if (running && mode === "agent" && (e.metaKey || e.ctrlKey)) enqueue(instruction, true);
            else form.current?.requestSubmit();
          }}
          className={cn(
            // Always two lines high, so that nothing around it moves. More text scrolls inside.
            "gs-three block resize-none border-0 bg-transparent shadow-none focus:ring-0",
            page ? "h-[calc(2lh+1.25rem)] px-5 pb-1 pt-4 text-base" : "h-[calc(2lh+0.875rem)] px-3.5 pb-0.5 pt-3 text-sm",
          )}
        />
        <SpokenMark spoken={spoken} />
        {typed.ask && !mentionOpen && spoken.state === "off" && (
          <span key={typed.ask.text} role="status" className="gs-hide-ask" onPointerDown={(e) => e.preventDefault()}>
            <button type="button" title="The AI gets a label instead" onClick={() => void hideWords([typed.ask!]).catch((err) => toast(errorMessage(err), "error"))}>
              <EyeOff size={14} aria-hidden /> <span>Hide {typed.ask.text}</span>
            </button>
            <button type="button" aria-label={`Leave ${typed.ask.text} as it is`} onClick={typed.leave}>
              <X size={13} />
            </button>
          </span>
        )}
        {mentionOpen && mentionFiles && (
          <div
            className={cn(
              "gs-mention absolute left-2 right-2 z-30 overflow-hidden rounded-xl border border-border bg-surface p-1 text-text shadow-xl",
              "bottom-full mb-2",
              page && "max-w-md",
            )}
          >
            <ul id="gs-mention-list" role="listbox" aria-label="Research and files to attach" className="max-h-80 overflow-y-auto">
              {mentionFiles.map((row, i) => {
                const research = "research" in row ? row.research : null;
                const id = research?.id ?? (row as { file: FileMeta }).file.id;
                const on = research ? brought.list.some((b) => b.id === id) : refIds.includes(id);
                // Each kind has a heading above its first row.
                const head = i === 0 || !!research !== "research" in mentionFiles[i - 1]! ? (research ? "Research" : mention?.q.trim() ? "Files" : "Recently opened") : null;
                return (
                  <React.Fragment key={id}>
                    {head && (
                      <li role="presentation" className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted">
                        {head}
                      </li>
                    )}
                    <li
                      id={`gs-mention-${i}`}
                      role="option"
                      aria-selected={i === mentionRow}
                      // Picking keeps the caret in the box.
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pickMention(row);
                      }}
                      onMouseEnter={() => setMentionRow(i)}
                      className={cn("flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors duration-100", i === mentionRow && "bg-surface-2")}
                    >
                      {"research" in row ? <BookOpenText size={16} className="shrink-0 text-accent" /> : <KindIcon file={row.file} size={16} />}
                      <span className="min-w-0 flex-1 truncate">{"research" in row ? row.research.title : row.file.name}</span>
                      <span className="shrink-0 text-xs text-muted">{on ? "Attached" : "research" in row ? plural(row.research.sources, "source") : KIND_LABEL[row.file.kind]}</span>
                    </li>
                  </React.Fragment>
                );
              })}
            </ul>
          </div>
        )}
        {/* The row sizes itself: where it is narrow, the chips keep only their icons, so the send button stays inside. */}
        <div data-speaking={(spoken.state !== "off" && spoken.state !== "starting") || undefined} className={cn("gs-box-row @container flex items-center gap-1.5 pt-1", page ? "px-2.5 pb-2" : "px-2 pb-2")}>
          {mode === "agent" && status?.refsAllowed !== false && (
            <IconButton data-first label="Attach reference files (or type @)" onClick={() => setPicking(true)} className={page ? "size-10! rounded-full! text-text" : "text-muted hover:text-text"}>
              {page ? <Plus size={20} /> : <Paperclip size={15} />}
            </IconButton>
          )}
          <OptionsButton on={safe} hidden={typed.hidden} size={page ? 18 : 15} className="gs-web-options" onClick={() => setChoosing(true)} />
          {!page && mode === "task" && modes.length > 0 && (
            <Menu
              items={modes}
              trigger={
                <button type="button" data-chip disabled={running} className={cn(chip(true), "max-w-32")} title="What the assistant does">
                  <span className="truncate">{task.label}</span> <ChevronDown size={12} className="shrink-0" />
                </button>
              }
            />
          )}
          {webChoice && (
            <button
              type="button"
              data-chip
              aria-pressed={webOn}
              onClick={() => {
                localStorage.setItem(WEB_KEY, webOn ? "off" : "on");
                setWebOn(!webOn);
              }}
              title="The assistant may look things up on the web. The search terms it writes go to this workspace's search service and on to the search engines it uses. Changes from a request that searched always wait for your approval."
              className={chip(webOn)}
            >
              <Globe size={13} className="shrink-0" /> <span className="@max-[18rem]:sr-only">Web</span>
            </button>
          )}
          <span data-chip className="contents">
          {status?.discover && ((studying && !fast) || (webChoice && webOn)) && (
            <button type="button" aria-pressed={discoverOn} onClick={toggleDiscover} title="Discover: also show independent sites that big search engines tend to miss" className={cn(chip(discoverOn), "gs-aside")}>
              <Compass size={13} className={cn("shrink-0 transition-transform duration-500", discoverOn && "rotate-45")} /> <span className="@max-[22rem]:sr-only">Discover</span>
            </button>
          )}
          {studying && !fast && kind && !status?.simple && <DeepButton depth={depth} contextTokens={status?.contextTokens} disabled={running} className={cn(chip(depth === "deep"), "gs-aside")} onChange={chooseDepth} />}
          {((page && !kind) || (webChoice && webOn)) && !status?.simple && (
            <SearchDepthButton depth={depth} contextTokens={status?.contextTokens} disabled={running} page={page} onChange={chooseDepth} />
          )}
          {page && status?.model && <span className="min-w-0 truncate px-1 text-xs text-muted @max-[24rem]:hidden">{status.model}</span>}
          </span>
          <span className="ml-auto" />
          {page && kind && !running && !!status?.webSearch && !status.simple && <SearchModeSwitch quick={brief} disabled={running} onChange={choosePace} />}
          {status?.voice && (!running || spoken.state !== "off") && (
            <SpeakButton spoken={spoken} label="Speak your request" />
          )}
          {running && mode === "agent" && instruction.trim() && (
            <button
              key="queue"
              type="submit"
              aria-label="Queue message"
              title={`Queue it for after this (Enter), or send it now (${mod("Enter")})`}
              className="gs-pop order-last flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition-opacity hover:opacity-90"
            >
              <ListPlus size={15} strokeWidth={2.25} />
            </button>
          )}
          {running ? (
            // The key keeps this from being the same element as the send button: otherwise the click that stops a
            // run can land on it as the buttons swap, and start the request again.
            stopButton
          ) : (
            <button
              key="ask"
              type="submit"
              disabled={!instruction.trim() || writing}
              aria-label={page && !asked && !turns.length ? "Search" : mode === "agent" ? "Ask" : "Generate"}
              title="Send (Enter)"
              className={cn("gs-aside flex shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg transition duration-200 hover:opacity-90 disabled:opacity-40 enabled:hover:scale-105", page ? "size-10" : "size-8")}
            >
              <ArrowUp size={page ? 19 : 15} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
      </CounterPlace>
      <AttachedFiles
        research={brought.list}
        onRemoveResearch={brought.drop}
        refs={refInfos}
        blind={blind}
        covered={safe}
        goesTo={`${status?.model ?? "the model"}${status?.baseUrl ? ` at ${status.baseUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "")}` : status?.provider ? ` (${status.provider})` : ""}`}
        onRemoveFile={(id) => detach(withoutFile(refIds, refInfos, id), { file: id })}
        onRemoveFolder={(id) => detach(refIds.filter((x) => x !== id), { folder: id })}
        onClear={() => {
          dropScans(refInfo);
          setRefIds([]);
          for (const b of brought.list) brought.drop(b.id);
        }}
        reading={scans.split(" ")}
        onRead={readRest}
      />
      {!page && mode === "agent" && (
        <div className="mt-1.5 space-y-1 px-2 text-xs text-muted empty:hidden">
          {status?.caps && !status.caps.tools && <p>This model did not pass the tool test in AI settings, so it may not be able to propose edits. Summaries and drafts still work.</p>}
          {status?.simple && <p>Simple mode is on: the assistant has only its basic tools.</p>}
          {agent?.getImages && blind && <p>Pictures are not sent: this model did not recognise the test picture in AI settings.</p>}
        </div>
      )}
    </form>
  );

  // One gentle hint at a time, once an answer is there; closed, it stays away for this conversation.
  const lastKey = turns.at(-1)?.key;
  const otherSubject = React.useMemo(() => !!onBranch && newSubject(turns), [onBranch, turns]);
  const goOn = page ? "Start a new search" : "Start new";
  const startNew = { label: goOn, go: page ? () => home(true) : newConversation };
  const hints: { id: string; text: string; actions: { label: string; go: () => void | Promise<void> }[] }[] =
    mode !== "agent" || running || !asked || question || staged.length || held || opening || queue.length
      ? []
      : [
          ...(away ? [{ id: "away", text: "Your last request here was a while ago.", actions: [{ label: "Continue", go: () => setAway(false) }, { ...startNew, label: "start new" }] }] : []),
          ...(promoted === runId && studying
            ? [{ id: "promoted", text: keeper ? "This is research now, saved in your topics." : "This is research now.", actions: [{ label: "Look further into it", go: () => sendNow(lookFurther(asked.text)) }] }]
            : []),
          ...(page && next && output ? [{ id: "saved", text: "Saved to Drive.", actions: [startNew] }] : []),
          ...(otherSubject && lastKey && keeper?.id ? [{ id: "subject", text: "New subject?", actions: [{ label: "Go on in a topic of its own", go: () => onBranch!(lastKey, "move") }] }] : []),
          ...(workedFrom && !otherSubject ? [{ id: "long", text: page ? "This is a long conversation. Your sources are kept when you" : "This is a long conversation. Your sources and changes are kept when you", actions: [{ ...startNew, label: "start new" }] }] : []),
        ];
  const hint = hints.find((h) => !closedHints.has(h.id));
  const hintLine = hint && <HintLine key={`${hint.id}-${runId}`} text={hint.text} actions={hint.actions} onClose={() => setClosedHints((c) => new Set([...c, hint.id]))} />;

  const savedSources = React.useMemo(() => new Map((topic?.sources ?? []).map((x) => [x.id, x])), [topic]);
  /** The sources by their address, and the number each has in the list beside the answers. */
  const byUrl = React.useMemo(() => new Map(listed(topic).flatMap((x, i) => (x.url ? [[plainUrl(x.url), { id: x.id, n: i + 1 }] as const] : []))), [topic]);
  const numberOf = React.useCallback((url: string) => byUrl.get(plainUrl(url))?.n, [byUrl]);
  const showSourcesNow = React.useRef(showSources);
  showSourcesNow.current = showSources;
  const toSource = React.useCallback(
    (which: { url: string } | { id: string }) => {
      const id = "id" in which ? which.id : byUrl.get(plainUrl(which.url))?.id;
      if (id) showSourcesNow.current(true, id);
    },
    [byUrl],
  );
  const sendNow = (text: string) => {
    // What was being typed stays in the box.
    const draft = instruction;
    setTimeout(() => {
      // It has to stand in the box by then, however busy the page is.
      flushSync(() => setInstruction(text));
      form.current?.requestSubmit();
      if (draft.trim()) setInstruction(draft);
    }, 0);
  };

  const { code, ready: program } = useCode({ on: page && !!status?.runCode, of: talk, turns, busy: running, front: !(server && !server.shown()), live: output, research: keeper?.id ?? null, ask: sendNow });
  programNow.current = program;

  const broughtIds = brought.list.map((b) => b.id).join(" ");
  const loadKept = React.useCallback(
    async () => (await Promise.all([keeper?.sources() ?? [], ...broughtIds.split(" ").filter(Boolean).map((id) => fetchResearch(id).then(researchSources).catch(() => []))])).flat(),
    [keeper, broughtIds],
  );
  const checkButton = mode === "agent" && !running && !!output && !programIn(output) && (goesIn ? true : !question && ((!staged.length && !settled) || found.length > 0)) && (readSoFar.length > 0 || answeredFrom.length > 0 || (reopened && !!keeper?.id)) && (
    <FactCheckButton page={page} answer={toCheck} sources={evidence} files={answeredFrom.length > 0} load={keeper?.id || brought.list.length ? loadKept : undefined} verdicts={verdicts} onClick={() => setChecking(toCheck)} />
  );
  const factCheck = checking !== null && (
    <FactCheckDialog
      answer={checking}
      sources={evidence}
      refIds={answeredFrom}
      load={keeper?.id || brought.list.length ? loadKept : undefined}
      verdicts={verdicts}
      save={page && keeper?.id ? { title: keeper.title ?? "Research", run: (name, markdown) => saveChecked(keeper.id!, name, markdown) } : undefined}
      onVerdict={(sentence, verdict) => {
        keeper?.check(sentence, verdict);
        for (const b of brought.list) markSentence(b.id, sentence, verdict);
        setVerdicts((now) => {
          const next = new Map(now);
          if (verdict) next.set(sentence, verdict);
          else next.delete(sentence);
          return next;
        });
      }}
      onAsk={(text) => {
        setChecking(null);
        sendNow(text);
      }}
      onClose={() => setChecking(null)}
    />
  );

  const readForThis = topic && turns.length > 0 && <ReadForThis turn={turns.at(-1)!} sources={savedSources} onSource={(id) => toSource({ id })} />;
  /** On the page the request in front is an article like those before it, and its end is known, so that the view can follow it. */
  const around = (inside: React.ReactNode) =>
    !page ? (
      inside
    ) : (
      <article key={`now-${runId}`} ref={newest} className="rs-turn">
        {inside}
        <span ref={newestEnd} aria-hidden className="mt-0! block h-px" />
      </article>
    );

  /** The conversation, scrolling with soft edges; it follows new text until the reader scrolls up. */
  const feedBox = (inner: string) => (
          <div className={cn("flex min-h-0 flex-1 flex-col", !page && "gs-edges")}>
          {factCheck}
          <div
            ref={feedRef}
            // Only the reader lets go, never the panel's own scrolling: a scroll event can arrive after more content
            // has landed and look like a step away from the bottom. Coming back to the bottom picks it up again.
            onScroll={(e) => {
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 48) follow.current = true;
              edges(el);
            }}
            onWheel={(e) => {
              if (e.deltaY < 0) follow.current = false;
            }}
            onTouchMove={() => {
              follow.current = false;
            }}
            onPointerDown={letGo}
            onKeyDown={(e) => {
              if (["ArrowUp", "PageUp", "Home"].includes(e.key)) follow.current = false;
            }}
            className={page ? "rs-scroll" : "gs-edges-scroll min-h-0 flex-1 overflow-y-auto"}
          >
            <div ref={feedInner} className={cn("gs-feed-inner", inner)}>
              <span className="sr-only" role="status">
                {running ? phase : ""}
              </span>
              {mode === "agent" && earlier.length > 0 && !page && (
                <EarlierTurns
                  // A new request starts with a clear page: what was opened folds away again.
                  key={`earlier-${runId}`}
                  turns={earlier}
                  onLook={letGo}
                  onCheck={keeper?.id ? setChecking : undefined}
                />
              )}
              {page && earlier.length > 0 && (
                <PageTurns turns={earlier} sources={savedSources} number={topic ? numberOf : undefined} onSource={toSource} onLook={letGo} onCheck={studying && keeper?.id ? setChecking : undefined} onBranch={!running && keeper?.id ? onBranch : undefined} />
              )}
              {around(<>
              {mode === "agent" && asked && (page ? <Question key={`ask-${runId}`} text={(peeks && covered?.[0]) || asked.text} answering={asked.answering} first={!earlier.length} /> : <RequestHeading key={`ask-${runId}`} text={(peeks && covered?.[0]) || asked.text} answering={asked.answering} />)}
              {page && reopened && madeFrom(turns.at(-1), savedSources) && <Fold label={madeFrom(turns.at(-1), savedSources)!}>{readForThis}</Fold>}
              {mode === "agent" && asked && (running || ended) && !reopened && (
                <div key={`work-${runId}`} className={page ? "rs-work" : "gs-rise divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-2"}>
                  {live?.thinking && <Thinking text={live.thinking} active={running && phase === "Thinking"} />}
                  <StepList
                    steps={activity} running={running} ended={ended} clock={clock} now={page && !output && (searching || !live?.edit || live.edit.name === "search_web") ? null : now} edit={where || held || opening || scanning ? null : (live?.edit?.text ?? null)} drawing={live?.edit?.name === ADD_DRAWING_TOOL}
                    page={page}
                    done={page && question ? "It has a question for you" : page ? `${madeFrom(turns.at(-1), savedSources) ?? (searched ? "Searched the web" : "Answered")} in ${lasted(elapsed)}` : undefined}
                  >
                    {page && (
                      <>
                        {readForThis}
                        {shownUsed > 0 && (
                          <p className="tabular-nums" title="How much of what the model can hold the last question used: your requests, the pages it read and its answers. When it gets too much, older answers are shortened by themselves.">
                            {status?.contextTokens ? `${exact(shownUsed)} of ${exact(status.contextTokens)} tokens` : `${exact(shownUsed)} tokens`}
                            {rate !== null && rate > 0 && `, ${Math.round(rate)} tokens a second`}
                          </p>
                        )}
                      </>
                    )}
                  </StepList>
                </div>
              )}
              {mode === "agent" && !reopened && <AddedMessages items={added} running={running} />}
              {mode === "task" && running && !output && (
                <p className="gs-rise flex items-center gap-2 text-xs text-muted">
                  <span className="gs-pulse size-1.5 shrink-0 rounded-full bg-accent" />
                  <span className="gs-shimmer font-medium">Writing</span>
                </p>
              )}
              {map && <PlaceMap key={`map-${runId}-${map.title}-${map.route ? "way" : ""}`} map={map} page={page} />}
              {lead ? <LeadVideo key={`lead-${runId}`} media={media} /> : !map && media.length > 0 && <PhotoStrip key={`photos-${runId}`} media={media} max={page ? 5 : 3} />}
              {/* A topic has its sources beside it. Here are only those the big search engines did not show. */}
              {!brief && found.length > 0 && <SourceCards key={`src-${runId}`} results={found} reply={running ? "" : output} max={page && keeper ? 0 : map ? (page ? 3 : 2) : page ? 6 : 4} maxFound={page ? 6 : 2} />}
              {mode === "agent" && running && !output && !held && !opening && !where && (
                <AnswerComing key={`coming-${runId}`} label={reading ? `${reading}${scanning?.left ? `, ${aboutTime(scanning.left)}` : ""}` : searching ? phase : live?.edit?.name === "search_web" ? "Choosing what to search for" : found.length ? (live?.thinking ? "Thinking it through" : "Reading what it found") : phase} page={page} />
              )}
              {scanning && (
                <div className="gs-rise flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
                  <Button size="sm" variant="secondary" onClick={() => {
                    enoughScans.current = true;
                    if (remote.current) answerRun(remote.current, { say: "enough" });
                  }}>
                    {scanning.done ? `Answer from the ${plural(scanning.done, "page")} read so far` : "Answer without the scan"}
                  </Button>
                  <span>Each page is read once. Reading goes on when you close this.</span>
                </div>
              )}
              {mode === "agent" && output && <ShieldNote className="gs-rise" hid={hid} peeks={peeks} onPeek={covered ? () => setPeeks(!peeks) : undefined} />}
              {output && (
                <div
                  ref={answerBox}
                  className="gs-rise"
                  onClickCapture={(e) => {
                    const url = topic && sourceAt(e);
                    if (!url) return;
                    e.preventDefault();
                    toSource({ url });
                  }}
                >
                  <Said turn={asked?.before ?? 0} lively text={output} instead={peeks ? covered?.[1] : null} streaming={running} number={topic ? numberOf : undefined} className={cn("gs-answer text-text", page ? "rs-said" : "text-sm leading-6")} />
                </div>
              )}
              {mode === "agent" && !running && output && bare && (
                <BareNote
                  why={bare}
                  onLookUp={
                    !!status?.webSearch && !status.simple && (page || webOn)
                      ? () => {
                          setInstruction("Look that up on the web, and correct your answer where it was wrong");
                          setTimeout(() => form.current?.requestSubmit(), 0);
                        }
                      : undefined
                  }
                />
              )}
              {/* The app says this itself: a model does not always. */}
              {!running && output && !reopened && fromScan && (
                <p className="gs-rise flex items-center gap-1.5 text-xs text-muted">
                  <ScanText size={13} className="shrink-0" /> This answer uses text read from a scan or photo. Check important names and numbers against it.
                </p>
              )}
              {!page && !staged.length && !settled && checkButton}
              {mode === "agent" && !running && keeper?.problem && (
                <p className="gs-rise flex items-center gap-1.5 text-xs text-danger">
                  <CircleExclamationPoint size={13} className="shrink-0" /> {keeper.problem}
                </p>
              )}
              {/* Something to do starts with the video, and a place with its map; the photos and the other videos follow the answer. */}
              {!running && output && (lead || map) && <PhotoStrip key={`photos-${runId}`} media={media} max={page ? 5 : 3} />}
              {!running && output && media.length > 0 && <VideoCards key={`videos-${runId}`} media={media.filter((m) => !m.lead)} max={(page ? 4 : 2) - (lead ? 1 : 0)} />}
              {mode === "agent" && cannot.length > 0 && (
                <section className="gs-rise rounded-xl border border-border bg-surface-2 p-3 text-sm">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
                    <Ban size={13} /> Not possible yet
                  </p>
                  {cannot.map((reason, i) => (
                    <p key={i} className="mt-1.5 break-words leading-relaxed">
                      {reason}
                    </p>
                  ))}
                </section>
              )}
              {mode === "agent" && staged.length > 0 && (
                <ChangesCard
                  items={staged.map((s) => s.summary)}
                  calls={staged.map((s) => s.call)}
                  applied={false}
                  note={running ? "" : searched && autoApply && !agent?.alwaysReview ? "Waits for you: it used the web" : "Not applied yet"}
                />
              )}
              {mode === "agent" && settled?.kind === "applied" && <ChangesCard items={settled.items} applied note={undo ? "" : settled.items.length === 1 ? "Undo reverts it" : "Undo reverts them together"} footer={undo} />}
              {mode === "agent" && settled?.kind === "discarded" && (
                <p className="gs-rise flex items-center gap-1.5 text-xs text-muted">
                  <X size={13} className="shrink-0" /> Discarded {plural(settled.items.length, "proposed change")}. {nothing}
                </p>
              )}
              {mode === "agent" && !running && reopened && !!turns.at(-1)?.proposed.length && (
                <Outcome
                  turn={turns.at(-1)!}
                  onAgain={() => {
                    setInstruction(turns.at(-1)!.ask);
                    setTimeout(() => form.current?.requestSubmit(), 0);
                  }}
                />
              )}
              {/* What a change would put into the file is best checked before it is there. */}
              {!page && (staged.length > 0 || settled?.kind === "applied") && checkButton}
              {held && <HeldSearchCard key={`h-${held.query}`} held={held} />}
              {opening && <AskToOpenCard key={`o-${opening.files.map((f) => f.id).join()}`} opening={opening} />}
              {where && <WhereCard key={`w-${where.problem ?? ""}`} what={where.what} exact={where.exact} problem={where.problem} onAnswer={where.answer} />}
              {mode === "agent" && question && !running && (
                <QuestionCard
                  key={`q-${runId}`}
                  text={question.text}
                  options={question.options}
                  onPick={(answer) => {
                    // Picking an answer sends it: the box is filled, then the form is submitted once it holds the text.
                    setInstruction(answer);
                    setTimeout(() => form.current?.requestSubmit(), 0);
                  }}
                />
              )}
              {/* On Re:Search an answer is all there is to expect; elsewhere a request that changed nothing says so. */}
              {mode === "agent" && !running && ended && !(page && output) && !reopened && !staged.length && !settled && !question && !notices.length && !cannot.length && (
                <p className="gs-rise flex items-center gap-1.5 text-xs text-muted">
                  {claims ? <CircleExclamationPoint size={13} className="shrink-0 text-danger" /> : <CircleCheck size={13} className="shrink-0" />}
                  {claims ? "Whatever the answer says: no changes were proposed." : "No changes proposed."} {nothing}
                </p>
              )}
              {/* "Done, I deleted it" is not true when nothing was proposed. */}
              {mode === "agent" && !running && page && ended === "done" && !handedRef.current && !reopened && !staged.length && !settled && !question && claims && (
                <p className="gs-rise flex items-center gap-1.5 text-xs text-muted">
                  <CircleExclamationPoint size={13} className="shrink-0 text-danger" /> Whatever the answer says: nothing was made, changed or deleted in Drive.
                </p>
              )}
              {page && mode === "agent" && !running && output && !question && (
                <>
                  {!madeFrom(turns.at(-1), savedSources) && <FromSites turn={turns.at(-1)} />}
                  <div className="rs-acts gs-rise">
                    <CopyButton text={() => (turns.length ? answerText(turns.at(-1)!) : output)} />
                    {asked && !staged.length && !settled && (
                      <button type="button" className="rs-round hover:text-text" aria-label="Ask again" title="Ask again" onClick={() => sendNow(asked.text)}>
                        <RefreshCw size={18} />
                      </button>
                    )}
                    {earlier.length > 0 && keeper?.id && onBranch && turns.at(-1)?.key && <BranchButton turnKey={turns.at(-1)!.key!} onBranch={onBranch} />}
                    {studying && checkButton}
                    {quickly && kind && !staged.length && (
                      <button type="button" className="rs-pill" title="Keeps this in your topics with its sources, and lets you check the facts" onClick={keepIt}>
                        <BookOpenText size={17} className="text-accent" /> Research this
                      </button>
                    )}
                  </div>
                  {workedFrom && (
                    <div className="flex text-sm text-muted">
                      <WorkedFrom given={workedFrom} file={false} />
                    </div>
                  )}
                </>
              )}
              {mode === "agent" && !running && nextSteps.length > 0 && !question && (
                <NextSteps
                  key={`next-${runId}`}
                  page={page}
                  items={nextSteps}
                  disabled={running}
                  onPick={(text) => {
                    // Like a typed request: the box is filled, then the form is sent once it holds the text.
                    setInstruction(text);
                    setTimeout(() => form.current?.requestSubmit(), 0);
                  }}
                />
              )}
              {notices.map((n, i) => (
                <p
                  key={i}
                  role={n.kind === "error" ? "alert" : undefined}
                  className={cn(
                    "gs-rise flex gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed",
                    n.kind === "error" && !n.look ? "border-danger/40 bg-danger/5 text-danger" : "border-border bg-surface-2 text-text",
                  )}
                >
                  {n.kind === "error" && !n.look ? <CircleExclamationPoint size={14} className="mt-px shrink-0" /> : <TriangleExclamationPoint size={14} className="mt-px shrink-0 text-muted" />}
                  <span className="min-w-0 break-words">
                    {n.text}
                    {n.look && <LookButton files={n.look} again={asked ? (ready) => (ready.forEach((id) => opens.current.add(id)), sendNow(asked.text)) : undefined} className="mt-1 flex items-center gap-1.5 font-medium text-accent hover:underline" />}
                  </span>
                </p>
              ))}
              </>)}
              {!page && !running && !output && !asked && (
                <div className="gs-arrive flex flex-col items-center px-4 pt-10 text-center">
                  <span className="gs-orb flex size-11 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                    <Sparkles size={20} className="gs-spark" />
                  </span>
                  <p className="mt-3 text-sm font-medium">{mode === "agent" ? (config.module === "drive" ? "Ask for anything in your Drive" : "Ask for a change") : task.label}</p>
                  <p className="mt-1 max-w-64 text-xs leading-relaxed text-muted">
                    {mode === "agent"
                      ? config.module === "drive"
                        ? status && !status.local ? "Your AI service is outside your network, so it only sees the files and folders you add: type @ and a name. It asks before it changes anything." : "The assistant finds, opens and sorts your files. It asks before it changes anything."
                        : "The assistant lists the changes it wants to make. Nothing changes until you apply them."
                      : "The answer appears here. You decide whether it goes into the file."}
                  </p>
                </div>
              )}
            </div>
          </div>
          </div>
  );

  if (page) {
    const web = !!status?.webSearch && !status.simple;
    const name = topic?.info.title ?? keeper?.title ?? researchTitle(turns[0]?.ask ?? asked?.text ?? "");
    const count = listed(topic).length;
    const about = saving && !saving.on ? "Not saved" : quickly ? "Quick question" : `Re:Search${count ? `, ${plural(count, "source")}` : ""}`;
    const pressed = beside && studying && !code?.open;
    return (
      <CodeContext value={code}>
      <section className="rs gs-clear relative flex h-full w-full flex-col bg-bg text-text" aria-label="Re:Search">
        {unavailable ? (
          <div className="m-auto max-w-md p-6 text-center text-sm text-muted">
            <p className="font-medium text-text">No AI provider is configured for this workspace.</p>
            <p className="mt-2">
              An admin can connect one in{" "}
              <Link href="/settings/ai" className="font-medium text-accent hover:underline">
                Settings &gt; AI
              </Link>
              .
            </p>
          </div>
        ) : (
          <div ref={wide} className="@container flex min-h-0 flex-1">
            <div data-lift className="relative flex min-w-0 flex-1 flex-col">
              {!starts && (
                <header className="rs-bar">
                  <div>
                    <button type="button" className="rs-round" aria-label="Back to your topics" title="Back to your topics" onClick={() => home()}>
                      <ChevronLeft size={21} />
                    </button>
                  </div>
                  <div>
                    <TitleMenu title={name} about={about} data={topic?.turns.length ? topic : null} onCheck={turns.some((t) => t.from?.length) ? () => setCheckingAll(true) : null} onKeep={quickly && kind && !running && keeper ? keepIt : null} />
                  </div>
                  <div>
                    {count > 0 && (
                      <button type="button" className="rs-pill" aria-pressed={pressed} title={pressed ? "Hide the sources" : "Show the sources"} onClick={() => (code?.open && code.close(), showSources((wide.current?.clientWidth ?? 0) < BESIDE_FROM || !!code?.open || !beside))}>
                        <Library size={17} /> <span className="@max-[40rem]:sr-only">Sources</span>
                        <span className="tabular-nums @min-[40rem]:hidden">{count}</span>
                      </button>
                    )}
                    <button type="button" className="rs-round" aria-label="New question" title="New question" onClick={() => home(true)}>
                      <SquarePen size={18} />
                    </button>
                  </div>
                </header>
              )}
              {starts ? (
                <div className="rs-scroll rs-start">
                  <div className="rs-column">
                    <h1 className="rs-big">
                      <span className="text-accent">Re:</span>Search
                    </h1>
                    <p>{web || !status ? "Ask once, or search again and again until you are sure." : "The assistant answers from what the model knows and from your files."}</p>
                    {status && !web && (
                      <p className="mt-2 text-sm text-muted">
                        Web search is not connected. An admin can connect a SearXNG instance in{" "}
                        <Link href="/settings/ai" className="font-medium text-accent hover:underline">
                          Settings &gt; AI
                        </Link>
                        .
                      </p>
                    )}
                    <OpenNow />
                    {status?.runCode && status.research && (
                      <section aria-labelledby="rs-programs" className="gs-rise rs-programs">
                        <div className="rs-head">
                          <h2 id="rs-programs">Games, pages and tools</h2>
                        </div>
                        <Starts chat={false} onOpen={(made) => openResearch(made.id, made.title)} />
                      </section>
                    )}
                    {status && <Topics />}
                    {inBrowser && recent.length > 0 && (
                      <section aria-label="Recent searches" className="gs-rise">
                        <div className="rs-head">
                          <h2>Recent searches</h2>
                          <button
                            type="button"
                            className="min-h-11 px-3 text-sm text-muted transition-colors hover:text-text"
                            onClick={() => {
                              clearRecent();
                              setRecent([]);
                            }}
                          >
                            Clear all
                          </button>
                        </div>
                        <ul className="rs-group gs-glass">
                          {recent.slice(0, 6).map((r) => (
                            <li key={r.id}>
                              <button type="button" onClick={() => reopen(r)} className="rs-row">
                                <span className="rs-tile">
                                  <Clock size={19} />
                                </span>
                                <span>
                                  <b>{r.title}</b>
                                  <small>{ago(r.at)}</small>
                                </span>
                              </button>
                              <button type="button" aria-label={`Remove "${r.title}" from recent searches`} title="Remove" onClick={() => setRecent(removeRecent(r.id))} className="rs-round text-muted hover:text-text">
                                <X size={17} />
                              </button>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 px-1.5 text-sm text-muted">Kept in this browser only, and cleared when you sign out.</p>
                      </section>
                    )}
                  </div>
                </div>
              ) : (
                feedBox("@container rs-column")
              )}
              <div className="rs-foot">
                <span aria-hidden className="gs-dock-back" />
                <div data-dock className="rs-dock @container">
                  {!starts && (
                    <button type="button" className="rs-end" data-on={far || undefined} tabIndex={far ? 0 : -1} aria-label="Go to the end" title="Go to the end" onClick={() => flow.current?.follow()}>
                      <ArrowDown size={18} />
                    </button>
                  )}
                  {starts && (web || status?.research) && <SavingChoice saving={(status?.research && saving) || null} quick={quickly} web={web} />}
                  {mode === "agent" && staged.length > 0 && !running && agent && (
                    <div className="gs-rise flex flex-wrap items-center gap-2">
                      <Button variant="primary" className="h-11 rounded-full! px-5" disabled={making} onClick={applyStaged}>
                        <Check size={15} /> {making ? "Making the changes…" : `Apply ${plural(staged.length, "change")}`}
                      </Button>
                      <Button variant="ghost" className="h-11 rounded-full! px-4 text-muted hover:text-text" disabled={making} onClick={discardStaged}>
                        Discard
                      </Button>
                    </div>
                  )}
                  {next && !running && staged.length === 0 && output && (
                    <Button variant="primary" onClick={next.go} className="gs-rise h-11 max-w-full rounded-full! px-5">
                      <span className="truncate">{next.label ?? "Continue in"} {next.name}</span> <ArrowRight size={15} className="shrink-0" />
                    </Button>
                  )}
                  {hintLine}
                  {composer(starts)}
                </div>
              </div>
            </div>
            {code?.open && (
              <div className="code-side">
                <CodePane code={code} live={running ? output : ""} onClose={code.close} folderId={server?.folderId ?? null} />
              </div>
            )}
            {pressed && !starts && (
              <aside aria-label="Sources of this topic" className="rs-sources gs-glass hidden @4xl:flex">
                <header>
                  Sources
                  <button type="button" className="rs-round text-muted hover:text-text" aria-label="Hide the sources" title="Hide the sources" onClick={() => showSources(false)}>
                    <X size={18} />
                  </button>
                </header>
                <div>{count || topic?.made.length ? <ResearchSources data={topic!} show={source} numbered /> : <p className="px-1.5 text-sm leading-relaxed text-muted">What is read for an answer is listed here once the answer is there.</p>}</div>
              </aside>
            )}
            {topic && sourcesOpen && (
              <Dialog open onClose={() => setSourcesOpen(false)} title="Sources of this topic" width="max-w-xl">
                <div className="max-h-[70vh] overflow-y-auto">
                  <ResearchSources data={topic} show={source} numbered />
                </div>
              </Dialog>
            )}
          </div>
        )}
        {checkingAll && keeper?.id && <CheckResearch id={keeper.id} onClose={() => setCheckingAll(false)} />}
        {picking && (
          <ReferencePicker
            exclude={collab.fileId}
            chosen={[...refIds, ...brought.list.map((b) => b.id)]}
            without={keeper?.id}
            onClose={() => setPicking(false)}
            onPick={attach}
            onBring={bring}
          />
        )}
        <Dialog open={preview !== null} onClose={() => setPreview(null)} title="Preview of the proposed changes" width="max-w-3xl">
          <div className="max-h-[70vh] overflow-y-auto">{preview}</div>
        </Dialog>
      </section>
      </CodeContext>
    );
  }

  return (
    <aside className="gs-glass no-print flex w-[22rem] shrink-0 flex-col border-l max-md:fixed max-md:inset-0 max-md:z-40 max-md:w-full border-border bg-surface text-text" aria-label="AI assistant">
      <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles size={15} className="gs-spark text-accent" /> AI assistant
        </h2>
        <div className="flex items-center gap-0.5">
          {mode === "agent" && (turns.length > 0 || asked) && !running && (
            <button type="button" onClick={newConversation} className="gs-rise inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-text">
              <SquarePen size={13} /> New conversation
            </button>
          )}
          <IconButton label="Close AI assistant" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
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
        <div data-lift className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {feedBox("@container space-y-4 px-4 pb-6 pt-4")}
          <div data-dock className="relative space-y-2 p-3">
            <span aria-hidden className="gs-dock-back border-t border-border bg-surface" />
            {mode === "agent" && staged.length > 0 && !running && agent && (
              <div className="gs-rise flex flex-wrap items-center gap-2">
                <Button variant="primary" disabled={making} onClick={applyStaged}>
                  <Check size={14} /> {making ? "Making the changes…" : `Apply ${plural(staged.length, "change")}`}
                </Button>
                {(remote.current?.id ? agent.previewOf : agent.preview) && (
                  <Button className="px-3" onClick={() => void showPreview()}>
                    Preview
                  </Button>
                )}
                <Button variant="ghost" disabled={making} className="ml-auto px-2.5 text-muted hover:text-text" onClick={discardStaged}>
                  Discard
                </Button>
              </div>
            )}
            {next && !running && staged.length === 0 && output && (
              <Button variant="primary" onClick={next.go} className="gs-rise max-w-full">
                <span className="truncate">{next.label ?? "Continue in"} {next.name}</span> <ArrowRight size={14} className="shrink-0" />
              </Button>
            )}
            {mode === "task" && output && !running && (
              <div className="gs-rise flex flex-wrap gap-2">
                {config.onApply && !collab.readOnly && (
                  <Button variant="primary" onClick={() => void applyLogged(agent?.changes?.(), { ask: task.label, did: [] }, () => config.onApply!(task, output))}>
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
            {hintLine}
            {composer(false)}
            {workedFrom && !running && (
              <div className="flex px-2 text-xs text-muted">
                <WorkedFrom given={workedFrom} file />
              </div>
            )}
            {/* The counter in the box says how fast it writes and how full the context is. */}
            {status?.model && <p className="truncate px-2 text-xs text-muted" title={status.model}>{status.model}</p>}
          </div>
          {picking && (
            <ReferencePicker
              exclude={collab.fileId}
              chosen={[...refIds, ...brought.list.map((b) => b.id)]}
              without={keeper?.id}
              onClose={() => setPicking(false)}
              onPick={attach}
              onBring={bring}
            />
          )}
          <Dialog open={preview !== null} onClose={() => setPreview(null)} title="Preview of the proposed changes" width="max-w-3xl">
            <div className="max-h-[70vh] overflow-y-auto">{preview}</div>
          </Dialog>
        </div>
      )}
    </aside>
  );
}
