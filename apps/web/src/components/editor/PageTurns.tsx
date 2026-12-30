"use client";
import * as React from "react";
import { ChevronRight, Copy, GitBranch, SearchCheck } from "lucide-react";
import { isFix, programIn, type ResearchSource } from "@gleamsuite/core";
import { Menu, useToast } from "@gleamsuite/ui";
import { ReadForThis } from "@/components/research/ResearchSources";
import { copyText } from "@/lib/clipboard";
import { answerText, splitRequest, type Turn } from "./contextFit";
import { Fixing } from "@/components/code/Fixing";
import { Said } from "@/components/code/Said";
import { BareNote } from "./FactCheck";
import { ShieldNote, useCovered } from "./Shielded";
import { PlaceMap } from "./PlaceMap";
import { PhotoStrip } from "./WebMediaView";
import { VideoCards } from "./WebVideos";

/*
 * The answers on Re:Search as they stand on the page: one after another in full, each question as a heading. The one
 * that is worked on is drawn by AIPanel.tsx with the same parts.
 */

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** From here on it is a paragraph, not a heading. */
const LONG = 180;

export function Question({ text, answering, first }: { text: string; answering?: string | null; /** The one the topic began with. */ first: boolean }) {
  const { request, material } = splitRequest(text);
  const Heading = first ? "h1" : "h2";
  if (!answering && isFix(request)) return <Fixing ask={request} />;
  return (
    <header className="rs-ask" data-long={request.length > LONG || undefined}>
      {answering && <p className="line-clamp-2">Your answer to “{answering}”</p>}
      <Heading title={request.length > LONG ? request : undefined}>{request || "Work handed over from Drive"}</Heading>
      {material && <p>With material handed over from Drive</p>}
    </header>
  );
}

/** "Researched 5 pages": what an answer was made from, by what is kept of it. */
export function madeFrom(turn: Turn | undefined, sources: ReadonlyMap<string, ResearchSource>): string | null {
  const from = (turn?.from ?? []).flatMap((id) => sources.get(id) ?? []).filter((s) => s.kind !== "picture");
  if (from.length) return from.every((s) => s.kind === "file") ? `Read ${count(from.length, "file")}` : `Researched ${count(from.length, from.some((s) => s.kind === "file") ? "source" : "page")}`;
  return turn?.seen?.length ? `Looked at ${count(turn.seen.length, "search result")}` : null;
}

/** One quiet line that opens. */
export function Fold({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rs-fold">
      <button type="button" className="rs-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{label}</span> <ChevronRight size={15} />
      </button>
      {open && <div className="rs-inside gs-rise">{children}</div>}
    </div>
  );
}

/** Whether a click was on the number behind a link, which is drawn at its end, and not on its words. */
export function sourceAt(e: React.MouseEvent): string | null {
  const a = (e.target as Element).closest?.<HTMLAnchorElement>("a[data-n]");
  const last = a?.getClientRects();
  const end = last?.[last.length - 1];
  if (!a || !end || e.detail === 0) return null;
  // As the stylesheet draws it: some 8 pixels a digit, with room around them.
  return e.clientX >= end.right - a.dataset.n!.length * 8 - 18 ? a.getAttribute("href") : null;
}

export function CopyButton({ text }: { text: () => string }) {
  const toast = useToast();
  return (
    <button
      type="button"
      className="rs-round hover:text-text"
      aria-label="Copy"
      title="Copy"
      onClick={async () => {
        const done = await copyText(text());
        toast(done ? "Copied" : "Could not copy", done ? undefined : "error");
      }}
    >
      <Copy size={18} />
    </button>
  );
}

type OnBranch = (key: string, sources: "own" | "all") => Promise<void>;
/** Goes on from one question in a topic of its own. */
export function BranchButton({ turnKey, onBranch }: { turnKey: string; onBranch: OnBranch }) {
  const [busy, setBusy] = React.useState(false);
  const go = (sources: "own" | "all") => {
    setBusy(true);
    void onBranch(turnKey, sources).finally(() => setBusy(false));
  };
  return (
    <Menu
      heading="Go on from here in a new topic"
      trigger={
        <button type="button" className="rs-round hover:text-text" aria-label="Go on from here in a new topic" title="Go on from here in a new topic" disabled={busy}>
          <GitBranch size={18} />
        </button>
      }
      items={[
        { label: "With all sources", hint: "Everything that was read so far comes along", onSelect: () => go("all") },
        { label: "Only with this answer’s", hint: "A fresh start from this question", onSelect: () => go("own") },
      ]}
    />
  );
}

/** Where an answer is from, when there is no list of sources beside it. */
export function FromSites({ turn }: { turn: Turn | undefined }) {
  if (!turn?.sources?.length) return null;
  return (
    <p className="rs-from">
      From{" "}
      {turn.sources.map((s, i) => (
        <React.Fragment key={s.url}>
          {i > 0 && ", "}
          <a href={s.url} target="_blank" rel="noreferrer noopener" title={s.title}>
            {host(s.url)}
          </a>
        </React.Fragment>
      ))}
    </p>
  );
}

