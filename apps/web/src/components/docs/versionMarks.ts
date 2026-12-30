import { Extension } from "@tiptap/core";
import { DOMSerializer, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import type * as Y from "yjs";
import { DOC_FRAGMENT } from "@gleamsuite/core";
import { drawChartsIn } from "./drawCharts";
import { align, likeness, pairUp, words } from "@/lib/align";

/**
 * Marks, in an earlier version of a document, how it differs from the document as it is now: what only the earlier
 * version has, what was added since, and what only looks different. Only the view changes.
 */

const LEAF = "\ufffc";
/** Below this share of common words, two paragraphs are different ones and not versions of each other. */
const ALIKE = 0.35;

/** A node as text to compare. Comments are no part of the content, and come and go without anyone editing. */
function keyOf(node: PMNode): string {
  return JSON.stringify(node.toJSON(), (name, value: unknown) =>
    name === "marks" && Array.isArray(value)
      ? value.filter((m: { type?: string }) => m.type !== "comment").map((m) => JSON.stringify(m)).sort()
      : value,
  ).replaceAll(',"marks":[]', "");
}

/** The words in a node, those of different cells and items kept apart. */
const textOf = (node: PMNode) => node.textBetween(0, node.content.size, " ", " ").trim();

const children = (node: PMNode) => Array.from({ length: node.childCount }, (_, i) => node.child(i));

const looks = (marks: PMNode["marks"]) =>
  marks
    .filter((m) => m.type.name !== "comment")
    .map((m) => JSON.stringify(m.toJSON()))
    .sort()
    .join();

/** A paragraph's words with where they are; a picture or line break inside it counts as one. */
function tokens(block: PMNode): { key: string; look: string; from: number; to: number }[] {
  const text = block.textBetween(0, block.content.size, undefined, LEAF);
  let at = 0;
  return words(text).map((word) => {
    const from = at;
    at += word.length;
    const leaf = word === LEAF ? block.nodeAt(from) : null;
    let look = "";
    if (!leaf) for (let i = from; i < at; i++) look += `${looks(block.nodeAt(i)?.marks ?? [])};`;
    return { key: leaf ? keyOf(leaf) : word, look, from, to: at };
  });
}

interface Marked {
  set: DecorationSet;
  /** How many places differ. */
  count: number;
}

function compare(old: PMNode, now: PMNode): Marked {
  const out: Decoration[] = [];
  const serializer = DOMSerializer.fromSchema(old.type.schema);
  let count = 0;

  /** Something the document has now and this version does not. */
  const added = (pos: number, spot: number, make: () => HTMLElement, key: string) =>
    out.push(
      Decoration.widget(
        pos,
        () => {
          const el = make();
          el.contentEditable = "false";
          el.dataset.ver = String(spot);
          return el;
        },
        { side: -1, ignoreSelection: true, key: `${spot}:${key}` },
      ),
    );

  const addedBlock = (pos: number, node: PMNode, parent: PMNode, spot: number) =>
    added(
      pos,
      spot,
      () => {
        const el = serializer.serializeNode(node) as HTMLElement;
        // Rows and list items only stand directly in their table or list.
        if (/^table|List$/.test(parent.type.name)) {
          el.classList.add("doc-ver-now");
          return el;
        }
        const box = document.createElement("div");
        box.className = "doc-ver-now";
        box.append(el);
        drawChartsIn(box);
        return box;
      },
      String(out.length),
    );

  /** Word by word inside one paragraph, heading or code block. */
  const inside = (a: PMNode, start: number, b: PMNode) => {
    const spot = count++;
    const before = out.length;
    const left = tokens(a);
    const right = tokens(b);
    const hunks = align(
      left.map((t) => t.key),
      right.map((t) => t.key),
    );
    // A single space between two changes belongs to them, or a rewritten sentence falls apart into confetti.
    for (let h = hunks.length - 2; h >= 0; h--) {
      const hunk = hunks[h]!;
      const next = hunks[h + 1]!;
      if (!(hunk.a.length || hunk.b.length) || !hunk.same.every(([i]) => /^\s+$/.test(left[i]!.key))) continue;
      hunk.a.push(...hunk.same.map(([i]) => i), ...next.a);
      hunk.b.push(...hunk.same.map(([, j]) => j), ...next.b);
      hunk.same = next.same;
      hunks.splice(h + 1, 1);
    }
    for (const hunk of hunks) {
      const first = hunk.a[0] ?? hunk.same[0]?.[0];
      const at = start + (first === undefined ? a.content.size : left[first]!.from);
      if (hunk.b.length) {
        const text = b.textBetween(right[hunk.b[0]!]!.from, right[hunk.b.at(-1)!]!.to, undefined, "\u25a2");
        added(
          at,
          spot,
          () => {
            const el = document.createElement("span");
            el.className = "doc-ver-now";
            el.textContent = text;
            return el;
          },
          text,
        );
      }
      if (hunk.a.length) {
        out.push(Decoration.inline(start + left[hunk.a[0]!]!.from, start + left[hunk.a.at(-1)!]!.to, { class: "doc-ver-old", "data-ver": String(spot) }));
      }
      for (const [i, j] of hunk.same) {
        if (left[i]!.look !== right[j]!.look) {
          out.push(Decoration.inline(start + left[i]!.from, start + left[i]!.to, { class: "doc-ver-look", "data-ver": String(spot), title: "The formatting differs" }));
        }
      }
    }
    // Same words, same look: the paragraph itself was set differently, such as centred or made a heading.
    if (out.length === before || a.type !== b.type || JSON.stringify(a.attrs) !== JSON.stringify(b.attrs)) {
      out.push(Decoration.node(start - 1, start + a.nodeSize - 1, { class: "doc-ver-block-look", "data-ver": String(spot) }));
    }
  };

  const within = (a: PMNode, start: number, b: PMNode) => {
    const left = children(a);
    const right = children(b);
    const at: number[] = [];
    left.reduce((pos, node) => (at.push(pos), pos + node.nodeSize), start);
    const end = start + a.content.size;
    const score = (i: number, j: number) => {
      const x = left[i]!;
      const y = right[j]!;
      if (x.isAtom || y.isAtom || !((x.isTextblock && y.isTextblock) || (x.type === y.type && !x.isTextblock))) return 0;
      const same = likeness(textOf(x), textOf(y));
      if (same >= ALIKE) return same;
      // A row or cell is matched by its place when the words do not help.
      return /^table(Row|Cell|Header)$/.test(x.type.name) || (!textOf(x) && !textOf(y)) ? 0.01 : 0;
    };
    for (const hunk of align(left.map(keyOf), right.map(keyOf))) {
      const pairs = pairUp(hunk.a, hunk.b, score);
      let j = 0;
      // Added blocks next to each other are one change, and so are blocks only this version has.
      let spot = -1;
      let kind = "";
      const place = (next: string) => {
        if (kind !== next) spot = count++;
        kind = next;
        return spot;
      };
      const addUpTo = (limit: number, pos: number) => {
        for (; j < hunk.b.length && hunk.b[j]! < limit; j++) addedBlock(pos, right[hunk.b[j]!]!, a, place("now"));
      };
      for (const i of hunk.a) {
        const pair = pairs.get(i);
        if (pair === undefined) {
          out.push(Decoration.node(at[i]!, at[i]! + left[i]!.nodeSize, { class: "doc-ver-old", "data-ver": String(place("old")) }));
          continue;
        }
        addUpTo(pair, at[i]!);
        j++;
        kind = "";
        if (left[i]!.isTextblock) inside(left[i]!, at[i]! + 1, right[pair]!);
        else {
          const before = count;
          within(left[i]!, at[i]! + 1, right[pair]!);
          // Only the list, table or quote itself was changed.
          if (count === before) out.push(Decoration.node(at[i]!, at[i]! + left[i]!.nodeSize, { class: "doc-ver-block-look", "data-ver": String(count++) }));
        }
      }
      addUpTo(Infinity, hunk.same.length ? at[hunk.same[0]![0]]! : end);
    }
  };

  within(old, 0, now);
  return { set: DecorationSet.create(old, out), count };
}

const key = new PluginKey<Marked & { on: boolean }>("versionMarks");

/** `now` is the document as it is today; `onCount` hears how many places differ, once that is known. */
export function createVersionMarks(now: Y.Doc, onCount: (count: number) => void) {
  return Extension.create({
    name: "versionMarks",
    addProseMirrorPlugins() {
      let today: PMNode | null = null;
      return [
        new Plugin<Marked & { on: boolean }>({
          key,
          state: {
            init: () => ({ set: DecorationSet.empty, count: 0, on: true }),
            apply(tr, state) {
              const on = (tr.getMeta(key) as boolean | undefined) ?? state.on;
              if (!tr.docChanged) return on === state.on ? state : { ...state, on };
              today ??= yXmlFragmentToProseMirrorRootNode(now.getXmlFragment(DOC_FRAGMENT), tr.doc.type.schema);
              return { ...compare(tr.doc, today), on };
            },
          },
          props: {
            decorations: (state) => {
              const marks = key.getState(state);
              return marks?.on ? marks.set : null;
            },
          },
          view: (view) => {
            const tell = () => onCount(key.getState(view.state)?.count ?? 0);
            tell();
            return {
              update: (_view, before) => {
                if (key.getState(before)?.count !== key.getState(view.state)?.count) tell();
              },
            };
          },
        }),
      ];
    },
  });
}

export function showVersionMarks(view: EditorView, on: boolean): void {
  view.dispatch(view.state.tr.setMeta(key, on).setMeta("addToHistory", false));
}
