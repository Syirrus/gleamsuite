"use client";
import * as React from "react";
import { Cover, cleanHidden, findPrivate, leftKey, type AnonymizerSetting, type AnonymizerState, type FileLook, type HiddenKind, type HiddenList } from "@gleamsuite/core";
import { api } from "./api";
import { setAIStatus, statusNow } from "./aiStatus";

/*
 * The person's anonymizer in the browser: whether it is on, and the words on their list. What is hidden is decided and
 * done on the server; here it is shown. One copy for the whole page.
 */

let state: AnonymizerState | null = null;
let cover: Cover | null = null;
let asking: Promise<void> | null = null;
const waiting = new Set<() => void>();

function take(next: AnonymizerState) {
  if (next.words !== state?.words) cover = new Cover(next.words);
  state = next;
  // The screens that go by the assistant's settings hear of it too.
  const ai = statusNow();
  if (ai && (ai.anonymizer?.on !== next.on || ai.anonymizer?.set !== next.set)) setAIStatus({ ...ai, anonymizer: { on: next.on, set: next.set } });
  waiting.forEach((fn) => fn());
}
const takeWords = ({ words, files }: HiddenList) => state && take({ ...state, words, files });

export const loadAnonymizer = (): Promise<void> => (asking ??= api<AnonymizerState>("/anonymizer", { prompt: true }).then(take, () => {}).finally(() => (asking = null)));

export function useAnonymizer(): AnonymizerState | null {
  return React.useSyncExternalStore(
    (fn) => {
      waiting.add(fn);
      if (!state) void loadAnonymizer();
      return () => void waiting.delete(fn);
    },
    () => state,
    () => null,
  );
}
export const coverNow = () => cover;
/** Whether a model on the person's own network may read their scans and photos, so that these can be looked through. */
export const readsHere = () => !!state?.reads;

/** The switch goes over at once, and back when the server does not take it. */
export async function setAnonymizer(set: AnonymizerSetting): Promise<void> {
  const before = state;
  if (state) take({ ...state, set, on: set === "auto" ? state.outside : set === "on" });
  try {
    take(await api<AnonymizerState>("/anonymizer", { method: "PUT", body: { set } }));
  } catch (err) {
    if (before) take(before);
    throw err;
  }
}
/** `then` hears of each of them, before any screen does. */
export const hideWords = async (words: { text: string; kind: HiddenKind }[], then?: (id: string) => void): Promise<void> => {
  const list = await api<HiddenList>("/anonymizer/words", { body: { words } });
  const texts = new Set(words.map((w) => cleanHidden(w.text).toLowerCase()));
  if (then) for (const w of list.words) if (texts.has(w.text.toLowerCase())) then(w.id);
  takeWords(list);
};
export const showWord = async (id: string): Promise<void> => void takeWords(await api<HiddenList>(`/anonymizer/words/${id}`, { method: "DELETE" }));

/** The text of a file, to look through. What is surely private in it is on the list from here on. */
export async function lookAt(id: string): Promise<FileLook> {
  if (!state) await loadAnonymizer();
  const look = await api<FileLook>("/anonymizer/look", { body: { id } });
  takeWords(look);
  return look;
}
export const lookedAt = async (id: string, mark: string, kept: string[]): Promise<void> => {
  takeWords(await api<HiddenList>("/anonymizer/looked", { body: { id, mark, kept } }));
  window.dispatchEvent(new CustomEvent("gs:looked", { detail: id }));
};
/** Takes the anonymizer off a file: it is as if nobody had looked through it. `words` go off the list with it. */
export const forgetFile = async (id: string, words: string[]): Promise<void> => {
  takeWords(await api<HiddenList>("/anonymizer/forget", { body: { id, words } }));
  window.dispatchEvent(new CustomEvent("gs:looked", { detail: id }));
};

/** The hidden words that a conversation has to do with: they stand in what was said in it, or in a file that goes along. */
export function wordsHere(texts: (string | undefined)[], fileIds: readonly string[]): Set<string> {
  const here = new Set((state?.files ?? []).flatMap((f) => (fileIds.includes(f.id) ? f.words : [])));
  if (cover) for (const text of texts) if (text) for (const h of cover.hits(text, true)) here.add(h.word.id);
  return here;
}

/** Names somebody typed and chose not to hide: not asked about again on this page. */
const left = new Set<string>();

/** What is hidden in a text that is being written, and a likely name in it that is not. Worked out once the typing rests. */
export function useTyped(text: string): { hidden: number; ask: { text: string; kind: HiddenKind } | null; leave: () => void } {
  const now = useAnonymizer();
  const [rested, setRested] = React.useState("");
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const t = setTimeout(() => setRested(text), text ? 450 : 0);
    return () => clearTimeout(t);
  }, [text]);
  const on = !!now?.on;
  const words = now?.words;
  const own = now?.own ?? "";
  const found = React.useMemo(() => {
    if (!on || !rested || !words) return null;
    const hits = cover?.hits(rested, true) ?? [];
    const free = findPrivate(rested.slice(0, 20_000), { own }).filter((f) => !hits.some((h) => h.at < f.end && f.at < h.end));
    // What is surely private, such as a phone number, is hidden without asking when it is sent.
    return { hidden: hits.length + free.filter((f) => f.sure).length, names: free.filter((f) => !f.sure) };
  }, [on, rested, words, own]);
  const ask = text === rested ? (found?.names.find((f) => !left.has(leftKey(f.text))) ?? null) : null;
  return {
    hidden: text ? (found?.hidden ?? 0) : 0,
    ask: ask && { text: ask.text, kind: ask.kind },
    leave: () => {
      if (ask) left.add(leftKey(ask.text));
      again();
    },
  };
}
