"use client";
import * as React from "react";
import { ChevronRight, Copy, WrapText } from "lucide-react";
import { serverNames, type AddonLook, type AddonOutput } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { outputOf } from "@/lib/addons";
import { errorMessage } from "@/lib/api";
import { copyText } from "@/lib/clipboard";
import { Sheet } from "./Sheet";

/* What finished commands wrote, the way a terminal shows it. It comes from the server itself, and no AI touched it. */

type Written = AddonLook & { wrote: NonNullable<AddonLook["wrote"]> };
export const withOutput = (looks: AddonLook[]): Written[] => looks.filter((l): l is Written => !!l.wrote);

const ending = (o: AddonOutput) => (o.code === undefined ? "" : o.code === null ? "It was stopped, or took too long." : o.code ? `Failed, with exit code ${o.code}` : "Ended well");

function One({ look, named, first, wrap }: { look: Written; named: boolean; first: boolean; wrap: boolean }) {
  const toast = useToast();
  const [open, setOpen] = React.useState(first);
  const [got, setGot] = React.useState<{ out?: AddonOutput; error?: string }>({});
  const [turn, again] = React.useReducer((n: number) => n + 1, 0);
  const { id, n } = look.wrote;
  React.useEffect(() => {
    if (!open) return;
    let over = false;
    outputOf({ id, n }).then((out) => over || setGot({ out }), (err: unknown) => over || setGot({ error: errorMessage(err) }));
    return () => void (over = true);
  }, [open, id, n, turn]);
  const { out, error } = got;
  return (
    <section className="app-term" aria-label={`${look.title} on ${look.server}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          {named && <small>{look.server}</small>}
          <code>{look.command}</code>
        </span>
        <ChevronRight size={17} strokeWidth={1.75} className="app-turnable" />
      </button>
      {open && (
        <>
          {error ? (
            <p>
              {error}{" "}
              <button type="button" className="font-semibold text-accent" onClick={() => (setGot({}), again())}>
                Try again
              </button>
            </p>
          ) : !out ? (
            <p role="status">Loading…</p>
          ) : (
            <>
              {out.cut && <p>It wrote more than is kept. This is the end of it.</p>}
              {/* It can be scrolled sideways with the keyboard too. */}
              {out.text ? <pre tabIndex={0} data-wrap={wrap || undefined}>{out.text}</pre> : <p>It wrote nothing.</p>}
              <footer>
                <span data-bad={out.code || out.code === null ? "" : undefined}>{ending(out)}</span>
                {out.text && (
                  <button type="button" className="app-ic" aria-label="Copy the output" onClick={async () => ((await copyText(out.text)) ? toast("Copied") : toast("Could not copy", "error"))}>
                    <Copy size={18} strokeWidth={1.75} />
                  </button>
                )}
              </footer>
            </>
          )}
        </>
      )}
    </section>
  );
}

/** All that ran for an answer, one after the other. A few stand open; of many, the person opens what they want. */
export function Output({ looks, onClose }: { looks: Written[]; onClose: () => void }) {
  const [wrap, setWrap] = React.useState(false);
  const servers = [...new Set(looks.map((l) => l.server))];
  return (
    <Sheet label="Output" onClose={onClose}>
      <div className="app-term-top">
        <div>
          <h2>Output</h2>
          <p>As {serverNames(servers)} wrote it. Passwords and keys are taken out.</p>
        </div>
        <button type="button" className="app-ic" aria-label="Wrap long lines" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
          <WrapText size={20} strokeWidth={1.75} />
        </button>
      </div>
      {looks.map((l) => (
        <One key={`${l.wrote.id}-${l.wrote.n}`} look={l} named={servers.length > 1} first={looks.length <= 3} wrap={wrap} />
      ))}
    </Sheet>
  );
}
