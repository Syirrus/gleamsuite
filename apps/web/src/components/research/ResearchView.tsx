"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Copy, Download, FilePlus2, Ellipsis, Pencil, RotateCcw, SearchCheck, Sparkles, Trash2 } from "lucide-react";
import { formatBytes, researchDay, type Research, type ResearchSource, type ResearchTurn } from "@gleamsuite/core";
import { Button, IconButton, Menu, useToast } from "@gleamsuite/ui";
import { useAssistant } from "@/components/assistant/context";
import { KindIcon } from "@/components/drive/KindIcon";
import { BareNote } from "@/components/editor/FactCheck";
import { PlaceMap } from "@/components/editor/PlaceMap";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { PhotoStrip } from "@/components/editor/WebMediaView";
import { VideoCards } from "@/components/editor/WebVideos";
import { answerText, splitRequest } from "@/components/editor/contextFit";
import { ApiError, errorMessage } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { RESEARCH_CHANGED, deleteResearch, fetchResearch, trashResearch } from "@/lib/research";
import { CheckResearch } from "./CheckResearch";
import { ReadForThis, ResearchSources } from "./ResearchSources";
import { MakeDialog, MAKES } from "./MakeDialog";
import { RenameDialog, plural, useTrashResearch } from "./ResearchList";

