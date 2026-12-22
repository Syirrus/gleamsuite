"use client";
import * as React from "react";
import { Undo2 } from "lucide-react";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { useTasks } from "@/lib/jobs";
import { useJobs } from "./JobsHost";

const BUTTON = "inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-xs font-medium hover:border-accent/50 disabled:opacity-50";

/**
 * Undo for one task's changes in Drive, on the task that made them. It goes ahead at once, unless a file was worked on
 * since: then it says what would go with it and asks. `children` are other buttons that share its row.
 */
export function UndoTask({ id, children }: { id: string | null | undefined; children?: React.ReactNode }) {
  const jobs = useJobs();
  const toast = useToast();
  const { rows } = useTasks();
  const undo = rows.find((r) => r.id === id)?.outcome?.undo ?? null;
  const [warning, setWarning] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setWarning(null), [id, undo]);
  // The question may open below the edge of the list it is in.
  const asked = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (warning) asked.current?.scrollIntoView({ block: "nearest" });
  }, [warning]);
  const run = async (anyway: boolean) => {
    if (!jobs || !id) return;
    setBusy(true);
    try {
      const why = await jobs.undo(id, anyway);
      setWarning(why);
      if (!why) toast("Undone");
    } catch (err) {
      toast(`Could not undo everything: ${errorMessage(err)}`, "error");
    } finally {
      setBusy(false);
    }
  };
  if (warning) {
    return (
      <div ref={asked} role="alert" className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs">
        <p className="text-text">{warning}</p>
        <div className="flex flex-wrap gap-1">
          <button type="button" disabled={busy} onClick={() => void run(true)} className={BUTTON}>
            Undo anyway
          </button>
          <button type="button" disabled={busy} onClick={() => setWarning(null)} className={BUTTON}>
            Keep it
          </button>
        </div>
      </div>
    );
  }
  if (undo !== "ready" && !children) return undo === "done" ? <p className="text-xs text-muted">Undone</p> : null;
  return (
    <div className="flex flex-wrap gap-1">
      {undo === "ready" && (
        <button type="button" disabled={busy} onClick={() => void run(false)} className={BUTTON}>
          <Undo2 size={12} /> {busy ? "Undoing…" : "Undo"}
        </button>
      )}
      {children}
    </div>
  );
}
