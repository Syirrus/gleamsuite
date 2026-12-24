"use client";
import * as React from "react";
import { Dialog } from "@gleamsuite/ui";

/** What a request was given of a conversation that did not go along whole. */
export interface Given {
  /** The newest exchanges, in full. */
  whole: number;
  older: number;
  /** Numbers of older questions whose answers came back, in part, because they fit. */
  recalled: number[];
  /** The older part as the model read it. */
  text: string;
  /** Changes it was told of. */
  changes: number;
}

const many = (n: number, one: string, more = `${one}s`) => (n === 1 ? one : `${n} ${more}`);
const listed = (n: number[]) => (n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : String(n[0]));

/** The calm line under a long conversation, and what the assistant had in front of it when it answered. */
export function WorkedFrom({ given, file }: { given: Given; /** In a file, the list of changes counts too. */ file: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="truncate underline-offset-2 transition-colors hover:text-text hover:underline" title="See what the assistant had in front of it">
        Older messages shortened
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="What the assistant had in front of it" width="max-w-2xl">
        <div className="space-y-4 text-sm">
          <p className="text-muted">This conversation is longer than the model can hold at once, so for the last answer it got:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            {given.whole > 0 && <li>{given.whole === 1 ? "The last question and answer, in full" : `The last ${given.whole} questions and answers, in full`}</li>}
            {given.text ? <li>{given.older === 1 ? "Your earlier question, in your own words" : `Your ${given.older} earlier questions, in your own words`}</li> : <li>{many(given.older, "One earlier question was", "earlier questions were")} left out</li>}
            {given.recalled.length > 0 && <li>What it said in answer to {given.recalled.length === 1 ? "question" : "questions"} {listed(given.recalled)}, because that fits what you asked</li>}
            {file && given.changes > 0 && <li>{given.changes === 1 ? "One change" : `${given.changes} changes`} made in the file lately, as the app wrote them down</li>}
          </ul>
          <p className="text-muted">Nothing is lost: the whole conversation stays here, and the assistant can read an older answer again when it needs it.</p>
          {given.text && (
            <details className="rounded-lg border border-border">
              <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted hover:text-text">The older part, word for word as it was sent</summary>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words border-t border-border px-3 py-2 font-sans text-xs leading-relaxed">{given.text.replace(/^<earlier_conversation>\n|\n<\/earlier_conversation>[\s\S]*$/g, "")}</pre>
            </details>
          )}
        </div>
      </Dialog>
    </>
  );
}
