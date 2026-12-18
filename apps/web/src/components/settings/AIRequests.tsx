"use client";
import * as React from "react";
import { Button, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

interface Row {
  id: string;
  userName: string;
  where: string;
  kind: string;
  model: string;
  seconds: number;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The AI requests running right now across the workspace, refreshed every few seconds, each with a Stop button. */
export function AIRequests() {
  const toast = useToast();
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [max, setMax] = React.useState(0);

  const load = React.useCallback(async () => {
    try {
      const r = await api<{ requests: Row[]; maxSeconds: number }>("/admin/ai/requests");
      setRows(r.requests);
      setMax(r.maxSeconds);
    } catch {
      /* keep the last list; the next refresh tries again */
    }
  }, []);
  React.useEffect(() => {
    void load();
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold">AI requests running now</h2>
      <p className="text-sm text-muted">
        Stopping one cancels it at the AI service and tells the person. {max ? `Any request is stopped by itself after ${Math.round(max / 60)} minutes.` : "There is no time limit set."}
      </p>
      {rows === null ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">Nothing is running.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1 basis-48">
                <div className="truncate font-medium">
                  {r.userName} · {r.where}
                </div>
                <div className="truncate text-xs text-muted">
                  {r.kind} · {r.model}
                </div>
              </div>
              <span className="tabular-nums text-muted" title="Running for">
                {clock(r.seconds)}
              </span>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api(`/admin/ai/requests/${r.id}/stop`, { method: "POST" });
                    toast(`Stopped ${r.userName}'s request`);
                  } catch (err) {
                    toast(errorMessage(err), "error");
                  }
                  void load();
                }}
              >
                Stop
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
