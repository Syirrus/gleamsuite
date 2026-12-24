"use client";
import * as React from "react";
import Link from "next/link";
import { BookOpenText } from "lucide-react";
import * as Y from "yjs";
import { SLIDES_LIST, referenceText, withoutFactCheck, type FactSource, type FileResearch, type SlideElement } from "@gleamsuite/core";
import type { Collab } from "@/lib/collab";
import { RESEARCH_CHANGED, fetchResearch, fileResearch, markSentence, researchSources } from "@/lib/research";
import { CheckFactsButton, FactCheckDialog, verdictsOf, type Verdict } from "./FactCheck";

/** What is read of a file for the check: enough for a long report, and as Markdown, so tables are told from sentences. */
const CHECK_CHARS = 400_000;
export function textToCheck(collab: Collab): string {
  const { text } = referenceText(collab.file.kind, collab.doc, CHECK_CHARS);
  // Every line of a slide is a statement of its own, though few end with a full stop.
  if (collab.file.kind === "slides") {
    // A title is what the slide is about, not a statement. One with a figure in it is.
    const titles = new Set(
      collab.doc.getArray<unknown>(SLIDES_LIST).toArray().flatMap((slide) => {
        const elements = slide instanceof Y.Map ? (slide.get("elements") as Y.Map<SlideElement> | undefined) : undefined;
        return [...(elements?.values() ?? [])].filter((e) => e.role === "title" && !/\d/.test(e.text ?? "")).map((e) => (e.text ?? "").trim());
      }),
    );
    return text
      .split("\n")
      .map((l) => (/^Slide \d+:$/.test(l) ? `\n## ${l.slice(0, -1)}\n` : l.trim() && titles.has(l.trim()) ? `\n### ${l.trim()}\n` : l.trim() ? `- ${l.replace(/^Speaker notes: /, "").replace(/^\s*[-•*]\s+/, "")}` : ""))
      .join("\n");
  }
  if (collab.file.kind !== "sheet") return text;
  const lines: string[] = [];
  let first = false;
  for (const line of text.split("\n")) {
    const tab = /^Sheet "(.*)" \(\d+ rows with content\)$/.exec(line);
    const row = /^\d+: (.*)$/.exec(line);
    if (tab) lines.push(`## ${tab[1]}`, "");
    else if (row) lines.push(`| ${row[1]} |`, ...(first ? [`|${row[1]!.split(" | ").map(() => "---").join("|")}|`] : []));
    else lines.push(line);
    first = !!tab;
  }
  return lines.join("\n");
}

/**
 * Along the bottom of a file made from research: the way back to it, and the check of what the file says against the pages and PDFs it
 * came from. Only the person whose research it is sees this.
 */
export function FromResearch({ collab, text }: { collab: Collab; text?: () => string | Promise<string> }) {
  const [from, setFrom] = React.useState<FileResearch[]>([]);
  const [checking, setChecking] = React.useState<string | null>(null);
  const [verdicts, setVerdicts] = React.useState<ReadonlyMap<string, Verdict>>(new Map());
  React.useEffect(() => {
    let live = true;
    const load = () =>
      void fileResearch(collab.fileId).then((all) => {
        if (!live) return;
        const used = all.filter((r) => r.written);
        setFrom(used);
        setVerdicts(new Map(used.flatMap((r) => verdictsOf(r.checks))));
      });
    load();
    window.addEventListener(RESEARCH_CHANGED, load);
    return () => {
      live = false;
      window.removeEventListener(RESEARCH_CHANGED, load);
    };
  }, [collab.fileId]);
  const ids = from.map((r) => r.id).join(" ");
  const load = React.useCallback(async (): Promise<FactSource[]> => (await Promise.all(ids.split(" ").filter(Boolean).map((id) => fetchResearch(id).then(researchSources).catch((): FactSource[] => [])))).flat(), [ids]);
  if (!from.length) return null;
  return (
    <>
      <div className="no-print flex shrink-0 items-center gap-3 border-t border-border bg-surface py-1.5 pl-3 pr-40 text-xs text-muted">
        <CheckFactsButton onClick={() => void Promise.resolve((text ?? (() => textToCheck(collab)))()).then((t) => setChecking(collab.file.kind === "doc" ? withoutFactCheck(t) : t))} />
        <span className="flex min-w-0 items-center gap-3">
          {from.map((r) => (
            <Link key={r.id} href={`/research/${r.id}`} title={`Made from the research “${r.title}”`} className="inline-flex min-w-0 items-center gap-1.5 transition-colors hover:text-text">
              <BookOpenText size={13} className="shrink-0" /> <span className="truncate">{r.title}</span>
            </Link>
          ))}
        </span>
      </div>
      {checking !== null && (
        <FactCheckDialog
          answer={checking}
          sources={NOTHING}
          refIds={NO_FILES}
          load={load}
          verdicts={verdicts}
          file
          onVerdict={(sentence, verdict) => {
            for (const r of from) markSentence(r.id, sentence, verdict);
            setVerdicts((now) => {
              const next = new Map(now);
              if (verdict) next.set(sentence, verdict);
              else next.delete(sentence);
              return next;
            });
          }}
          onAsk={(ask) => {
            setChecking(null);
            window.dispatchEvent(new CustomEvent("gs:ai-ask", { detail: { text: ask, auto: true, typed: true } }));
          }}
          onClose={() => setChecking(null)}
        />
      )}
    </>
  );
}
const NOTHING: FactSource[] = [];
const NO_FILES: string[] = [];
