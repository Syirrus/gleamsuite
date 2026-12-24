"use client";
import * as React from "react";
import { ArrowRight, Check, CircleQuestionMark, ExternalLink, FileText, PencilLine, Search, SearchCheck, TriangleExclamationPoint, X } from "lucide-react";
import { BARE_ANSWER, CORRECTION_CHARS, CORRECTION_SOURCE_CHARS, checkFacts, checkedDocument, correctionRequest, type AIReferences, type Correction, type FactLine, type FactPlace, type FactSource, type ResearchCheck, type WebResult } from "@gleamsuite/core";
import { Button, Dialog, Field, Input, Textarea, cn } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

/** What the person said about a sentence after reading it. */
export type Verdict = "checked" | "wrong" | Omit<Correction, "text">;

/** Verdicts as they are kept with research. */
export const verdictsOf = (checks: ResearchCheck[]): [string, Verdict][] =>
  checks.map((c) => [c.text, c.verdict === "corrected" ? { note: c.note ?? "", ...(c.source ? { source: c.source } : {}), ...(c.sent ? { sent: true } : {}) } : c.verdict]);
export const correctionsIn = (verdicts: ReadonlyMap<string, Verdict>): Correction[] => [...verdicts].flatMap(([text, v]) => (typeof v === "object" ? [{ text, ...v }] : []));
/** What the person settled counts as a source for the answers after it, and says that it is theirs. */
const withYours = (all: FactSource[], verdicts: ReadonlyMap<string, Verdict>): FactSource[] => [...all, ...correctionsIn(verdicts).map((c) => ({ title: "Your correction", text: c.note, yours: true }))];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Pages and search results as texts to check against. A page that was not read still has its short description. */
export function webSources(results: WebResult[]): FactSource[] {
  return results.flatMap((r) => {
    const text = r.text ?? r.snippet;
    return text ? [{ title: r.title, url: r.url, text, ...(r.date ? { date: r.date } : {}), ...(r.text ? {} : { partial: true }) }] : [];
  });
}

/** The files in what the assistant got back from reading some in Drive. */
export function fileSources(result: string): FactSource[] {
  return [...result.matchAll(/^#\d+ ([^\n]*?)(?: \([^\n]*\))?:\n<file_content>\n([\s\S]*?)\n<\/file_content>/gm)].map((m) => ({ title: m[1]!, text: m[2]! }));
}

export const sameSource = (a: FactSource, b: FactSource) => (a.url || b.url ? a.url === b.url : a.fileId || b.fileId ? a.fileId === b.fileId : a.title === b.title);

/** Adds texts to those gathered in this conversation. A page read twice for different things keeps both parts. */
export function gather(now: FactSource[], more: FactSource[]): FactSource[] {
  const out = [...now];
  for (const s of more) {
    const i = out.findIndex((o) => sameSource(o, s));
    if (i < 0) out.push(s);
    else if (out[i]!.partial && !s.partial) out[i] = s;
    else if (!s.partial && !out[i]!.text.includes(s.text)) out[i] = { ...out[i]!, text: `${out[i]!.text}\n…\n${s.text}` };
  }
  return out;
}

/** What is kept in Research has all of a text; what was at hand comes on top where it is not kept. */
const withKept = (kept: FactSource[], now: FactSource[]): FactSource[] => [...kept, ...now.filter((s) => !kept.some((k) => (sameSource(k, s) && !k.partial) || (k.own && !s.url && k.title === s.title)))];
/** Comparing with more text than this would hold up the page just for the number on a button. */
const COUNTED_CHARS = 1_500_000;

/** Said by the app under an answer without a source: a model does not always admit it. */
export function BareNote({ why, onLookUp }: { why: keyof typeof BARE_ANSWER; onLookUp?: () => void }) {
  return (
    <p className="gs-rise flex items-start gap-1.5 text-xs text-muted">
      <CircleQuestionMark size={13} className="mt-0.5 shrink-0 text-danger" />
      <span>
        {BARE_ANSWER[why]}
        {onLookUp && (
          <>
            {" "}
            <button type="button" onClick={onLookUp} className="font-medium text-accent underline-offset-2 hover:underline">
              Look it up
            </button>
          </>
        )}
      </span>
    </p>
  );
}

const list = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));

