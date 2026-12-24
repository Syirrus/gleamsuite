"use client";
import * as React from "react";
import { answerToKeep, type FactSource, type Research } from "@gleamsuite/core";
import { Dialog, cn, useToast } from "@gleamsuite/ui";
import { useAssistant } from "@/components/assistant/context";
import { FactCheckDialog, verdictsOf, type Verdict } from "@/components/editor/FactCheck";
import { splitRequest } from "@/components/editor/contextFit";
import { errorMessage } from "@/lib/api";
import { fetchResearch, researchSources, saveChecked, saveVerdict } from "@/lib/research";

const NO_FILES: string[] = [];
const NO_SOURCES: FactSource[] = [];
const short = (s: string) => (s.length > 140 ? `${s.slice(0, 140).trimEnd()}…` : s);

/**
 * The check of one answer of a research, or of all of them. Opened without `turn` it starts with the latest answer,
 * which is the one a conversation arrived at. `data` is given where the research is on screen already.
 */
export function CheckResearch({ id, data: given, turn, onChecked, onClose }: { id: string; data?: Research; turn?: string; onChecked?: (text: string, verdict: Verdict | null) => void; onClose: () => void }) {
  const toast = useToast();
  const { openResearch } = useAssistant();
  const [fetched, setFetched] = React.useState<Research | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const has = !!given;
  React.useEffect(() => {
    if (has) return;
    let live = true;
    fetchResearch(id).then((r) => live && setFetched(r), (err) => live && setFailed(errorMessage(err)));
    return () => {
      live = false;
    };
  }, [id, has]);
  const data = given ?? fetched;
  const latest = React.useRef(data);
  latest.current = data;
  const load = React.useCallback(async (): Promise<FactSource[]> => (latest.current ? researchSources(latest.current) : []), []);
  const [verdicts, setVerdicts] = React.useState<ReadonlyMap<string, Verdict>>(new Map());
  React.useEffect(() => setVerdicts(new Map(verdictsOf(data?.checks ?? []))), [data]);
  // The newest first: what came before may have been corrected in it.
  const everything = React.useMemo(() => [...(data?.turns ?? [])].reverse().map((t) => `## ${short(splitRequest(t.turn.ask).request.replace(/\s+/g, " "))}\n\n${answerToKeep(t.turn.ask, t.turn.said)}`).join("\n\n"), [data]);

  const one = data && (data.turns.find((t) => t.key === turn) ?? data.turns.at(-1));
  if (!data || !one)
    return (
      <Dialog open onClose={onClose} title="Check the facts" width="max-w-5xl">
        <p className={cn("py-10 text-center text-sm font-medium", !failed && !data && "gs-shimmer")}>{failed ?? (data ? "There is no answer in this research yet." : "Getting the sources")}</p>
      </Dialog>
    );
  const choice = (label: string, on: boolean, value: boolean) => (
    <button type="button" aria-pressed={on} onClick={() => setAll(value)} className={cn("rounded-md px-3 py-1.5 text-xs font-medium transition-colors", on ? "bg-surface text-text shadow-sm" : "text-muted hover:text-text")}>
      {label}
    </button>
  );
  return (
    <FactCheckDialog
      key={all ? "all" : one.key}
      answer={all ? everything : answerToKeep(one.turn.ask, one.turn.said)}
      sources={NO_SOURCES}
      refIds={NO_FILES}
      load={load}
      verdicts={verdicts}
      whole={all}
      top={
        !turn && data.turns.length > 1 ? (
          <div role="group" aria-label="What to check" className="mb-4 inline-flex gap-1 rounded-lg bg-surface-2 p-1">
            {choice("Latest answer", !all, false)}
            {choice(`All ${data.turns.length} answers`, all, true)}
          </div>
        ) : null
      }
      save={all ? undefined : { title: data.info.title, run: (name, markdown) => saveChecked(id, name, markdown) }}
      onVerdict={(text, verdict) => {
        setVerdicts((now) => {
          const next = new Map(now);
          next.delete(text);
          if (verdict) next.set(text, verdict);
          return next;
        });
        onChecked?.(text, verdict);
        saveVerdict(id, text, verdict).catch((err) => toast(errorMessage(err), "error"));
      }}
      onAsk={(text) => {
        onClose();
        openResearch(id, data.info.title, text, true);
      }}
      onClose={onClose}
    />
  );
}