interface Shared {
  sources: ReadonlyMap<string, ResearchSource>;
  /** The number of a source in the list beside the answers. */
  number?: (url: string) => number | undefined;
  /** Shows a source in that list, by its address or its id. */
  onSource: (source: { url: string } | { id: string }) => void;
  /** Opens the fact check for an answer; only when its sources are kept. */
  onCheck?: (said: string) => void;
  onBranch?: OnBranch;
}

const Answered = React.memo(function Answered({ turn, at, first, sources, number, onSource, onCheck, onBranch }: Shared & { turn: Turn; /** Its place in the conversation. */ at: number; first: boolean }) {
  const covered = useCovered([turn.ask, turn.said], turn.hid);
  const [peeks, setPeeks] = React.useState(false);
  const said = !!turn.said.trim();
  const made = madeFrom(turn, sources);
  const lead = turn.media?.some((m) => m.lead);
  const photos = !!turn.media?.length && <PhotoStrip media={turn.media} max={5} />;
  return (
    <article className="rs-turn">
      <Question text={(peeks && covered?.[0]) || turn.ask} first={first} />
      {made && (
        <Fold label={made}>
          <ReadForThis turn={turn} sources={sources} onSource={(id) => onSource({ id })} />
        </Fold>
      )}
      {turn.added?.map((text, i) => (
        <p key={i} className="break-words text-sm text-muted">
          You added: {text}
        </p>
      ))}
      {turn.map && <PlaceMap map={turn.map} page />}
      {!turn.map && !lead && photos}
      {said && <ShieldNote hid={turn.hid} peeks={peeks} onPeek={covered ? () => setPeeks(!peeks) : undefined} />}
      {said ? (
        <div
          onClickCapture={(e) => {
            const url = number && sourceAt(e);
            if (!url) return;
            e.preventDefault();
            onSource({ url });
          }}
        >
          <Said turn={at} text={turn.said} instead={peeks ? covered?.[1] : null} streaming={false} number={number} className="gs-answer rs-said text-text" />
        </div>
      ) : (
        !turn.question && !turn.proposed.length && <p className="text-sm text-muted">There was no written answer.</p>
      )}
      {turn.bare && <BareNote why={turn.bare} />}
      {turn.question && <p className="break-words">It asked you: {turn.question}</p>}
      {(turn.map || lead) && photos}
      {!!turn.media?.length && <VideoCards media={turn.media} max={4} />}
      {turn.proposed.length > 0 && (
        <div className="text-sm">
          <p className="font-medium text-muted">{turn.outcome === "applied" ? "Changes made" : turn.outcome === "discarded" ? "Changes you discarded" : "Changes it proposed, not applied"}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {turn.proposed.map((p, i) => (
              <li key={i} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!made && <FromSites turn={turn} />}
      {said && (
        <div className="rs-acts">
          <CopyButton text={() => answerText(turn)} />
          {turn.key && onBranch && <BranchButton turnKey={turn.key} onBranch={onBranch} />}
          {onCheck && !programIn(turn.said) && (
            <button type="button" className="rs-pill" onClick={() => onCheck(turn.said)}>
              <SearchCheck size={17} className="text-accent" /> Check the facts
            </button>
          )}
        </div>
      )}
    </article>
  );
});

/** So many are there at once in a long conversation; the ones before them come when they are asked for. */
const AT_FIRST = 5;

/** Everything before the question in front. */
export function PageTurns({ turns, onLook, ...shared }: Shared & { turns: Turn[]; /** Reading back stops the view from following new text. */ onLook: () => void }) {
  const [all, setAll] = React.useState(false);
  const hidden = all ? 0 : Math.max(0, turns.length - AT_FIRST);
  // What was there stays where it is while the older ones come in above it.
  const top = React.useRef<HTMLDivElement>(null);
  const before = React.useRef<{ box: HTMLElement; high: number; at: number } | null>(null);
  React.useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (was) was.box.scrollTop = was.at + was.box.scrollHeight - was.high;
  }, [all]);
  return (
    <div ref={top}>
      {hidden > 0 && (
        <button
          type="button"
          className="rs-pill mb-6 mt-2 text-muted"
          onClick={() => {
            onLook();
            const box = top.current?.closest<HTMLElement>(".rs-scroll");
            if (box) before.current = { box, high: box.scrollHeight, at: box.scrollTop };
            setAll(true);
          }}
        >
          Show {count(hidden, "earlier question")}
        </button>
      )}
      {turns.slice(hidden).map((t, i) => (
        <Answered key={t.key ?? hidden + i} turn={t} at={hidden + i} first={hidden + i === 0} {...shared} />
      ))}
    </div>
  );
}