/** What a sentence's mark means, in words. */
const explain = (line: FactLine): string =>
  line.links
    ? `${line.links.length === 1 ? "The link leads to a page that was" : "The links lead to pages that were"} not among those read or found, so ${line.links.length === 1 ? "the address" : "the addresses"} may be made up: ${list(line.links)}.${line.state === "missing" && !line.figures.length ? "" : ` ${explainNames(line)}`}`
    : explainNames(line);

const explainNames = (line: FactLine): string =>
  line.names ? `The ${line.names.length === 1 ? "name" : "names"} ${list(line.names.map((n) => `“${n}”`))} ${line.names.length === 1 ? "is" : "are"} in none of the sources${line.language ? ". It may be a translation" : ", so it may be made up"}. ${explainRest(line)}` : explainRest(line);

function explainRest(line: FactLine): string {
  const are = (what: string[]) => `${list(what)} ${what.length === 1 ? "is" : "are"}`;
  const lost = line.figures.filter((f) => !f.found);
  if (lost.length) {
    const quoted = lost.filter((f) => f.text.startsWith("“")).map((f) => f.text);
    const nowhere = lost.filter((f) => !f.elsewhere && !f.text.startsWith("“")).map((f) => f.text);
    const elsewhere = lost.filter((f) => f.elsewhere).map((f) => f.text);
    return [
      nowhere.length ? `${are(nowhere)} not in the sources.` : "",
      elsewhere.length ? `${are(elsewhere)} in the sources, but not beside what this sentence says.` : "",
      quoted.length ? `${are(quoted)} not in the sources word for word${line.language ? ". It may be a translation" : ""}.` : "",
      line.places.length && !elsewhere.length ? "This is the closest passage." : "",
    ]
      .filter(Boolean)
      .join(" ");
  }
  // Only the name of a source, which was said before this.
  if (line.state === "missing") return "";
  if (line.mixed) return `Possibly mixed up. ${line.mixed.map((m) => `The source has ${m.text}, but beside something else; ${m.instead} stands beside what this sentence says.`).join(" ")}`;
  if (line.opposite) return "The source may say the opposite. Compare the two closely.";
  if (line.state === "none" && line.language) return `The page it points to is in ${line.language}, so its words could not be compared. Read it there, or ask the assistant.`;
  if (line.state === "none") return `No passage says this in similar words. It may be the model's own knowledge, or made up.${line.strange ? ` In none of the sources: ${list(line.strange)}.` : ""}${line.unlike ? ` Some sources are in ${line.unlike}, and their words could not be compared.` : ""}`;
  if (line.state === "found" && line.language) return `${are(line.figures.map((f) => f.text))} in the source. It is in ${line.language}, so the words around ${line.figures.length === 1 ? "it" : "them"} could not be compared.`;
  if (line.state === "found") return `${list(line.figures.map((f) => f.text))} ${line.figures.length === 1 ? "is" : "are"} in the sources, beside the same subject.`;
  return "The closest passage. There is no figure or quote to look up, so compare the two yourself.";
}

/** Something a person should see before the rest: a figure, a quote or a "not" that does not fit the source. */
const wrongLooking = (l: FactLine) => l.look && l.state !== "none";