function Question({ turn: { n, at, turn }, sources, numbers, onCheck }: { turn: ResearchTurn; sources: Map<string, ResearchSource>; /** The number of each question, by the key of its exchange. */ numbers: Map<string, number>; onCheck: () => void }) {
  const toast = useToast();
  const back = (turn.back ?? []).flatMap((key) => numbers.get(key) ?? []).sort((a, b) => a - b);
  const gone = (turn.back?.length ?? 0) - back.length;
  const asked = splitRequest(turn.ask).request;
  return (
    <article id={`question-${n}`} className="scroll-mt-4 space-y-3">
      <header>
        <p className="text-xs text-muted">
          Question {n} · {researchDay(at)}
        </p>
        <h2 className="mt-0.5 whitespace-pre-wrap break-words text-lg font-semibold leading-snug">{asked}</h2>
        {turn.added?.map((text, i) => (
          <p key={i} className="mt-1 break-words text-sm text-muted">
            You added: {text}
          </p>
        ))}
      </header>
      {turn.map && <PlaceMap map={turn.map} page />}
      {!!turn.media?.length && <PhotoStrip media={turn.media} max={5} />}
      {turn.said.trim() ? <StreamedMarkdown text={turn.said} streaming={false} className="gs-answer text-[15px] leading-7" /> : <p className="text-sm text-muted">{turn.question ? "" : "There was no written answer."}</p>}
      {turn.bare && <BareNote why={turn.bare} />}
      {turn.question && <p className="break-words text-sm">It asked you: {turn.question}</p>}
      {!!turn.media?.length && <VideoCards media={turn.media} max={4} />}
      {!!turn.with?.length && (
        <p className="text-xs text-muted">
          With your research{" "}
          {turn.with.map((w, i) => (
            <React.Fragment key={w.id}>
              {i > 0 && ", "}
              <Link href={`/research/${w.id}`} className="text-text underline-offset-2 hover:underline">
                {w.title}
              </Link>
            </React.Fragment>
          ))}
        </p>
      )}
      {turn.proposed.length > 0 && (
        <div className="text-xs text-muted">
          <p className="font-medium">{turn.outcome === "applied" ? "Changes made" : turn.outcome === "discarded" ? "Changes you turned down" : "Changes it suggested, not made"}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {turn.proposed.map((p, i) => (
              <li key={i} className="break-words">
                {p}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(back.length > 0 || gone > 0) && (
        <p className="text-xs text-muted">
          Went back to {!back.length ? (gone === 1 ? "an earlier answer that is" : `${gone} earlier answers that are`) + " not in this research" : back.length > 1 ? "answers " : "answer "}
          {back.map((b, i) => (
            <React.Fragment key={b}>
              {i > 0 && (i === back.length - 1 ? " and " : ", ")}
              <a href={`#question-${b}`} className="tabular-nums text-text underline-offset-2 hover:underline">
                {b}
              </a>
            </React.Fragment>
          ))}
          {back.length > 0 && gone > 0 && `, and to ${gone === 1 ? "one that is" : `${gone} that are`} not in this research`}
        </p>
      )}
      <ReadForThis turn={turn} sources={sources} />
      {turn.said.trim() && (
        <div className="flex flex-wrap gap-4 text-xs text-muted">
          <button type="button" onClick={onCheck} className="inline-flex items-center gap-1.5 transition-colors hover:text-text">
            <SearchCheck size={13} /> Check the facts
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 transition-colors hover:text-text"
            onClick={async () => {
              const done = await copyText(answerText(turn));
              toast(done ? "Copied" : "Could not copy", done ? undefined : "error");
            }}
          >
            <Copy size={13} /> Copy
          </button>
        </div>
      )}
    </article>
  );
}

/** One subject: its questions and answers beside everything they were answered from. */
export function ResearchView({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { openResearch } = useAssistant();
  const trash = useTrashResearch();
  const [data, setData] = React.useState<Research | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [checking, setChecking] = React.useState<{ key?: string } | null>(null);
  const [renaming, setRenaming] = React.useState(false);
  const [making, setMaking] = React.useState<keyof typeof MAKES | null>(null);
  const load = React.useCallback(() => {
    fetchResearch(id).then(setData, (err) => setFailed(err instanceof ApiError && err.status === 404 ? "This research was deleted." : errorMessage(err)));
  }, [id]);
  React.useEffect(() => {
    load();
    window.addEventListener(RESEARCH_CHANGED, load);
    return () => window.removeEventListener(RESEARCH_CHANGED, load);
  }, [load]);
  const byId = React.useMemo(() => new Map((data?.sources ?? []).map((s) => [s.id, s])), [data]);
  const numbers = React.useMemo(() => new Map((data?.turns ?? []).map((t) => [t.key, t.n])), [data]);

  if (failed)
    return (
      <div className="m-auto p-6 text-center text-sm text-muted">
        <p>{failed}</p>
        <Button className="mt-3" onClick={() => router.push("/research")}>
          Back to your topics
        </Button>
      </div>
    );
  if (!data)
    return (
      <div className="space-y-4 p-6" aria-hidden>
        <div className="animate-pulse bg-surface-2 h-7 w-72 rounded-lg" />
        <div className="animate-pulse bg-surface-2 h-40 w-full max-w-3xl rounded-xl" />
      </div>
    );

  const { info, turns } = data;

  return (
    <div className="@container relative min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 @2xl:px-6 @2xl:pt-5">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-muted">
          <Link href="/research" className="rounded-md px-1 py-0.5 hover:bg-surface-2 hover:text-text">
            Re:Search
          </Link>
          <ChevronRight size={14} aria-hidden />
        </nav>
        <header className="mt-1 flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 basis-[28rem] px-1">
            <h1 className="break-words text-2xl font-semibold tracking-tight">{info.title}</h1>
            <p className="mt-1 text-sm text-muted">
              {plural(info.questions, "question")} ·{info.sources > 0 && ` ${plural(info.sources, "source")} ·`} {formatBytes(info.bytes)} · last used {researchDay(info.updatedAt)}
            </p>
          </div>
          {!info.trashedAt && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={() => openResearch(id, info.title)}>
                <Sparkles size={15} /> Continue
              </Button>
              <Menu
                trigger={
                  <Button>
                    <FilePlus2 size={15} /> Use it
                  </Button>
                }
                items={(Object.keys(MAKES) as (keyof typeof MAKES)[]).map((kind) => ({ label: MAKES[kind].label, icon: <KindIcon file={{ kind, mime: null }} size={15} />, onSelect: () => setMaking(kind) }))}
              />
              <Button onClick={() => setChecking({})}>
                <SearchCheck size={15} /> Check the facts
              </Button>
              <Button title="One zip that opens without GleamSuite: the conversation, the PDFs, the texts and a list of links." onClick={() => (window.location.href = `/api/research/${id}/zip`)}>
                <Download size={15} /> Download
              </Button>
              <Menu
                align="end"
                trigger={
                  <IconButton label="More" className="text-muted hover:text-text">
                    <Ellipsis size={17} />
                  </IconButton>
                }
                items={[
                  { label: "Rename", icon: <Pencil size={15} />, onSelect: () => setRenaming(true) },
                  { label: "Move to trash", icon: <Trash2 size={15} />, danger: true, separator: true, onSelect: () => void trash(info).then((done) => done && router.push("/research")) },
                ]}
              />
            </div>
          )}
        </header>
        {info.trashedAt && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface-2 px-4 py-3 text-sm">
            <p className="min-w-0 flex-1">This research is in the trash.</p>
            <Button size="sm" onClick={() => void trashResearch(id, false).catch((err) => toast(errorMessage(err), "error"))}>
              <RotateCcw size={14} /> Restore
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                if (!window.confirm(`Delete “${info.title}” forever, with everything saved in it? This cannot be undone.`)) return;
                deleteResearch(id).then(
                  () => {
                    window.dispatchEvent(new Event("gs:quota"));
                    router.push("/drive?view=trash");
                  },
                  (err) => toast(errorMessage(err), "error"),
                );
              }}
            >
              Delete forever
            </Button>
          </div>
        )}

        <div className="mt-6 grid gap-x-10 gap-y-8 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-10 px-1">
            {turns.map((t) => (
              <Question key={t.key} turn={t} sources={byId} numbers={numbers} onCheck={() => setChecking({ key: t.key })} />
            ))}
          </div>
          <aside className="min-w-0">
            <ResearchSources data={data} />
          </aside>
        </div>
      </div>
      {renaming && <RenameDialog research={info} onClose={() => setRenaming(false)} />}
      {making && <MakeDialog research={info} kind={making} onClose={() => setMaking(null)} />}
      {checking && (
        <CheckResearch
          id={id}
          data={data}
          turn={checking.key}
          onChecked={(text, verdict) =>
            setData((d) => d && { ...d, checks: [...d.checks.filter((c) => c.text !== text), ...(verdict ? [{ text, ...(typeof verdict === "object" ? { verdict: "corrected" as const, ...verdict } : { verdict }), at: new Date().toISOString() }] : [])] })
          }
          onClose={() => setChecking(null)}
        />
      )}
    </div>
  );
}
