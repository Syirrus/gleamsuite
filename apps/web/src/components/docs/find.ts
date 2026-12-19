import { Extension, type Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { trackedReplace } from "./extensions";

export interface Match {
  from: number;
  to: number;
}

interface FindState {
  query: string;
  matchCase: boolean;
  matches: Match[];
  /** Which match is the current one. */
  current: number;
  deco: DecorationSet;
}

type FindMeta = Partial<Pick<FindState, "query" | "matchCase" | "current">>;

export const findKey = new PluginKey<FindState>("find");
const LEAF = "\ufffc";

/** Every place the text occurs. A match stays inside one paragraph, heading, list item or table cell. */
export function findMatches(doc: PMNode, query: string, matchCase: boolean): Match[] {
  const out: Match[] = [];
  if (!query) return out;
  const needle = matchCase ? query : query.toLowerCase();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const raw = node.textBetween(0, node.content.size, undefined, LEAF);
    // Lower-casing changes the length of a few letters (such as İ); those are left as they are, so positions hold.
    const lower = (ch: string) => (ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch);
    const text = matchCase ? raw : raw.toLowerCase().length === raw.length ? raw.toLowerCase() : Array.from(raw, lower).join("");
    for (let i = text.indexOf(needle); i >= 0 && out.length < 5000; i = text.indexOf(needle, i + needle.length)) {
      out.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length });
    }
    return false;
  });
  return out;
}

function decorate(doc: PMNode, matches: Match[], current: number): DecorationSet {
  return DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? "doc-find doc-find-current" : "doc-find" })),
  );
}

/** Highlights the matches of the find bar. It holds no text of its own and changes nothing in the document. */
export const Find = Extension.create({
  name: "find",
  addProseMirrorPlugins() {
    return [
      new Plugin<FindState>({
        key: findKey,
        state: {
          init: () => ({ query: "", matchCase: false, matches: [], current: 0, deco: DecorationSet.empty }),
          apply(tr, prev) {
            const meta = tr.getMeta(findKey) as FindMeta | undefined;
            if (!meta && !tr.docChanged) return prev;
            const query = meta?.query ?? prev.query;
            const matchCase = meta?.matchCase ?? prev.matchCase;
            const searched = tr.docChanged || query !== prev.query || matchCase !== prev.matchCase;
            const matches = searched ? findMatches(tr.doc, query, matchCase) : prev.matches;
            let current = meta?.current ?? (query !== prev.query || matchCase !== prev.matchCase ? 0 : prev.current);
            // Someone else's edit earlier in the document moves every match: stay on the same one, not the same number.
            if (meta?.current === undefined && tr.docChanged && searched && prev.matches[prev.current] && query === prev.query) {
              const at = tr.mapping.map(prev.matches[prev.current]!.from, 1);
              const same = matches.findIndex((m) => m.from >= at);
              if (same >= 0) current = same;
            }
            current = matches.length ? ((current % matches.length) + matches.length) % matches.length : 0;
            return { query, matchCase, matches, current, deco: decorate(tr.doc, matches, current) };
          },
        },
        props: {
          decorations: (state) => findKey.getState(state)?.deco ?? null,
        },
      }),
    ];
  },
});

export function setFind(editor: Editor, meta: FindMeta): void {
  editor.view.dispatch(editor.state.tr.setMeta(findKey, meta));
}

/** Brings the current match into view without moving the cursor. */
export function showMatch(editor: Editor): void {
  const state = findKey.getState(editor.state);
  const match = state?.matches[state.current];
  if (!match) return;
  const at = editor.view.domAtPos(match.from).node;
  const el = at instanceof HTMLElement ? at : at.parentElement;
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Replaces the current match, or every match; returns how many were replaced. */
export function replaceMatches(editor: Editor, replacement: string, all: boolean): number {
  const state = findKey.getState(editor.state);
  if (!state?.matches.length || !editor.isEditable) return 0;
  const targets = all ? state.matches : [state.matches[state.current]!];
  const tr = editor.state.tr;
  let tracked = false;
  for (const match of [...targets].reverse()) {
    // In Suggesting mode a replacement is a suggestion like any other edit.
    if (trackedReplace(editor.state, tr, match.from, match.to, replacement)) tracked = true;
    else if (replacement) tr.insertText(replacement, match.from, match.to);
    else tr.delete(match.from, match.to);
  }
  editor.view.dispatch(tr.setMeta(findKey, { current: state.current }));
  if (!all) {
    // Move on to the first match after the new text, so text that was just put in is never replaced again.
    const after = (tracked ? targets[0]!.to : targets[0]!.from) + replacement.length;
    const matches = findKey.getState(editor.state)?.matches ?? [];
    const next = matches.findIndex((m) => m.from >= after);
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { current: next < 0 ? 0 : next }));
  }
  return targets.length;
}
