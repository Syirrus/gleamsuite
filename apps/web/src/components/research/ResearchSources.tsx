"use client";
import * as React from "react";
import Link from "next/link";
import { ChevronRight, ExternalLink, FileText, Globe, ScrollText } from "lucide-react";
import { fileHref, researchDay, type FileKind, type Research, type ResearchSource, type SavedTurn } from "@gleamsuite/core";
import { Dialog, cn, useToast } from "@gleamsuite/ui";
import { KindIcon } from "@/components/drive/KindIcon";
import { api, errorMessage } from "@/lib/api";
import { RESEARCH_CHANGED, deleteSource, copyHref, fetchResearch } from "@/lib/research";
import { plural } from "./ResearchList";

/** One research as it is saved, kept up to date. Null while there is none, or until it is known. */
export function useSavedResearch(id: string | null): Research | null {
  const [data, setData] = React.useState<Research | null>(null);
  React.useEffect(() => {
    if (!id) return;
    let live = true;
    // Several answers may be saved in a row: the last one asked for is the one that counts.
    let asked = 0;
    const load = () => {
      const n = ++asked;
      fetchResearch(id).then(
        (r) => live && n === asked && setData(r),
        () => {},
      );
    };
    load();
    window.addEventListener(RESEARCH_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(RESEARCH_CHANGED, load);
    };
  }, [id]);
  return data?.info.id === id ? data : null;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const web = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : null);

const KIND = { page: Globe, pdf: ScrollText, file: FileText, picture: FileText };

