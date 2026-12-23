"use client";
import { endChange, spokenPiece } from "@gleamsuite/core";
import { FieldRuler, type Field } from "./fieldCaret";

/** A place in the window's pixels where text goes on: the left edge and height of a cursor there. */
export interface Place {
  x: number;
  top: number;
  height: number;
}

/** Somewhere spoken words can go. It remembers the stretch it wrote, whatever else changes around it. */
export interface SpeakTarget {
  /** What the words go into, which decides how Ramble writes. */
  kind: "document" | "slide" | "cell" | "request" | "text";
  /** Where the next word goes. Null when that cannot be told. */
  place(): Place | null;
  /** The part of the window it can be seen in. */
  room(): DOMRect;
  alive(): boolean;
  /** The text on either side of the stretch, as far as its line goes. */
  around(): { before: string; after: string };
  /** Whether the line ends there and shows nothing else, so there is room for a sign that more words come. */
  ends(): boolean;
  /**
   * Takes back this many letters at the end of the stretch, then adds these. The first time, it replaces what is
   * selected. `apart` puts a space behind the stretch, or takes that one away again.
   */
  put(cut: number, add: string, apart?: "add" | "remove"): void;
  /** Whether the cursor was put somewhere else since. */
  moved(): boolean;
  /** Starts a new stretch where the cursor is now. */
  anchor(): void;
  /** Shows that the stretch is being worked on. */
  working(on: boolean): void;
  /** Replaces the whole stretch at once, as one step to undo. The spaces that set it apart stay. */
  swap(text: string): void;
  end(): void;
}

/** The nearest box around an element that scrolls, or the window. */
export function roomOf(el: Element): DOMRect {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at.getBoundingClientRect();
  }
  return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
}

const coarse = () => window.matchMedia("(pointer: coarse)").matches;

/** Changes part of a field's text as typing would, so the field's own undo takes it back. */
function change(field: Field, from: number, to: number, text: string): void {
  if (document.activeElement === field) {
    const was = field.value;
    field.setSelectionRange(from, to);
    if (text) document.execCommand("insertText", false, text);
    else if (from !== to) document.execCommand("delete");
    if (field.value !== was) return;
  }
  field.setRangeText(text, from, to, "end");
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}

/** Writes into a text field. */
export function fieldTarget(field: Field, kind: SpeakTarget["kind"], { all }: { all?: boolean } = {}): SpeakTarget {
  const ruler = new FieldRuler(field);
  // On a phone, taking the focus would bring up the keyboard that speaking was meant to spare.
  if (document.activeElement !== field && !coarse()) {
    const end = field.value.length;
    field.setSelectionRange(end, end);
    field.focus({ preventScroll: true });
  }
  if (all) field.setSelectionRange(0, field.value.length);
  let [from, to] = [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length];
  let written: string | null = null;
  const anchor = () => {
    from = field.selectionStart ?? field.value.length;
    to = field.selectionEnd ?? from;
    written = null;
  };
  const end = () => (written === null ? to : from + written.length);
  const target: SpeakTarget = {
    kind,
    place() {
      const at = field.selectionStart === end() && field.selectionStart === field.selectionEnd ? ruler.spot() : null;
      if (at && at !== "none") return at;
      // Unsure, such as where a line wraps: under the start of the text, which is never wrong by much.
      const [box, look] = [field.getBoundingClientRect(), getComputedStyle(field)];
      return { x: box.left + parseFloat(look.paddingLeft), top: box.top + parseFloat(look.paddingTop), height: parseFloat(look.lineHeight) || box.height };
    },
    room: () => roomOf(field),
    alive: () => field.isConnected && !field.readOnly && !field.disabled,
    around: () => ({ before: field.value.slice(0, from), after: field.value.slice(end()) }),
    ends: () => field.value !== "" && /^(\n|$)/.test(field.value.slice(end())),
    put(cut, add, apart) {
      // Someone typed into the stretch itself: it is theirs now, and the words go on at the cursor.
      if (written !== null && field.value.slice(from, end()) !== written) {
        anchor();
        cut = 0;
      }
      const [start, last] = [written === null ? from : end() - cut, end()];
      const stop = last + (apart === "remove" && field.value[last] === " " ? 1 : 0);
      const space = apart === "add" ? " " : "";
      const [a, b] = [field.selectionStart ?? stop, field.selectionEnd ?? stop];
      const follows = written === null || (a === last && b === last);
      change(field, start, stop, add + space);
      written = (written ?? "").slice(0, (written?.length ?? 0) - cut) + add;
      if (follows) return space ? field.setSelectionRange(end(), end()) : undefined;
      const shift = (at: number) => (at >= stop ? at + add.length + space.length - (stop - start) : at);
      field.setSelectionRange(shift(a), shift(b));
    },
    moved: () => written !== null && field.selectionStart === field.selectionEnd && field.selectionStart !== end(),
    anchor,
    working(on) {
      field.classList.toggle("gs-summing-field", on);
    },
    swap(text) {
      if (written === null || field.value.slice(from, end()) !== written) throw new Error("The text was changed in the meantime");
      target.put(written.length, /^\s*/.exec(written)![0] + text + /\s*$/.exec(written)![0]);
    },
    end() {
      field.classList.remove("gs-summing-field");
      ruler.destroy();
    },
  };
  return target;
}