/** The passage in its source, with what fits the sentence marked. */
function Passage({ source, place }: { source: FactSource; place: FactPlace }) {
  const [whole, setWhole] = React.useState(false);
  const mark = React.useRef<HTMLElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  // The marked words come into view without moving the page around them.
  React.useLayoutEffect(() => {
    if (box.current && mark.current) box.current.scrollTop = Math.max(0, mark.current.offsetTop - box.current.offsetTop - 72);
  }, [place, whole]);
  const from = whole ? 0 : Math.max(0, source.text.lastIndexOf("\n", Math.max(0, place.start - 260)) + 1, place.start - 420);
  const next = source.text.indexOf("\n", place.end + 260);
  const to = whole ? source.text.length : Math.min(next < 0 ? source.text.length : next, place.end + 420);
  const url = source.url && (place.page && place.page > 1 && !source.url.includes("#") ? `${source.url}#page=${place.page}` : source.url);
  const about = [source.url ? host(source.url) : source.yours ? "What you wrote in this research" : "Your file", place.page ? `page ${place.page}` : "", source.date ?? "", source.partial ? "only the search result, the page was not read" : ""].filter(Boolean).join(" · ");
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-border px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="line-clamp-2 text-sm font-medium leading-snug">{source.title}</p>
          <p className="mt-0.5 text-xs text-muted">{about}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end">
          {source.copy && (
            <a href={`${source.copy}${place.page ? `#page=${place.page}` : ""}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-accent hover:underline">
              Saved copy <FileText size={12} />
            </a>
          )}
          {url ? (
            <a href={url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-accent hover:underline">
              {source.copy ? "On the web" : "Open"} <ExternalLink size={12} />
            </a>
          ) : (
            !source.copy && <FileText size={15} className="mt-0.5 text-muted" />
          )}
        </div>
      </div>
      <div ref={box} className="relative max-h-72 overflow-y-auto whitespace-pre-wrap break-words px-3.5 py-3 text-[13px] leading-6 text-muted">
        {from > 0 && "… "}
        {source.text.slice(from, place.start)}
        <mark ref={mark} className="rounded bg-accent/15 px-0.5 text-text [box-decoration-break:clone]">
          {source.text.slice(place.start, place.end)}
        </mark>
        {source.text.slice(place.end, to)}
        {to < source.text.length && " …"}
      </div>
      {(whole || from > 0 || to < source.text.length) && (
        <button type="button" onClick={() => setWhole(!whole)} className="w-full border-t border-border px-3.5 py-2 text-left text-xs text-muted transition-colors hover:bg-surface-2 hover:text-text">
          {whole ? "Show only the passage" : "Show all of the text that was read"}
        </button>
      )}
    </div>
  );
}

/** The end of the way: the checked answer as a document, which says what was and was not looked at. */
function SaveChecked({ open, still, onSave }: { open: number; still: number; onSave: () => Promise<string> }) {
  const [state, setState] = React.useState<{ busy?: boolean; href?: string; failed?: string }>({});
  const run = async () => {
    setState({ busy: true });
    try {
      setState({ href: await onSave() });
    } catch (err) {
      setState({ failed: errorMessage(err) });
    }
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-xl border border-border bg-surface px-3.5 py-3 md:col-span-2">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium">{state.href ? "Saved in My Drive" : "Done checking?"}</p>
        <p className={cn("mt-0.5 text-xs leading-relaxed", state.failed ? "text-danger" : "text-muted")} role="status">
          {state.failed ??
            (state.href
              ? "Your verdicts, corrections and the sources are at the end of the document."
              : still
                ? `${still === 1 ? "1 sentence" : `${still} sentences`} you corrected or marked wrong ${still === 1 ? "is" : "are"} still in this answer. Rewrite it first, or the document will say so.`
                : open
                  ? `Keep this answer as a document, with your verdicts and the sources at the end. ${open === 1 ? "1 sentence has" : `${open} sentences have`} not been looked at, and it will say so.`
                  : "Keep this answer as a document, with your verdicts and the sources at the end.")}
        </p>
      </div>
      {state.href ? (
        <a href={state.href} className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-accent hover:underline">
          Open the document <ArrowRight size={14} />
        </a>
      ) : (
        <Button variant={open || still ? "secondary" : "primary"} disabled={state.busy} onClick={() => void run()}>
          <FileText size={15} /> {state.busy ? "Saving" : "Save as document"}
        </Button>
      )}
    </div>
  );
}

/** Asks for what is not right in the person's own words. How to put it to the assistant is not theirs to know. */
function CorrectionForm({ was, found, file, onSave, onCancel }: { was: Omit<Correction, "text"> | null; /** The source beside the sentence, where they most likely found it. */ found: string; file: boolean; onSave: (c: Omit<Correction, "text">, now: boolean) => void; onCancel: () => void }) {
  const [note, setNote] = React.useState(was?.note ?? "");
  const [source, setSource] = React.useState(was ? (was.source ?? "") : found);
  const made = { note: note.trim(), ...(source.trim() ? { source: source.trim() } : {}) };
  return (
    <form
      className="gs-rise space-y-3 rounded-xl border border-border bg-surface px-3.5 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (made.note) onSave(made, true);
      }}
    >
      <Field label="Tell your assistant what is wrong, or how to say it instead">
        <Textarea
          autoFocus
          rows={4}
          maxLength={CORRECTION_CHARS}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={"This is overstated. The study found it only in people who smoke.\n\nOr paste what the source says."}
        />
      </Field>
      <Field label="Where you found it (optional)" hint="The assistant opens it and checks that it says so.">
        <Input maxLength={CORRECTION_SOURCE_CHARS} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Link or name of the source" />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={!made.note}>
          {file ? "Correct the file" : "Rewrite the answer"}
        </Button>
        <Button size="sm" disabled={!made.note} onClick={() => onSave(made, false)}>
          Save and check more
        </Button>
        <Button size="sm" variant="ghost" className="text-muted hover:text-text" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * The answer beside the texts it came from. The app finds the passages and points out what it cannot find; whether
 * something is true is the person's to say.
 */
export function FactCheckDialog({
  answer, sources, refIds, load, verdicts, file = false, whole = false, top, save, onVerdict, onAsk, onClose,
}: {
  answer: string;
  /** What was read for this conversation. */
  sources: FactSource[];
  /** Attached files, whose text is fetched when the check opens. */
  refIds: string[];
  /** Fetches what is kept in Research: all of each text, where the assistant may have had only a part. */
  load?: () => Promise<FactSource[]>;
  verdicts: ReadonlyMap<string, Verdict>;
  /** A file is checked rather than an answer: a correction changes the places it is about. */
  file?: boolean;
  /** Several answers at once: there is no one answer to write again or to save. */
  whole?: boolean;
  /** Above the answer: what else could be checked. */
  top?: React.ReactNode;
  /** Keeps the answer as a document of this name, and gives back where it opens. */
  save?: { title: string; run: (name: string, markdown: string) => Promise<string> };
  onVerdict: (sentence: string, verdict: Verdict | null) => void;
  /** Sends a request to the assistant. */
  onAsk: (text: string) => void;
  onClose: () => void;
}) {
  const [files, setFiles] = React.useState<FactSource[] | null>(refIds.length ? null : []);
  const [unread, setUnread] = React.useState(false);
  React.useEffect(() => {
    if (!refIds.length) return;
    let live = true;
    api<AIReferences>("/ai/references", { body: { ids: refIds, text: true } })
      .then((r) => live && setFiles((r.texts ?? []).map((t) => ({ title: t.name, fileId: t.id, text: t.text }))))
      .catch(() => {
        if (!live) return;
        setUnread(true);
        setFiles([]);
      });
    return () => {
      live = false;
    };
  }, [refIds]);

  const [kept, setKept] = React.useState<FactSource[] | null>(load ? null : []);
  React.useEffect(() => {
    if (!load) return;
    let live = true;
    // Without them the check still runs on what is at hand here.
    load().then((s) => live && setKept(s), () => live && setKept([]));
    return () => {
      live = false;
    };
  }, [load]);

  const all = React.useMemo(() => withYours(withKept(kept ?? [], gather(sources, files ?? [])), verdicts), [sources, files, kept, verdicts]);
  const result = React.useMemo(() => (files && kept ? checkFacts(answer, all) : null), [answer, all, files, kept]);
  // A correction counts as a source from then on, which can settle its own sentence and others. The goal stays as it
  // was set all the same: what stood out before that was a decision to make, and now it is one that was made.
  const before = React.useMemo(() => {
    if (!result || !files || !kept) return null;
    return all.some((s) => s.yours) ? checkFacts(answer, all.filter((s) => !s.yours)) : result;
  }, [answer, all, files, kept, result]);
  /** What stood out, in the order it is read. */
  const goal = React.useMemo(() => (result?.lines ?? []).flatMap((l, i) => (l.look || before?.lines[i]?.look ? [i] : [])), [result, before]);
  /** The number each sentence carries, the same in the text, in the row under the bar and beside its source. */
  const numbers = React.useMemo(() => {
    const at = new Map<number, number>();
    result?.lines.forEach((l, i) => l.state !== "skip" && at.set(i, at.size + 1));
    return at;
  }, [result]);
  const open = (i: number) => !!result?.lines[i]?.look && !verdicts.has(result.lines[i]!.text);
  const left = goal.filter(open);
  const done = goal.length - left.length;
  const [picked, setPicked] = React.useState<number | null>(null);
  // Opens on the first sentence that needs a look, and stays where the person goes from there.
  const [began, setBegan] = React.useState<number | null>(null);
  if (result && began === null) setBegan(left[0] ?? result.lines.findIndex((l) => l.state !== "skip"));
  const at = picked ?? began ?? -1;
  const line = result?.lines[at];
  const [shown, setShown] = React.useState(0);
  const [writing, setWriting] = React.useState(false);
  const verdict = line && verdicts.get(line.text);
  const correction = typeof verdict === "object" ? verdict : null;
  /** The corrections to what is checked here that the assistant did not have yet. In a file the old sentence shows that by still being there. */
  const corrections = React.useMemo(() => {
    const here = new Set(result?.lines.map((l) => l.text));
    return correctionsIn(verdicts).filter((c) => here.has(c.text) && (file || !c.sent));
  }, [verdicts, result, file]);
  /** Marked as wrong and still there. With several answers that may be long settled in a later one. */
  const wrong = React.useMemo(() => (whole ? [] : [...new Set((result?.lines ?? []).filter((l) => verdicts.get(l.text) === "wrong").map((l) => l.text))].map((text) => ({ text }))), [verdicts, result, whole]);
  const pending = corrections.length + wrong.length;
  const send = (list: Correction[]) => {
    for (const { text, ...c } of list) onVerdict(text, { ...c, sent: true });
    onAsk(correctionRequest([...list, ...wrong.filter((w) => !list.some((c) => c.text === w.text))], file ? "file" : "answer"));
  };
  const pick = (i: number) => {
    if (i === at) return;
    setPicked(i);
    setShown(0);
    setWriting(false);
  };
  const marks = React.useRef(new Map<number, HTMLElement>());
  const row = React.useRef<HTMLDivElement>(null);
  // The number in hand stays in sight where the row scrolls. Only the row moves, never the text under it.
  React.useEffect(() => {
    const el = row.current;
    const chip = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && chip) el.scrollTo({ left: chip.offsetLeft - el.clientWidth / 2 + chip.offsetWidth / 2, top: chip.offsetTop - el.clientHeight / 2 + chip.offsetHeight / 2, behavior: "smooth" });
  }, [at]);
  const go = (i: number) => {
    pick(i);
    marks.current.get(i)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const next = () => {
    const i = left.find((n) => n > at) ?? left[0];
    if (i !== undefined) go(i);
  };
  const say = (v: Verdict) => line && onVerdict(line.text, verdicts.get(line.text) === v ? null : v);
  const place = line?.places[Math.min(shown, line.places.length - 1)];

  const sentence = (i: number) => {
    const l = result!.lines[i]!;
    if (l.state === "skip") return <span key={i}>{l.text} </span>;
    const verdict = verdicts.get(l.text);
    const flagged = l.look && !verdict;
    return (
      <React.Fragment key={i}>
        <button
          type="button"
          ref={(el) => {
            if (el) marks.current.set(i, el);
            else marks.current.delete(i);
          }}
          aria-pressed={i === at}
          onClick={() => pick(i)}
          className={cn(
            "inline rounded px-0.5 text-left transition-colors [box-decoration-break:clone] focus-visible:outline-2 focus-visible:outline-accent",
            i === at ? "bg-accent/15" : "hover:bg-surface-2",
            flagged && (wrongLooking(l) ? "underline decoration-danger decoration-wavy decoration-1 underline-offset-4" : "underline decoration-muted decoration-dotted decoration-1 underline-offset-4"),
            verdict === "wrong" && "text-muted line-through",
          )}
        >
          <span
            className={cn(
              "mr-1.5 inline-flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full px-1 align-[1px] text-[11px] font-medium leading-none tabular-nums no-underline",
              flagged ? (wrongLooking(l) ? "bg-danger text-surface" : "bg-muted text-surface") : verdict ? "bg-accent/15 text-accent" : "bg-surface-2 text-muted",
            )}
          >
            {numbers.get(i)}
          </span>
          {typeof verdict === "object" ? (
            <>
              <s className="text-muted">{l.text}</s> <span>{verdict.note}</span>
              <Check size={13} className="ml-1 inline align-[-2px] text-accent" aria-label="Right, the way you corrected it" />
            </>
          ) : (
            l.text
          )}
          {verdict === "checked" ? (
            <Check size={13} className="ml-1 inline align-[-2px] text-accent" aria-label="You checked this" />
          ) : verdict === "wrong" ? (
            <X size={13} className="ml-1 inline align-[-2px] text-danger" aria-label="You marked this as wrong" />
          ) : verdict ? null : wrongLooking(l) ? (
            <TriangleExclamationPoint size={13} className="ml-1 inline align-[-2px] text-danger" aria-label={l.links ? "A link to a page that was not read" : l.state === "missing" ? "Not found in the sources" : l.names ? "A name that is not in the sources" : l.mixed ? "Possibly mixed up" : "May say the opposite"} />
          ) : l.state === "none" ? (
            <CircleQuestionMark size={13} className="ml-1 inline align-[-2px] text-muted" aria-label="No source" />
          ) : l.state === "found" ? (
            <Check size={13} className="ml-1 inline align-[-2px] text-muted" aria-label="Found in the sources" />
          ) : null}
        </button>{" "}
      </React.Fragment>
    );
  };

  const detail = line && (
    <div key={at} className="gs-rise space-y-3">
      {numbers.has(at) && <p className="hidden text-xs font-medium text-muted md:block">Sentence {numbers.get(at)}</p>}
      <p className="text-sm leading-relaxed">{explain(line)}</p>
      {line.places.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Passages">
          {line.places.map((p, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={p === place}
              onClick={() => setShown(i)}
              className={cn("max-w-44 truncate rounded-full border px-2.5 py-1 text-xs transition-colors", p === place ? "border-accent bg-accent/10 text-accent" : "border-border text-muted hover:text-text")}
            >
              {all[p.source]!.url ? host(all[p.source]!.url!) : all[p.source]!.title}
              {p.page ? `, page ${p.page}` : ""}
            </button>
          ))}
        </div>
      )}
      {place && <Passage key={`${place.source}-${place.start}`} source={all[place.source]!} place={place} />}
      {writing ? (
        <CorrectionForm
          key={line.text}
          was={correction}
          found={place && !all[place.source]!.yours ? (all[place.source]!.url ?? all[place.source]!.title) : ""}
          file={file}
          onSave={(c, now) => {
            setWriting(false);
            if (now) send([...corrections.filter((o) => o.text !== line.text), { text: line.text, ...c }]);
            else onVerdict(line.text, c);
          }}
          onCancel={() => setWriting(false)}
        />
      ) : correction ? (
        <div className="space-y-2.5 rounded-xl border border-accent/40 bg-accent/5 px-3.5 py-3">
          <p className="flex items-center gap-1.5 text-xs font-medium text-accent">
            <Check size={13} /> Right, the way you corrected it
          </p>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{correction.note}</p>
          {correction.source && <p className="truncate text-xs text-muted">{/^https?:\/\//i.test(correction.source) ? <a href={correction.source} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">{host(correction.source)}</a> : correction.source}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button size="sm" onClick={() => setWriting(true)}>
              <PencilLine size={13} /> Change it
            </Button>
            <Button size="sm" variant="ghost" className="text-muted hover:text-text" onClick={() => onVerdict(line.text, null)}>
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={verdict === "checked" ? "primary" : "secondary"} aria-pressed={verdict === "checked"} onClick={() => say("checked")}>
              <Check size={13} /> {verdict === "checked" ? "Checked" : "It is right"}
            </Button>
            <Button size="sm" variant={verdict === "wrong" ? "danger" : "secondary"} aria-pressed={verdict === "wrong"} onClick={() => say("wrong")}>
              <X size={13} /> {verdict === "wrong" ? "Marked wrong" : "It is wrong"}
            </Button>
            <Button size="sm" onClick={() => setWriting(true)}>
              <PencilLine size={13} /> Add a correction
            </Button>
          </div>
          {(line.look || verdict === "wrong") && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              Not sure?
              <Button
                size="sm"
                variant="ghost"
                className="text-accent"
                onClick={() =>
                  onAsk(
                    verdict === "wrong"
                      ? `This is wrong: "${line.text}" Look it up again and correct your answer.`
                      : `Where does this come from: "${line.text}" Look it up, and correct your answer if it does not hold.`,
                  )
                }
              >
                <Search size={13} /> Let the assistant look it up
              </Button>
            </p>
          )}
        </>
      )}
    </div>
  );

  return (
    <Dialog open onClose={onClose} title="Check the facts" width="max-w-5xl">
      {top}
      {!result ? (
        <p className="gs-shimmer py-10 text-center text-sm font-medium">{files ? "Getting the sources" : "Reading the attached files"}</p>
      ) : !result.checked ? (
        <p className="py-10 text-center text-sm text-muted">There is nothing in this answer to check against the sources.</p>
      ) : (
        <div className="grid gap-x-6 gap-y-5 md:grid-cols-2">
          <section aria-label="The answer" className="min-w-0 space-y-3">
            <div className="sticky -top-4 z-10 -mt-4 space-y-2 border-b border-border bg-surface pb-3 pt-4">
              <div className="flex min-h-8 items-center justify-between gap-2">
                <p className="text-sm" role="status">
                  {left.length ? (
                    <>
                      <span className="font-medium tabular-nums">
                        {done} of {goal.length} done
                      </span>
                      <span className="text-muted"> · {left.length} to go</span>
                    </>
                  ) : goal.length ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-accent">
                      <Check size={15} /> {goal.length === 1 ? "Done" : `All ${goal.length} done`}
                    </span>
                  ) : (
                    `Nothing stood out in ${plural(result.checked, "sentence")}`
                  )}
                </p>
                {(left.length > 1 || (left.length === 1 && !open(at))) && (
                  <Button size="sm" onClick={next}>
                    Next <ArrowRight size={13} />
                  </Button>
                )}
                {/* With everything decided, what is left to do takes the place of Next. */}
                {goal.length > 0 && !left.length && pending > 0 && !writing && (
                  <Button size="sm" variant="primary" onClick={() => send(corrections)}>
                    {file ? "Correct the file" : "Rewrite the answer"}
                  </Button>
                )}
              </div>
              {goal.length > 0 && (
                <>
                  <div role="progressbar" aria-label="Sentences you have looked at" aria-valuemin={0} aria-valuemax={goal.length} aria-valuenow={done} className="h-2 overflow-hidden rounded-full bg-surface-2">
                    <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-out" style={{ width: `${(done / goal.length) * 100}%` }} />
                  </div>
                  <div role="group" aria-label="Sentences that stood out" ref={row} className="relative flex max-h-[4.25rem] flex-wrap gap-1.5 overflow-y-auto p-0.5 max-md:flex-nowrap max-md:overflow-x-auto max-md:[scrollbar-width:none]">
                    {goal.map((i) => {
                      const settled = !open(i);
                      return (
                        <button
                          key={i}
                          type="button"
                          aria-pressed={i === at}
                          aria-label={`Sentence ${numbers.get(i)}, ${settled ? "done" : "needs a look"}`}
                          title={result.lines[i]!.text}
                          onClick={() => go(i)}
                          className={cn(
                            "inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-full border px-2 text-xs font-medium tabular-nums transition-colors",
                            settled ? "border-accent/40 bg-accent/10 text-accent" : wrongLooking(result.lines[i]!) ? "border-danger/50 text-danger hover:border-danger" : "border-border text-text hover:border-muted",
                            i === at && "ring-2 ring-accent/50",
                          )}
                        >
                          {settled && <Check size={11} />} {numbers.get(i)}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
            {goal.length > 0 && result.checked > goal.length && (
              <p className="text-xs text-muted">
                {plural(result.checked, "sentence")} in all. Nothing stood out in the other {result.checked - goal.length}.
              </p>
            )}
            {pending > 0 && !writing && (left.length > 0 || !goal.length) && (
              <div className="gs-rise flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/5 px-3.5 py-2.5">
                <p className="text-sm">{[corrections.length ? `${plural(corrections.length, "correction")} saved` : "", wrong.length ? `${wrong.length} marked wrong` : ""].filter(Boolean).join(", ")}</p>
                <Button size="sm" variant="primary" onClick={() => send(corrections)}>
                  {file ? "Correct the file" : "Rewrite the answer"}
                </Button>
              </div>
            )}
            {unread && <p className="text-xs text-danger">The attached files could not be read, so nothing was compared with them.</p>}
            <div className="space-y-2 text-sm leading-7">
              {result.blocks.map((b, n) => (
                <React.Fragment key={n}>
                  {b.kind === "heading" ? (
                    <h3 className="pt-1 font-semibold leading-6">{b.lines.map((i) => result.lines[i]!.text).join(" ")}</h3>
                  ) : b.kind === "item" ? (
                    <p className="relative pl-4 before:absolute before:left-1 before:text-muted before:content-['•']">{b.lines.map(sentence)}</p>
                  ) : (
                    <p className={cn(b.kind === "row" && "border-b border-border pb-1.5", b.kind === "row" && result.lines[b.lines[0]!]!.state === "skip" && "font-medium")}>{b.lines.map(sentence)}</p>
                  )}
                  {/* On a phone the source opens right under its sentence. */}
                  {b.lines.includes(at) && <div className="border-l-2 border-accent/50 py-1 pl-3 leading-normal md:hidden">{detail}</div>}
                </React.Fragment>
              ))}
            </div>
          </section>
          <section aria-label="Where it comes from" aria-live="polite" className="hidden min-w-0 md:sticky md:top-0 md:block md:self-start">
            {detail}
          </section>
          {save && (
            <SaveChecked
              open={left.length}
              still={pending}
              onSave={() => save.run(save.title, checkedDocument({ title: save.title, answer, sources: all, checks: [...verdicts].map(([text, v]) => (typeof v === "object" ? { text, verdict: "corrected" as const, ...v } : { text, verdict: v })), at: new Date() }))}
            />
          )}
          <p className="text-xs leading-relaxed text-muted md:col-span-2">
            The app compared the words, figures and quotes with {plural(all.filter((s) => !s.own && !s.yours).length, "source")}. No AI took part. It shows what was found, not what is true: a source can be wrong too.
          </p>
        </div>
      )}
    </Dialog>
  );
}

/** The small round buttons over the search box and under answers. */
export const PILL = "gs-rise inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text transition-colors hover:border-accent/60 hover:text-accent";

/** The way to the check looks the same wherever it is. */
export function CheckFactsButton({ onClick, children }: { onClick: () => void; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={PILL}
    >
      <SearchCheck size={14} className="text-accent" /> Check the facts
      {children}
    </button>
  );
}

/** The way in, under an answer. It says how much stood out, so nobody has to open it to find out. */
export function FactCheckButton({ answer, sources, files, load, verdicts, short, onClick }: { answer: string; /** On the search page, where a narrow screen shows the number alone. */ short?: boolean; sources: FactSource[]; files: boolean; /** As for the check itself: the assistant had parts of these, and the rest counts too. */ load?: () => Promise<FactSource[]>; verdicts: ReadonlyMap<string, Verdict>; onClick: () => void }) {
  const [flagged, setFlagged] = React.useState<string[] | null>(null);
  const now = React.useRef(verdicts);
  now.current = verdicts;
  React.useEffect(() => {
    setFlagged(null);
    // With files attached the count would be wrong before their text is here; the check itself fetches it.
    if (files || !sources.length) return;
    let live = true;
    const t = setTimeout(async () => {
      const all = withKept((await load?.().catch(() => [])) ?? [], sources);
      if (!live || all.reduce((n, s) => n + s.text.length, 0) > COUNTED_CHARS) return;
      setFlagged(checkFacts(answer, withYours(all, now.current)).lines.filter((l) => l.look).map((l) => l.text));
    }, 50);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [answer, sources, files, load]);
  const left = flagged?.filter((s) => !verdicts.has(s)).length ?? 0;
  return (
    <CheckFactsButton onClick={onClick}>
      {left > 0 && (
        <span className="font-normal text-danger">
          {left}
          <span className={short ? "@max-[30rem]:sr-only" : undefined}> {left === 1 ? "needs" : "need"} a look</span>
        </span>
      )}
      {flagged && !flagged.length && <span className="font-normal text-muted">nothing stood out</span>}
    </CheckFactsButton>
  );
}
