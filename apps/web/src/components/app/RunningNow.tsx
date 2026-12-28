"use client";
import * as React from "react";
import type { AddonRunning } from "@gleamsuite/core";
import type { RunState } from "@gleamsuite/core/agent";
import { ApiError } from "@/lib/api";
import { watchCommand } from "@/lib/addons";

const EVERY = 1_000;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * What a command writes while it runs, and for how long it has. For the eye only: when nothing can be heard of it, this
 * is not there, and the command and its answer go on without it.
 */
export function RunningNow({ run }: { run: NonNullable<RunState["running"]> }) {
  const { ask, on } = run;
  const [now, setNow] = React.useState<AddonRunning | null>(null);
  React.useEffect(() => {
    let over = false;
    let missed = 0;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (document.visibilityState === "visible") {
        try {
          const next = await watchCommand(on, ask);
          missed = 0;
          if (!over && next) setNow(next);
        } catch (err) {
          // An addon from before there was this does not know the question.
          if ((err instanceof ApiError && err.status === 404) || ++missed > 5) return void (over || setNow(null));
        }
      }
      if (!over) timer = setTimeout(() => void look(), EVERY);
    };
    // One that is over in a moment shows only its answer.
    timer = setTimeout(() => void look(), EVERY);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [ask, on]);
  if (!now) return null;
  return (
    <section aria-label={`Running on ${run.server}`} className="app-running">
      <p>
        <span>{run.server}</span>
        <time>{clock(now.seconds)}</time>
      </p>
      <code>{run.command}</code>
      {now.lines.length > 0 && (
        <pre aria-label="The last lines it wrote">
          {now.lines.map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </pre>
      )}
    </section>
  );
}