/** Pause between two words that were heard together, in milliseconds: they flow in rather than land in one lump. */
const [QUICKEST, SLOWEST, SPREAD, HURRY] = [30, 120, 560, 24];

/** Writes what is being said into its place, word by word, and mends the end where later sound changed it. */
export class Writer {
  /** What stands there, and what should. Both begin with the space that keeps them from the word before. */
  private written = "";
  private wanted = "";
  private lead = "";
  /** Text follows right behind, so a space was put between. */
  private apart = false;
  /** How much of all that was said belongs to earlier stretches. */
  private left = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waiting: (() => void)[] = [];
  private hurry = false;
  private said = "";
  /** Stays with one stretch, also when the cursor is moved: Ramble replaces it as a whole. */
  stay = false;

  constructor(readonly target: SpeakTarget, private lost: (words: string) => void) {}

  /** All that was said so far. `settled` is how much of it will not change any more. */
  say(all: string, settled: number): void {
    // A new sentence goes where the cursor is by then.
    if (!this.stay && this.written && this.written === this.wanted && settled > this.left && all.length > settled && this.said.length <= settled && this.target.alive() && this.target.moved()) {
      this.left = settled;
      this.written = "";
      this.target.anchor();
    }
    this.said = all;
    const text = all.slice(this.left).trimStart();
    if (!this.written) this.lead = "";
    if (text && !this.written) {
      const { before, after } = this.target.around();
      this.lead = /^\s/.test(spokenPiece(before + after, before.length, before.length, text)) ? " " : "";
    }
    this.wanted = text && this.lead + text;
    this.timer ??= setTimeout(this.step, 0);
  }

  private step = (): void => {
    this.timer = undefined;
    const { cut, add } = endChange(this.written, this.wanted);
    if (!cut && !add) {
      for (const done of this.waiting.splice(0)) done();
      return;
    }
    if (!this.target.alive()) {
      this.written = this.wanted;
      if (add.trim()) this.lost(add.trim());
      return this.step();
    }
    const word = /^\s*\S+/.exec(add)?.[0] ?? add;
    const first = !this.written && /^[\p{L}\p{N}]/u.test(this.target.around().after);
    if (first) this.apart = true;
    this.target.put(cut, word, first ? "add" : undefined);
    this.written = this.written.slice(0, this.written.length - cut) + word;
    const more = add.slice(word.length).split(/\s+/).length;
    this.timer = setTimeout(this.step, this.hurry ? HURRY : Math.max(QUICKEST, Math.min(SLOWEST, SPREAD / more)));
  };

  /** Resolves once everything that was said stands there. */
  async done(clean?: (text: string) => string): Promise<string> {
    this.hurry = true;
    if (clean) this.wanted = clean(this.wanted);
    this.timer ??= setTimeout(this.step, 0);
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    return this.written.trim();
  }

  /** Puts another text in place of what was said. */
  swap(text: string): void {
    this.target.swap(text);
  }

  /** Takes everything back, as if nothing had been said. */
  takeBack(): void {
    this.stop();
    if (this.written && this.target.alive()) this.target.put(this.written.length, "", this.apart ? "remove" : undefined);
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
