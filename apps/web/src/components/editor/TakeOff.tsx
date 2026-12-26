"use client";
import * as React from "react";
import { HIDDEN_LABEL, onlyIn } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { forgetFile, loadAnonymizer, useAnonymizer } from "@/lib/anonymizer";
import { errorMessage } from "@/lib/api";
import "./options.css";

/* Taking the anonymizer off a file again: in Drive, on the web in a dialog and in the app in a sheet. */

/** How many of the words are named. */
const SOME = 24;
const words = (n: number) => `${n.toLocaleString()} ${n === 1 ? "word" : "words"}`;

/** What of the list belongs to this file: all that stands in it, and what stands in no other one. */
export function useHiddenIn(fileId: string) {
  const state = useAnonymizer();
  return React.useMemo(() => {
    if (!state) return { all: [], own: [] };
    const ids = new Set(state.files.find((f) => f.id === fileId)?.words);
    return { all: state.words.filter((w) => ids.has(w.id)), own: onlyIn(fileId, state) };
  }, [state, fileId]);
}

/** Says what happens, and does it. The two ways out look as the place around it wants them. */
export function TakeOff({ file, onClose, children }: { file: { id: string; name: string }; onClose: () => void; children: (go: () => void, busy: boolean) => React.ReactNode }) {
  const toast = useToast();
  const { all, own } = useHiddenIn(file.id);
  const [keep, setKeep] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => void loadAnonymizer(), []);
  const go = () => {
    setBusy(true);
    forgetFile(file.id, keep ? [] : own.map((w) => w.id)).then(
      () => {
        toast(`The anonymizer is off “${file.name}”`);
        onClose();
      },
      (err: unknown) => {
        setBusy(false);
        toast(errorMessage(err), "error");
      },
    );
  };
  const others = all.length - own.length;
  return (
    <div className="gs-take-off">
      <p>While the anonymizer is on, the AI cannot read “{file.name}” any more until you look through it again.</p>
      {own.length > 0 && (
        <>
          <p>
            {words(own.length)} {own.length === 1 ? "is" : "are"} hidden only for this file:
          </p>
          <ul data-off={!keep || undefined}>
            {own.slice(0, SOME).map((w) => (
              <li key={w.id} title={HIDDEN_LABEL[w.kind]}>
                {w.text}
              </li>
            ))}
            {own.length > SOME && <li>and {(own.length - SOME).toLocaleString()} more</li>}
          </ul>
          <button type="button" role="switch" aria-checked={keep} className="gs-opt" onClick={() => setKeep(!keep)}>
            <span>
              <b>Keep hiding {own.length === 1 ? "it" : "them"} everywhere else</b>
              <small>{keep ? `${own.length === 1 ? "It stays" : "They stay"} on your list, hidden in every chat` : `${own.length === 1 ? "It comes" : "They come"} off your list. Earlier chats keep ${own.length === 1 ? "it" : "them"} hidden`}</small>
            </span>
            <i className="gs-opt-switch" />
          </button>
        </>
      )}
      {others > 0 && (
        <p>
          {own.length ? `${words(others)} more` : `Its ${words(others)}`} {others === 1 ? "stays" : "stay"} hidden: {others === 1 ? "it stands" : "they stand"} in other files too.
        </p>
      )}
      <div className="gs-take-off-end">{children(go, busy)}</div>
    </div>
  );
}
