"use client";
import * as React from "react";
import { Button, Field, Input, useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

const n = (v: FormDataEntryValue | null) => {
  const raw = (v?.toString() ?? "").replace(/[,\s_]/g, "");
  return raw ? Number(raw) : null;
};

/**
 * How much of the model background tasks may take: the server's pool for everyone together, and each person's
 * bucket. A task starts when it fits in both and waits otherwise; nothing running is ever stopped by these.
 */
export function TasksPoolForm() {
  const toast = useToast();
  const [state, setState] = React.useState<{ pool: number | null; bucket: number | null; model: number | null } | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    api<{ pool: number | null; bucket: number | null; model: number | null }>("/settings/ai/jobs").then(setState).catch(() => setState(null));
  }, []);
  if (!state) return null;
  const model = state.model ? `${state.model.toLocaleString()} tokens, the model's context` : "no limit, as the model's context size is not known";
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div>
        <h2 className="text-sm font-semibold">Background tasks</h2>
        <p className="mt-1 text-sm text-muted">
          The assistant keeps working while people do other things. These limits share the model between everyone: a new task starts when it fits in both, and waits its turn otherwise. Running tasks are never stopped by them.
        </p>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const pool = n(data.get("pool"));
          const bucket = n(data.get("bucket"));
          for (const v of [pool, bucket]) if (v !== null && (!Number.isInteger(v) || v < 1000)) return toast("Use whole numbers of at least 1,000 tokens, or leave a box empty", "error");
          setBusy(true);
          api("/settings/ai/jobs", { method: "PUT", body: { pool, bucket } })
            .then(() => {
              setState((s) => (s ? { ...s, pool, bucket } : s));
              toast("Saved");
            })
            .catch((err) => toast(errorMessage(err), "error"))
            .finally(() => setBusy(false));
        }}
      >
        <Field label="Server pool (tokens)" hint={`Context all running tasks may take together. Empty: ${model}.`}>
          <Input name="pool" inputMode="numeric" defaultValue={state.pool ? String(state.pool) : ""} placeholder={state.model ? state.model.toLocaleString() : "No limit"} />
        </Field>
        <Field label="Per-person bucket (tokens)" hint="Context one person's running tasks may take. Empty: the same as the pool.">
          <Input name="bucket" inputMode="numeric" defaultValue={state.bucket ? String(state.bucket) : ""} placeholder="Same as the pool" />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" disabled={busy}>
            Save limits
          </Button>
        </div>
      </form>
    </section>
  );
}
