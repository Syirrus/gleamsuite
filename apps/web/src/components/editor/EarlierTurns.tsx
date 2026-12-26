"use client";
import * as React from "react";
import { ChevronRight, Copy, SearchCheck, SquarePlus } from "lucide-react";
import { Button, cn, useToast } from "@gleamsuite/ui";
import { copyText } from "@/lib/clipboard";
import { answerText, splitRequest, type Turn } from "./contextFit";
import { StreamedMarkdown } from "./StreamedMarkdown";
import { BareNote } from "./FactCheck";
import { ShieldNote, useCovered } from "./Shielded";
import { PlaceMap } from "./PlaceMap";
import { PhotoStrip } from "./WebMediaView";
import { VideoCards } from "./WebVideos";

const LONG = 140;

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** One earlier answer in full. It is built only while it is open, so a long conversation costs nothing until then. */
const EarlierAnswer = React.memo(function EarlierAnswer({ turn, page, onCheck, onBranch }: { turn: Turn; page: boolean; onCheck?: (said: string) => void; onBranch?: (key: string, sources: "own" | "all") => Promise<void> }) {
  const toast = useToast();
  /** Asked before a new tab opens: which sources come along. */
  const [asking, setAsking] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const covered = useCovered([turn.said], turn.hid);
  const [peeks, setPeeks] = React.useState(false);
  const branch = (sources: "own" | "all") => {
    setBusy(true);
    void onBranch!(turn.key!, sources).finally(() => setBusy(false));
  };
  return (
    <div className="gs-rise mb-3 mt-2 space-y-3 rounded-xl border border-border bg-surface p-3 text-sm text-text">
      {turn.added?.map((text, i) => (
        <p key={i} className="break-words text-xs text-muted">
          You added: {text}
        </p>
      ))}
      {turn.said.trim() && <ShieldNote hid={turn.hid} peeks={peeks} onPeek={covered ? () => setPeeks(!peeks) : undefined} />}
      {turn.said.trim() ? <StreamedMarkdown text={turn.said} instead={peeks ? covered?.[0] : null} streaming={false} className="gs-answer text-sm leading-6" /> : !turn.question && !turn.proposed.length && <p className="text-xs text-muted">There was no written answer.</p>}
      {turn.bare && <BareNote why={turn.bare} />}
      {turn.question && <p className="break-words">It asked you: {turn.question}</p>}
      {turn.map && <PlaceMap map={turn.map} page={page} />}
      {!!turn.media?.length && (
        <>
          <PhotoStrip media={turn.media} max={page ? 5 : 3} />
          <VideoCards media={turn.media} max={2} />
        </>
      )}
      {turn.proposed.length > 0 && (
        <div className="text-xs">
          <p className="font-medium text-muted">{turn.outcome === "applied" ? "Changes made" : turn.outcome === "discarded" ? "Changes you discarded" : "Changes it proposed, not applied"}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {turn.proposed.map((p, i) => (
              <li key={i} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!turn.sources?.length && (
        <p className="text-xs leading-relaxed text-muted">
          Sources:{" "}
          {turn.sources.map((s, i) => (
            <React.Fragment key={s.url}>
              {i > 0 && ", "}
              <a href={s.url} target="_blank" rel="noreferrer noopener" title={s.title} className="text-text underline-offset-2 hover:underline">
                {host(s.url)}
              </a>
            </React.Fragment>
          ))}
        </p>
      )}
      {turn.said.trim() && (
        <button
          type="button"
          onClick={async () => {
            const done = await copyText(answerText(turn));
            toast(done ? "Copied" : "Could not copy", done ? undefined : "error");
          }}
          className="inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-text"
        >
          <Copy size={12} /> Copy
        </button>
      )}
      {turn.said.trim() && onCheck && (
        <button type="button" onClick={() => onCheck(turn.said)} className="ml-4 inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-text">
          <SearchCheck size={12} /> Check the facts
        </button>
      )}
      {turn.key && onBranch && !asking && (
        <button type="button" onClick={() => setAsking(true)} className="ml-4 inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-text">
          <SquarePlus size={12} /> Open in a new tab
        </button>
      )}
      {asking && (
        <div className="gs-rise flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2 px-3 py-2 text-xs">
          <span>Go on from this question in a tab of its own. Bring along:</span>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => branch("all")}>
            All sources
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => branch("own")}>
            Only this answer’s
          </Button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)} className="text-muted transition-colors hover:text-text">
            Cancel
          </button>
        </div>
      )}
    </div>
  );
});

/**
 * The conversation so far, folded away above the latest request: first its questions, then, for each one that is
 * opened, the answer it got.
 */
export function EarlierTurns({ turns, page, onLook, onCheck, onBranch }: { /** Goes on from a question in a tab of its own, where there are tabs. */ onBranch?: (key: string, sources: "own" | "all") => Promise<void>; turns: Turn[]; page: boolean; /** Reading back stops the view from following new text. */ onLook: () => void; /** Opens the fact check for an answer; only when its sources are kept. */ onCheck?: (said: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [shown, setShown] = React.useState<ReadonlySet<number>>(new Set());
  const toggle = (i: number) => {
    onLook();
    setShown((now) => {
      const next = new Set(now);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  };
  return (
    <div className="text-xs text-muted">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          onLook();
          setOpen(!open);
        }}
        className="flex items-center gap-1 transition-colors hover:text-text"
      >
        <ChevronRight size={13} className={cn("transition-transform duration-200", open && "rotate-90")} />
        Earlier in this conversation · {turns.length}
      </button>
      {open && (
        <ol aria-label="Earlier questions" className="gs-rise mt-1.5 space-y-0.5">
          {turns.map((t, i) => {
            const { request } = splitRequest(t.ask);
            const on = shown.has(i);
            return (
              <li key={i}>
                <button
                  type="button"
                  aria-expanded={on}
                  title={on ? "Hide the answer" : "Show the answer"}
                  onClick={() => toggle(i)}
                  className="-ml-1 flex w-full items-start gap-1.5 rounded-lg px-1 py-1 text-left transition-colors hover:bg-surface-2"
                >
                  <ChevronRight size={13} className={cn("mt-0.5 shrink-0 transition-transform duration-200", on && "rotate-90")} />
                  {/* The assistant's steps name earlier questions by this number. */}
                  <span className="shrink-0 tabular-nums">{i + 1}.</span>
                  <span className="min-w-0 break-words">
                    <span className={cn("text-text", on && "whitespace-pre-wrap font-medium")}>{request.length > LONG && !on ? `${request.slice(0, LONG)}…` : request || "Work handed over from Drive"}</span>
                    {t.proposed.length > 0 && ` · ${t.proposed.length} change${t.proposed.length === 1 ? "" : "s"} ${t.outcome === "pending" ? "not applied" : t.outcome}`}
                    {t.question && " · asked you a question"}
                  </span>
                </button>
                {on && <EarlierAnswer turn={t} page={page} onCheck={onCheck} onBranch={onBranch} />}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
