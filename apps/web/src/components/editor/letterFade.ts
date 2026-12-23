import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { ySyncPluginKey } from "@tiptap/y-tiptap";
import { letterEffect, onSmoothTyping, wordEffect } from "@/lib/smoothTyping";

/**
 * How new letters come in: for how long, in how many steps, and from which share of their own colour. The rest is
 * see-through, or for ink the accent colour. A fade is short, or fast typing leaves a pale tail; and a letter can be
 * seen from the first frame on, so typing never feels late.
 */
const EFFECTS = {
  on: { lasts: 140, levels: 8, first: 0.2 },
  ink: { lasts: 360, levels: 16, first: 0 },
};
type Effect = keyof typeof EFFECTS;
/** Longer pieces are not typed: they are pasted, completed or written by the assistant. */
const FEW = 8;
/** The change follows its key at once, or a little later where the editor reads it back from the page. */
const SAME_KEY_MS = 100;

interface Typed {
  from: number;
  to: number;
  born: number;
  effect: Effect;
  lasts: number;
}

/** Spoken words come in whole, so they take longer than a letter, and when many land at once they follow one another. */
const [WORD_LASTS, WORD_AFTER_MS, ALL_WORDS_MS] = [2, 26, 900];
let speaking = false;
/** Runs a change that writes down spoken words, so that they come in like typed ones. */
export function spokenChange<T>(change: () => T): T {
  speaking = true;
  try {
    return change();
  } finally {
    speaking = false;
  }
}

const key = new PluginKey<Typed[]>("letterFade");

const names = new Map<string, string>();
/**
 * The highlight that paints text of this colour at this level. Highlights colour text without changing the page. Their
 * own way to refer to the text's colour (`currentColor`) goes wrong in Chrome, so each colour gets its own rules, once.
 */
function highlight(effect: Effect, color: string, accent: string, level: number): Highlight {
  const rest = effect === "ink" ? accent : "transparent";
  const look = `${effect} ${color} ${rest}`;
  let name = names.get(look);
  if (!name) {
    name = `gs-typed-${names.size}`;
    names.set(look, name);
    const { levels, first } = EFFECTS[effect];
    const sheet = new CSSStyleSheet();
    for (let i = 0; i < levels; i++) {
      const left = 1 - i / levels;
      const share = 1 - (1 - first) * left * left;
      sheet.insertRule(`::highlight(${name}-${i}) { color: color-mix(in srgb, ${color} ${(share * 100).toFixed(1)}%, ${rest}); }`);
    }
    // A word whose turn has not come.
    sheet.insertRule(`::highlight(${name}--1) { color: transparent; }`);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  const full = `${name}-${level}`;
  let found = CSS.highlights.get(full);
  if (!found) CSS.highlights.set(full, (found = new Highlight()));
  return found;
}

/** The letters this change adds, when it is the kind of change that typing makes. */
function added(tr: Transaction): { from: number; to: number }[] {
  if (tr.getMeta("paste") || tr.getMeta("uiEvent") || tr.getMeta("addToHistory") === false || tr.getMeta(ySyncPluginKey)) return [];
  return tr.steps.flatMap((step, i) => {
    if (!(step instanceof ReplaceStep)) return [];
    // Typing over a whole selected text brings its paragraph along.
    let { content } = step.slice;
    let from = step.from - step.slice.openStart;
    while (content.childCount === 1 && !content.firstChild!.isText) {
      content = content.firstChild!.content;
      from++;
    }
    const text = content.childCount === 1 ? content.firstChild!.text : undefined;
    if (!text?.trim() || text.length > FEW) return [];
    const later = tr.mapping.slice(i + 1);
    return [{ from: later.map(from, 1), to: later.map(from + text.length, -1) }];
  });
}

/** The words this change adds, in the order they are read, a few together when there are many. */
function words(tr: Transaction): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  tr.mapping.maps.forEach((map, i) => {
    map.forEach((_a, _b, start, stop) => {
      const later = tr.mapping.slice(i + 1);
      const [from, to] = [later.map(start, 1), later.map(stop, -1)];
      if (from < to) tr.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isText) return;
        for (const m of node.text!.matchAll(/\S+\s*/g)) {
          const [a, b] = [Math.max(from, pos + m.index), Math.min(to, pos + m.index + m[0].length)];
          if (a < b) found.push({ from: a, to: b });
        }
      });
    });
  });
  return found;
}

class Fader {
  private frame = 0;
  private painted: { range: Range; in: Highlight }[] = [];
  private stop = onSmoothTyping(() => this.paint());

  constructor(private view: EditorView) {}

  update(): void {
    // Right after the text changed and before it is drawn, so a letter is never seen in full first.
    if (this.painted.length || key.getState(this.view.state)?.length) this.paint();
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.clear();
    this.stop();
  }

  private clear(): void {
    for (const { range, in: group } of this.painted) group.delete(range);
    this.painted = [];
  }

  private paint = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.clear();
    const { view } = this;
    if (view.isDestroyed) return;
    const now = performance.now();
    let busy = false;
    for (const { from, to, born, effect, lasts } of key.getState(view.state) ?? []) {
      const { levels } = EFFECTS[effect];
      const level = Math.max(-1, Math.floor(((now - born) / lasts) * levels));
      if (level >= levels || from >= to) continue;
      busy = true;
      try {
        const start = view.domAtPos(from, 1);
        const end = view.domAtPos(to, -1);
        const around = start.node instanceof Element ? start.node : start.node.parentElement;
        if (!around) continue;
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        const style = getComputedStyle(around);
        const group = highlight(effect, style.color, style.getPropertyValue("--accent").trim() || style.color, level);
        group.add(range);
        this.painted.push({ range, in: group });
      } catch {
        // A place that is not on the page: the letter simply shows.
      }
    }
    if (busy) this.frame = requestAnimationFrame(this.paint);
  };
}

/** New letters fade in, or dry like ink, as they are typed. Only what is on screen: nothing is written to the document. */
export const LetterFade = Extension.create({
  name: "letterFade",
  addProseMirrorPlugins() {
    let pressed = -Infinity;
    return [
      new Plugin<Typed[]>({
        key,
        state: {
          init: () => [],
          apply(tr, was) {
            if (!tr.docChanged) return was;
            const now = performance.now();
            const still = was
              .filter((l) => now - l.born < l.lasts)
              .map((l) => ({ ...l, from: tr.mapping.map(l.from, 1), to: tr.mapping.map(l.to, -1) }))
              .filter((l) => l.from < l.to);
            if (speaking) {
              const effect = wordEffect();
              if (effect === "off") return still;
              const come = words(tr);
              const after = Math.min(WORD_AFTER_MS, ALL_WORDS_MS / come.length);
              return [...still, ...come.map((w, i) => ({ ...w, born: now + i * after, effect, lasts: EFFECTS[effect].lasts * WORD_LASTS }))];
            }
            const effect = letterEffect();
            if (effect === "off" || now - pressed > SAME_KEY_MS) return still;
            return [...still, ...added(tr).map((l) => ({ ...l, born: now, effect, lasts: EFFECTS[effect].lasts }))];
          },
        },
        props: {
          handleDOMEvents: {
            // Not while an input method builds a word: that one keeps its own marking.
            beforeinput: (_, e) => {
              pressed = e.inputType === "insertText" ? performance.now() : -Infinity;
              return false;
            },
            // With everything selected the editor writes the letter itself, before the browser gets to it.
            keypress: () => {
              pressed = performance.now();
              return false;
            },
          },
        },
        view: (view) => new Fader(view),
      }),
    ];
  },
});
