"use client";
import * as React from "react";
import { MOST_BY_HAND, codeVersions, fixAsk, isFix, splitRequest, type CodeVersion, type HandMade } from "@gleamsuite/core";
import type { Turn } from "@gleamsuite/core/agent";
import { useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { takeOpening } from "./starts";

/*
 * The programs of a conversation, for the cards in its answers and the pane they run in. Every version is worked out
 * from what was said, see packages/core/src/code.ts; only what the person changed by hand is kept here until the
 * server has it.
 */

export interface Trouble {
  text: string;
  line?: number;
  /** Not an error of the program: nothing shows, part of a change was left out, or the answer broke off. */
  kind?: "blank" | "missed" | "cut";
}

export interface Code {
  versions: CodeVersion[];
  /** The one in the pane, while that is open. */
  shown: CodeVersion | null;
  open: boolean;
  /** Opens the pane at a version, or at the latest. */
  look: (seat: string | null) => void;
  close: () => void;
  pictures: ReadonlyMap<string, string>;
  troubles: ReadonlyMap<string, Trouble>;
  picture: (seat: string, src: string) => void;
  /** What came of running it; null when it stands. `soon`: within the first moments. */
  report: (seat: string, trouble: Trouble | null, soon: boolean) => void;
  /** Asks for something about the version that is shown. */
  ask: (text: string) => void;
  fix: (trouble: Trouble) => void;
  /** What the person is making of the version that is shown; null once it is as it was. */
  draft: (text: string | null) => void;
  /** Keeps that as the next version. */
  keep: () => Promise<void>;
  /** Being at work, it takes no changes. */
  busy: boolean;
  byItself: boolean;
  setByItself: (on: boolean) => void;
  research: string | null;
}

export const CodeContext = React.createContext<Code | null>(null);

const FIX_KEY = "gleamsuite.code.fix";
/** The first line of a program that runs here. */
const WRITES = /^\s*(?:`{3,}|~{3,})(?:html|svg|js|javascript|jsx|tsx|react|py|python)[ \t]*\n/m;
const NO_PICTURES: ReadonlyMap<string, string> = new Map();

/** What the assistant is told about it. */
const wordsFor = (t: Trouble): string =>
  t.kind === "blank"
    ? fixAsk({ text: "It runs without an error, but nothing shows up." })
    : t.kind === "missed"
      ? fixAsk({ text: "Some of the changes did not fit the program. Write the whole program again with them in it." })
      : t.kind === "cut"
        ? fixAsk({ text: "The answer broke off before the program was complete. Write it again, shorter, so that all of it fits." })
        : fixAsk(t);
/** What is wrong with a version before it runs. */
export const troubleOf = (v: CodeVersion): Trouble | null =>
  v.cut
    ? { kind: "cut", text: "The answer broke off before the program was complete" }
    : v.missed
      ? { kind: "missed", text: v.missed === 1 ? "One of the changes did not fit the program, so it was left out" : `${v.missed} of the changes did not fit the program, so they were left out` }
      : null;

export function useCode(o: {
  /** The workspace lets programs run. */
  on: boolean;
  /** Tells conversations apart. */
  of: unknown;
  /** The finished exchanges, the latest included. */
  turns: Turn[];
  busy: boolean;
  /** It is what the person looks at. */
  front: boolean;
  /** The answer that is being written, where the pane is to open with its first line. */
  live?: string;
  research: string | null;
  ask: (text: string) => void;
}): {
  code: Code | null;
  /** Before anything is asked: keeps what is being changed by hand, and says which version it is about when that is not the latest. */
  ready: () => Promise<{ on?: string; turns: Turn[]; /** The person changed something here. */ byHand: boolean }>;
} {
  const toast = useToast();
  const [mine, setMine] = React.useState<ReadonlyMap<string, HandMade[]>>(new Map());
  const [pane, setPane] = React.useState<{ seat: string | null } | null>(null);
  const [pictures, setPictures] = React.useState(NO_PICTURES);
  const [troubles, setTroubles] = React.useState<ReadonlyMap<string, Trouble>>(new Map());
  const [byItself, setByItself] = React.useState(true);
  React.useEffect(() => setByItself(localStorage.getItem(FIX_KEY) !== "off"), []);
  const [of, setOf] = React.useState(o.of);
  if (of !== o.of) {
    setOf(o.of);
    setMine(new Map());
    setPane(null);
    setPictures(NO_PICTURES);
    setTroubles(new Map());
  }
  /** The pane was closed while an answer was written, so it stays closed. */
  const [away, setAway] = React.useState(false);
  const draft = React.useRef<string | null>(null);
  const kept = React.useRef(mine);
  if (!mine.size) kept.current = mine;
  const dress = React.useCallback((turns: Turn[]) => (mine.size ? turns.map((t, i) => ({ ...t, ...(mine.has(t.key ?? `#${i}`) ? { mine: mine.get(t.key ?? `#${i}`) } : {}) })) : turns), [mine]);
  const { turns, busy } = o;
  const writing = o.on && busy && !away && !!o.live && WRITES.test(o.live);
  React.useEffect(() => {
    if (busy) setAway(false);
  }, [busy]);
  const versions = React.useMemo(() => (o.on ? codeVersions(dress(turns)) : []), [o.on, dress, turns]);
  const last = versions.at(-1);
  const shown = pane ? ((pane.seat && versions.find((v) => v.seat === pane.seat)) || last || null) : null;
  const now = { ...o, shown, last, turns, versions, byItself, away };
  const latest = React.useRef(now);
  React.useLayoutEffect(() => {
    latest.current = now;
  });

  // One that was just written opens and runs by itself, if this is still what the person looks at.
  const before = React.useRef<{ of: unknown; seat: string | undefined } | null>(null);
  const fresh = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (before.current?.of !== o.of) before.current = null;
    if (busy) before.current ??= { of: o.of, seat: last?.seat };
    // Opened in the middle of an answer, it knows only what was there before by where the version stands.
    else if (before.current && last && last.by === "ai" && last.turn === latest.current.turns.length - 1 && last.seat !== before.current.seat) {
      before.current = null;
      fresh.current = last.seat;
      if (latest.current.front && !latest.current.away) setPane({ seat: null });
    }
  }, [busy, last, o.of]);

  // A conversation that began with a program there is already.
  const { front, research } = o;
  const any = versions.length > 0;
  React.useEffect(() => {
    if (front && any && research && takeOpening(research)) setPane({ seat: null });
  }, [front, any, research]);

  const acts = React.useMemo(() => {
    const ask = (text: string) => latest.current.ask(text);
    return {
      look: (seat: string | null) => setPane({ seat }),
      close: () => {
        setPane(null);
        setAway(true);
      },
      picture: (seat: string, src: string) => setPictures((m) => new Map(m).set(seat, src)),
      ask,
      fix: (trouble: Trouble) => ask(wordsFor(trouble)),
      draft: (text: string | null) => void (draft.current = text),
      report: (seat: string, trouble: Trouble | null, soon: boolean) => {
        setTroubles((m) => {
          if (!trouble && !m.has(seat)) return m;
          const next = new Map(m);
          if (trouble) next.set(seat, trouble);
          else next.delete(seat);
          return next;
        });
        // A mistake in what was just written is handed back once, before anyone has to ask.
        const { versions, byItself, busy, turns } = latest.current;
        const v = versions.find((x) => x.seat === seat);
        if (!trouble || !soon || !v || fresh.current !== seat || busy || !byItself || isFix(splitRequest(turns[v.turn]?.ask ?? "").request)) return;
        fresh.current = null;
        ask(wordsFor(trouble));
      },
      keep: async () => {
        const text = draft.current;
        draft.current = null;
        const { shown, turns, research } = latest.current;
        const at = turns.length - 1;
        const turn = turns[at];
        if (text === null || !turn || !shown || text === shown.text) return;
        const key = turn.key ?? `#${at}`;
        const all = kept.current.get(key) ?? turn.mine ?? [];
        // The last place is written over when all are taken.
        const next = [...all.slice(0, MOST_BY_HAND - 1), { text, of: shown.id }];
        setMine((kept.current = new Map(kept.current).set(key, next)));
        setPane({ seat: null });
        if (research && turn.key) await api(`/research/${research}/turns/${turn.key}/code`, { method: "PUT", body: { mine: next } }).catch((err) => toast(`Your change is here, but was not saved: ${errorMessage(err)}`, "error"));
      },
      setByItself: (on: boolean) => {
        localStorage.setItem(FIX_KEY, on ? "on" : "off");
        setByItself(on);
      },
    };
  }, [toast]);
  const code = React.useMemo<Code | null>(
    () => (o.on ? { ...acts, versions, shown, open: writing || (!!pane && versions.length > 0), pictures, troubles, busy, byItself, research: o.research } : null),
    [o.on, acts, versions, shown, pane, writing, pictures, troubles, busy, byItself, o.research],
  );
  const ready = React.useCallback(async () => {
    const { shown, last, turns } = latest.current;
    const edits = shown && draft.current !== null && draft.current !== shown.text;
    if (edits) await acts.keep();
    const now = kept.current;
    return {
      ...(!edits && shown && shown !== last ? { on: shown.id } : {}),
      turns: now.size ? turns.map((t, i) => (now.has(t.key ?? `#${i}`) ? { ...t, mine: now.get(t.key ?? `#${i}`)! } : t)) : turns,
      byHand: now.size > 0,
    };
  }, [acts]);
  return { code, ready };
}
