"use client";
import * as React from "react";
import { X } from "lucide-react";

/**
 * A gentle word about where to go on, under the answer: never in its way, and gone for good in this conversation once
 * it was closed.
 */
export function HintLine({ text, actions, onClose }: { text: string; actions: { label: string; go: () => void | Promise<void> }[]; onClose: () => void }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <div role="note" className="gs-rise flex items-center gap-2 rounded-lg border border-border bg-surface-2 py-1.5 pl-3 pr-1.5 text-xs">
      <p className="min-w-0 flex-1 text-muted">
        {text}{" "}
        {actions.map((a, i) => (
          <React.Fragment key={a.label}>
            {i > 0 && " or "}
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await a.go();
                setBusy(false);
              }}
              className="font-medium text-accent underline-offset-2 hover:underline disabled:opacity-60"
            >
              {a.label}
            </button>
          </React.Fragment>
        ))}
      </p>
      <button type="button" aria-label="Close this hint" title="Close" onClick={onClose} className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface hover:text-text">
        <X size={12} />
      </button>
    </div>
  );
}
