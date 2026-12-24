"use client";
import * as React from "react";
import { BookOpenText, Clock, EyeOff } from "lucide-react";
import { QUICK_DAYS, type ResearchInfo } from "@gleamsuite/core";
import { Button, useToast } from "@gleamsuite/ui";
import { clearRecent, readRecent, removeRecent, type RecentSearch } from "@/components/assistant/recentSearches";
import { api, errorMessage } from "@/lib/api";
import { RESEARCH_CHANGED, listResearch, newKey } from "@/lib/research";

/** The research there is, kept up to date while the page is open. Null until it is known. */
export function useResearch(trash = false): { list: ResearchInfo[] | null; on: boolean; failed: string | null; reload: () => void } {
  const [state, setState] = React.useState<{ list: ResearchInfo[] | null; on: boolean; failed: string | null }>({ list: null, on: true, failed: null });
  const reload = React.useCallback(() => {
    listResearch(trash).then(
      (r) => setState({ list: r.research, on: r.on, failed: null }),
      (err) => setState((s) => ({ ...s, failed: errorMessage(err) })),
    );
  }, [trash]);
  React.useEffect(() => {
    reload();
    window.addEventListener(RESEARCH_CHANGED, reload);
    return () => window.removeEventListener(RESEARCH_CHANGED, reload);
  }, [reload]);
  return { ...state, reload };
}

/** Under the search box, before the first question: what becomes of it, and the choice to keep nothing. */
export function SavingChoice({ saving, quick }: { saving: { on: boolean; choose: (on: boolean) => void }; quick: boolean }) {
  return (
    <p className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-xs text-muted">
      <span className="inline-flex items-center gap-1.5">
        {!saving.on ? <EyeOff size={13} className="shrink-0" /> : quick ? <Clock size={13} className="shrink-0" /> : <BookOpenText size={13} className="shrink-0" />}
        {!saving.on ? "Not saved. It is gone when you close the tab." : quick ? `Kept for ${QUICK_DAYS} days, not in your topics. Only you can see it.` : "Saved in your topics as you go. Only you can see it."}
      </span>
      <button type="button" onClick={() => saving.choose(!saving.on)} className="font-medium text-text underline-offset-2 hover:underline">
        {saving.on ? "Don\u2019t save this one" : "Save it"}
      </button>
    </p>
  );
}

/** Searches from before there was Research, still only in this browser: saved there when the person says so. */
export function FromThisBrowser({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [old, setOld] = React.useState<RecentSearch[]>([]);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setOld(readRecent()), []);
  if (!old.length) return null;
  const move = async () => {
    setBusy(true);
    let moved = 0;
    try {
      // The oldest first, so they stand in the same order there.
      for (const s of [...old].reverse()) {
        const { id } = await api<{ id: string }>("/research", { body: { ask: s.title } });
        for (const turn of s.turns) await api(`/research/${id}/turns/${turn.key ?? newKey()}`, { method: "PUT", body: { turn, at: new Date(s.at).toISOString() } });
        moved++;
        // Each leaves the browser once it is saved, so a second try does not save it twice.
        setOld(removeRecent(s.id));
      }
      toast(moved === 1 ? "1 search saved in your topics" : `${moved} searches saved in your topics`);
    } catch (err) {
      toast(`Not all of them could be saved: ${errorMessage(err)}`, "error");
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return (
    <div className="gs-glass mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-border bg-surface/70 px-4 py-3 text-xs text-muted">
      <p className="min-w-0 flex-1 basis-60">
        {old.length === 1 ? "1 earlier search is" : `${old.length} earlier searches are`} kept in this browser only, without the pages they used.
      </p>
      <Button size="sm" disabled={busy} onClick={() => void move()}>
        {busy ? "Saving…" : "Save in your topics"}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          clearRecent();
          setOld([]);
        }}
      >
        Remove
      </Button>
    </div>
  );
}