/** Where a source is from, when it was published and when it was read, on one line. */
const about = (s: ResearchSource) =>
  [
    s.kind === "file" ? "Your file, as it was" : s.url ? host(s.url) : "",
    s.kind === "pdf" ? `PDF${s.pages ? `, ${plural(s.pages, "page")}` : ""}` : "",
    s.date ? `published ${researchDay(s.date)}` : "",
    `read ${researchDay(s.readAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");

/** The text that was kept of a source, to read. */
function SourceText({ id, source, onClose }: { id: string; source: ResearchSource; onClose: () => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  React.useEffect(() => {
    api<{ texts: { text: string }[] }>(`/research/${id}/texts?ids=${source.id}`).then(
      (r) => setText(r.texts[0]?.text ?? ""),
      (err) => setFailed(errorMessage(err)),
    );
  }, [id, source.id]);
  return (
    <Dialog open onClose={onClose} title={source.title} width="max-w-3xl">
      <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {about(source)}
        {web(source.url) && (
          <a href={web(source.url)!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
            On the web <ExternalLink size={12} />
          </a>
        )}
      </p>
      <div className="max-h-[65vh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface-2 p-4 text-sm leading-7">{failed ?? text ?? <span className="gs-shimmer font-medium">Getting the text</span>}</div>
    </Dialog>
  );
}

function SourceRow({ id, n, source, used, onRead, onDelete }: { id: string; /** Its number in the answers, where they show one. */ n: number | null; source: ResearchSource; used: number[]; onRead: () => void; onDelete: () => void }) {
  const Icon = KIND[source.kind];
  const link = web(source.url);
  return (
    <li id={`source-${source.id}`} className="scroll-mt-4 px-3.5 py-3 transition-colors target:bg-accent/10">
      <div className="flex items-start gap-2.5">
        {n === null ? <Icon size={15} className="mt-0.5 shrink-0 text-muted" /> : <span className="mt-px inline-grid h-[22px] min-w-[22px] shrink-0 place-items-center rounded-full bg-surface-2 px-1.5 text-xs font-semibold tabular-nums text-accent">{n}</span>}
        <div className="min-w-0 flex-1">
          <p className={cn("line-clamp-2 text-sm font-medium leading-snug", source.deleted && "text-muted line-through")}>{source.title}</p>
          <p className="mt-0.5 text-xs text-muted">
            {about(source)}
            {used.length > 0 && ` · for ${used.length === 1 ? "question" : "questions"} ${used.join(", ")}`}
          </p>
          {source.deleted ? (
            <p className="mt-1 text-xs text-muted">You deleted this source.</p>
          ) : (
            <>
              {source.note === "storage" && <p className="mt-1 text-xs text-muted">Your storage was full, so {source.chars ? "only its text was kept" : "only its address was kept"}.</p>}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
                {source.file && (
                  <a href={copyHref(id, source)} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                    Open the PDF
                  </a>
                )}
                {source.chars > 0 && (
                  <button type="button" onClick={onRead} className="text-accent hover:underline">
                    {source.file ? "Read its text" : "Read what was saved"}
                  </button>
                )}
                {link && (
                  <a href={link} target="_blank" rel="noreferrer noopener" className="text-accent hover:underline">
                    On the web
                  </a>
                )}
                <button type="button" onClick={onDelete} className="font-normal text-muted transition-colors hover:text-danger">
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/** What one answer was read from, and what was found and not opened. `onSource` shows a source where the list is not on the page. */
export function ReadForThis({ turn, sources, onSource }: { turn: SavedTurn; sources: ReadonlyMap<string, ResearchSource>; onSource?: (id: string) => void }) {
  const from = (turn.from ?? []).flatMap((id) => sources.get(id) ?? []).filter((s) => s.kind !== "picture");
  return (
    <>
      {from.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted">Read for this:</span>
          {from.map((s) => (
            <a
              key={s.id}
              href={`#source-${s.id}`}
              title={s.title}
              onClick={(e) => {
                if (!onSource) return;
                e.preventDefault();
                onSource(s.id);
              }}
              className={cn("max-w-56 truncate rounded-full border border-border bg-surface px-2.5 py-1 transition-colors hover:border-accent/60 hover:text-accent", s.deleted && "text-muted line-through")}>
              {s.url ? host(s.url) : s.title}
            </a>
          ))}
        </div>
      )}
      {!!turn.seen?.length && (
        <details className="group text-xs text-muted">
          <summary className="flex cursor-pointer list-none items-center gap-1 transition-colors hover:text-text">
            <ChevronRight size={13} className="transition-transform group-open:rotate-90" /> Found, not opened · {turn.seen.length}
          </summary>
          <ul className="mt-1.5 space-y-1 pl-4">
            {turn.seen.map((s) => (
              <li key={s.url} className="min-w-0">
                <a href={web(s.url) ?? undefined} target="_blank" rel="noreferrer noopener" className="text-text hover:underline">
                  {s.title}
                </a>{" "}
                {host(s.url)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/** The sources of a topic in the order they are listed in, which is their number. */
export const listed = (data: Research | null): ResearchSource[] => (data?.sources ?? []).filter((s) => s.kind !== "picture");

/** Everything a research was answered from, and the files made from it. `show` brings one source into view. */
export function ResearchSources({ data, show, numbered }: { data: Research; show?: { id: string } | null; /** With the numbers that stand in the answers. */ numbered?: boolean }) {
  const toast = useToast();
  const [reading, setReading] = React.useState<ResearchSource | null>(null);
  const list = React.useRef<HTMLDivElement>(null);
  const { turns, made } = data;
  const id = data.info.id;
  React.useEffect(() => {
    if (!show) return;
    const row = list.current?.querySelector<HTMLElement>(`#${CSS.escape(`source-${show.id}`)}`);
    row?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    row?.animate([{ backgroundColor: "color-mix(in srgb, var(--color-accent) 22%, transparent)" }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-out" });
  }, [show]);
  const sources = listed(data);
  const usedFor = (s: ResearchSource) => turns.filter((t) => t.turn.from?.includes(s.id)).map((t) => t.n);
  const remove = async (s: ResearchSource) => {
    if (!window.confirm(`Delete what was saved of “${s.title}”? Answers that used it keep their words and say it was deleted. This cannot be undone.`)) return;
    try {
      await deleteSource(id, s.id);
      window.dispatchEvent(new Event("gs:quota"));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <div ref={list} className="space-y-6">
      {made.length > 0 && (
        <section aria-label="Made from this">
          <h2 className="mb-2 px-1 text-xs font-medium text-muted">Made from this</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-[18px] border border-border bg-surface">
            {made.map((m) => (
              <li key={m.id}>
                <Link href={m.trashed ? "/drive?view=trash" : fileHref({ id: m.id, kind: m.kind as FileKind })} className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm transition-colors hover:bg-surface-2">
                  <KindIcon file={{ kind: m.kind as FileKind, mime: null }} size={16} />
                  <span className={cn("min-w-0 truncate", m.trashed && "text-muted line-through")}>{m.name}</span>
                  {m.trashed && <span className="ml-auto shrink-0 text-xs text-muted">in the trash</span>}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Sources">
        {!numbered && <h2 className="mb-2 px-1 text-xs font-medium text-muted">Sources</h2>}
        {sources.length ? (
          <ul className="divide-y divide-border overflow-hidden rounded-[18px] border border-border bg-surface">
            {sources.map((s, i) => (
              <SourceRow key={s.id} n={numbered ? i + 1 : null} id={id} source={s} used={usedFor(s)} onRead={() => setReading(s)} onDelete={() => void remove(s)} />
            ))}
          </ul>
        ) : (
          <p className="px-1 text-sm text-muted">No page was opened for these answers.</p>
        )}
      </section>
      {reading && <SourceText id={id} source={reading} onClose={() => setReading(null)} />}
    </div>
  );
}
