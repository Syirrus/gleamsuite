"use client";
import { endChange, spokenPiece } from "@gleamsuite/core";
import { putBeside, takeLook, type Field } from "./fieldCaret";
import type { Paper, VoiceInk } from "./voiceInk";

/** Somewhere spoken words can go. It remembers the stretch it wrote, whatever else changes around it. */
export interface SpeakTarget {
  /** What the words go into, which decides how Ramble writes. */
  kind: "document" | "slide" | "cell" | "request" | "text";
  alive(): boolean;
  /** Makes the place ready for the voice to be drawn on. */
  paper(): Paper;
  /** The text on either side of the stretch, as far as its line goes. */
  around(): { before: string; after: string };
  /**
   * Takes back this many letters at the end of the stretch, then adds these. The first time, it replaces what is
   * selected. `apart` puts a space behind the stretch, or takes that one away again. `veil` hears where in the stretch
   * the new letters begin, and says from which letter on it stays see-through. Returns where they begin.
   */
  put(cut: number, add: string, apart?: "add" | "remove", veil?: (at: number) => number | null): number;
  /** Whether the cursor was put somewhere else since. */
  moved(): boolean;
  /** Starts a new stretch where the cursor is now. */
  anchor(): void;
  /** Shows that the stretch is being worked on. */
  working(on: boolean): void;
  /** Replaces the whole stretch at once, as one step to undo. The spaces that set it apart stay. */
  swap(text: string, veiled: boolean): void;
  end(): void;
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

/** A piece of a field's text that is shown as something special, such as the name of an attached file. */
export type Dress = (text: string) => { text: string; look?: string }[];

/** Takes the height of a line and no room, so that a last empty line is one too. */
const NOTHING = "\u200b";

/**
 * Shows a field's text a second time, exactly over it, while someone speaks into it. In this copy there is room for the
 * voice, and what stands behind the cursor moves aside for it; the field itself only ever holds the text.
 */
class FieldPaper implements Paper {
  readonly layer = document.createElement("div");
  readonly tail = document.createElement("span");
  readonly shows: Extract<Paper["shows"], { window: unknown }>;
  private body = document.createElement("div");
  private parts = { before: document.createElement("span"), said: document.createElement("span"), fresh: document.createElement("span"), after: document.createElement("span") };
  private was: Record<string, string> = {};
  private at = { x: 0, y: 0 };
  private veiled: number | null = null;
  private edges = { w: 0, h: 0, left: 0, right: 0, top: 0, bottom: 0 };
  private stop: () => void;

  constructor(private field: Field, private stretch: () => { from: number; to: number; empty: boolean }, oneLine: boolean, private dress?: Dress) {
    const { layer, tail, body, parts } = this;
    const clip = document.createElement("div");
    layer.className = "gs-voice no-print";
    clip.className = "gs-voice-window";
    body.className = "gs-voice-copy";
    tail.className = "gs-voice-tail";
    parts.fresh.className = "gs-voice-fresh";
    clip.setAttribute("aria-hidden", "true");
    body.append(parts.before, parts.said, parts.fresh, tail, parts.after);
    clip.append(body);
    layer.append(clip);
    this.shows = {
      window: () => this.edges,
      oneLine: oneLine || field instanceof HTMLInputElement,
      move: (x, y) => {
        this.at = { x, y };
        body.style.transform = `translate(${-x}px, ${-y}px)`;
        clip.toggleAttribute("data-more", y > 1);
      },
    };
    this.fit();
    putBeside(field, layer, field.parentElement!);
    this.move(field.scrollLeft, field.scrollTop);
    this.write();
    // Last, because it hides the field's own text, whose look was read before.
    field.setAttribute("data-voiced", "");
    const watch = new ResizeObserver(() => this.fit());
    watch.observe(field);
    field.addEventListener("input", this.write);
    this.stop = () => {
      watch.disconnect();
      field.removeEventListener("input", this.write);
    };
  }

  private move(x: number, y: number) {
    this.shows.move(x, y);
  }

  /** As large as the field, and its text laid out the same. */
  private fit(): void {
    const { field, body, layer } = this;
    // Another field took its place, which shows its text itself.
    if (this.was.after !== undefined && !field.isConnected) return layer.remove();
    const { oneLine } = this.shows;
    const look = takeLook(field, body);
    const sizes = [look.paddingTop, look.paddingRight, look.paddingBottom, look.paddingLeft, look.borderTopWidth, look.borderRightWidth, look.borderBottomWidth, look.borderLeftWidth];
    const [top, right, bottom, left, above, after, below, before] = sizes.map(parseFloat) as [number, number, number, number, number, number, number, number];
    // Only a field of several lines can have a scrollbar, which takes some of its width.
    const bar = field instanceof HTMLInputElement ? 0 : Math.max(0, field.offsetWidth - before - after - field.clientWidth);
    const [w, h] = [field.offsetWidth - before - after - bar, field.offsetHeight - above - below];
    this.edges = { w, h, left, right: w - right, top, bottom: h - bottom };
    Object.assign(layer.style, { left: `${field.offsetLeft + before}px`, top: `${field.offsetTop + above}px`, width: `${w}px`, height: `${h}px` });
    Object.assign(body.style, { boxSizing: "border-box", borderWidth: "0", width: oneLine ? "max-content" : `${w}px`, minWidth: `${w}px` });
    if (oneLine) body.style.whiteSpace = "pre";
    // One line stands in the middle of its field, however high that is.
    if (field instanceof HTMLInputElement) body.style.lineHeight = `${h - top - bottom}px`;
    // A field that draws its text somewhere else, such as one with attached files in it, has none of its own colour.
    if (!field.hasAttribute("data-voiced")) body.style.color = /, 0\)$/.test(look.color) ? look.caretColor : look.color;
  }

  /** A cell whose text wraps grows with the voice as it does with text (sheets.css). */
  measured(): void {
    const { field, body, shows } = this;
    if (shows.oneLine || !field.closest("[role=grid]") || body.offsetHeight <= this.edges.h + 1) return;
    field.style.setProperty("--speak-h", `${body.offsetHeight + field.offsetHeight - this.edges.h}px`);
    this.fit();
  }

  /** The copy says what the field says. */
  write = (): void => {
    const { value } = this.field;
    const { from, to, empty } = this.stretch();
    const cut = this.veiled === null ? to : Math.min(to, from + this.veiled);
    // What is selected makes way for the first word.
    this.put("before", value.slice(0, from));
    this.put("said", empty ? "" : value.slice(from, cut));
    this.put("fresh", empty ? "" : value.slice(cut, to));
    this.put("after", value.slice(to) + NOTHING);
    const ahead = value.slice(0, empty ? from : to);
    this.tail.toggleAttribute("data-apart", /\S$/.test(ahead));
    this.tail.toggleAttribute("data-before", /\S/.test(value.slice(to)));
  };

  private put(part: keyof FieldPaper["parts"], text: string): void {
    if (this.was[part] === text) return;
    this.was[part] = text;
    const el = this.parts[part];
    if (!this.dress || part === "fresh") el.textContent = text;
    else el.replaceChildren(...this.dress(text).map((p) => (p.look ? Object.assign(document.createElement("span"), { className: p.look, textContent: p.text }) : document.createTextNode(p.text))));
  }

  /** How the words that were said look. */
  mark(name: string, on: boolean): void {
    this.parts.said.classList.toggle(name, on);
  }

  get box(): HTMLElement {
    return this.field.closest<HTMLElement>("[data-speakable], .gs-searchbox") ?? this.layer;
  }

  origin() {
    const r = this.body.getBoundingClientRect();
    return { x: r.left, y: r.top, scale: this.body.offsetWidth ? r.width / this.body.offsetWidth : 1 };
  }

  upright = <T>(run: () => T): T => run();

  range(from: number, to: number): Range | null {
    const range = document.createRange();
    const spot = (at: number): [Node, number] => {
      let left = at;
      for (const part of [this.parts.said, this.parts.fresh]) {
        const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
        while (walk.nextNode()) {
          const node = walk.currentNode as Text;
          // The end of one piece is the start of the next, where the next letter stands.
          if (left < node.length) return [node, left];
          left -= node.length;
        }
      }
      return [this.parts.fresh, this.parts.fresh.childNodes.length];
    };
    range.setStart(...spot(from));
    range.setEnd(...spot(to));
    return range;
  }

  veil(from: number | null): void {
    this.veiled = from;
    this.write();
  }

  close(): void {
    this.stop();
    const { field } = this;
    field.removeAttribute("data-voiced");
    field.style.removeProperty("--speak-h");
    field.scrollLeft = this.at.x;
    field.scrollTop = this.at.y;
    this.layer.remove();
    // The cursor is drawn again.
    field.dispatchEvent(new Event("scroll"));
  }
}

/** Writes into a text field. */
export function fieldTarget(field: Field, kind: SpeakTarget["kind"], { all, dress }: { all?: boolean; dress?: Dress } = {}): SpeakTarget {
  // On a phone, taking the focus would bring up the keyboard that speaking was meant to spare.
  const used = () => document.activeElement === field;
  if (!used() && !coarse()) {
    const end = field.value.length;
    field.setSelectionRange(end, end);
    field.focus({ preventScroll: true });
  }
  if (all && used()) field.setSelectionRange(0, field.value.length);
  /** Where the cursor is. In a field that nobody is typing in, the words go to the end. */
  const cursor = (): [number, number] => (used() ? [field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length] : [field.value.length, field.value.length]);
  let [from, to] = all ? [0, field.value.length] : cursor();
  let written: string | null = null;
  let paper: FieldPaper | null = null;
  const anchor = () => {
    [from, to] = cursor();
    written = null;
    paper?.veil(null);
  };
  const end = () => (written === null ? to : from + written.length);
  const target: SpeakTarget = {
    kind,
    paper: () => (paper ??= new FieldPaper(field, () => ({ from, to: end(), empty: written === null }), kind === "cell" && !field.hasAttribute("data-wraps") && !field.value.includes("\n"), dress)),
    alive: () => field.isConnected && !field.readOnly && !field.disabled,
    around: () => ({ before: field.value.slice(0, from), after: field.value.slice(end()) }),
    put(cut, add, apart, veil) {
      // Someone typed into the stretch itself: it is theirs now, and the words go on at the cursor.
      if (written !== null && field.value.slice(from, end()) !== written) {
        anchor();
        cut = 0;
      }
      const [start, last] = [written === null ? from : end() - cut, end()];
      const stop = last + (apart === "remove" && field.value[last] === " " ? 1 : 0);
      const space = apart === "add" ? " " : "";
      const [a, b] = cursor();
      const follows = written === null || !used() || (a === last && b === last);
      change(field, start, stop, add + space);
      written = (written ?? "").slice(0, (written?.length ?? 0) - cut) + add;
      const at = written.length - add.length;
      paper?.veil(veil ? veil(at) : null);
      if (follows) {
        if (space && used()) field.setSelectionRange(end(), end());
        return at;
      }
      const shift = (at: number) => (at >= stop ? at + add.length + space.length - (stop - start) : at);
      field.setSelectionRange(shift(a), shift(b));
      return at;
    },
    moved: () => written !== null && used() && field.selectionStart === field.selectionEnd && field.selectionStart !== end(),
    anchor,
    working: (on) => paper?.mark("gs-summing", on),
    swap(text, veiled) {
      if (written === null || field.value.slice(from, end()) !== written) throw new Error("The text was changed in the meantime");
      target.put(written.length, /^\s*/.exec(written)![0] + text + /\s*$/.exec(written)![0], undefined, veiled ? () => 0 : undefined);
    },
    end() {
      paper?.close();
      paper = null;
    },
  };
  return target;
}

/** Pause between two words that were heard together, in milliseconds: they flow in rather than land in one lump. */
const [QUICKEST, SLOWEST, SPREAD, HURRY] = [55, 120, 560, 45];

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
  /** The most that ever stood there. What is written up to here again was seen before, and does not arrive anew. */
  private seen = 0;
  /** The voice up to this moment is in the words that are known. */
  private until = 0;

  constructor(readonly target: SpeakTarget, private ink: VoiceInk, private lost: (words: string) => void) {}

  /** All that was said so far, up to the moment `until`. `settled` is how much of it will not change any more. */
  say(all: string, settled: number, until: number): void {
    this.until = until;
    // A new sentence goes where the cursor is by then.
    if (!this.stay && this.written && this.written === this.wanted && settled > this.left && all.length > settled && this.said.length <= settled && this.target.alive() && this.target.moved()) {
      this.left = settled;
      this.written = "";
      this.seen = 0;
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
      this.ink.drop(this.until);
      for (const done of this.waiting.splice(0)) done();
      return;
    }
    if (!this.target.alive()) {
      this.written = this.wanted;
      if (add.trim()) this.lost(add.trim());
      return this.step();
    }
    // What was heard wrong is put right in one go, where it stands. New words come one by one.
    let word = "";
    do word += /^\s*\S+/.exec(add.slice(word.length))?.[0] ?? add.slice(word.length);
    while (word.length < cut && word.length < add.length);
    const before = this.written.length - cut;
    const plain = cut > 0 || before + word.length <= this.seen;
    this.seen = Math.max(this.seen, before + word.length);
    const first = !this.written && /^[\p{L}\p{N}]/u.test(this.target.around().after);
    if (first) this.apart = true;
    const rest = add.slice(word.length);
    const at = this.target.put(cut, word, first ? "add" : undefined, (at) => this.ink.veil(at, plain));
    this.ink.wrote(at, word, rest, this.until, plain);
    this.written = this.written.slice(0, before) + word;
    const more = rest.split(/\s+/).length;
    this.timer = setTimeout(this.step, this.hurry ? HURRY : Math.max(QUICKEST, Math.min(SLOWEST, SPREAD / more)));
  };

  /** Resolves once everything that was said stands there. */
  async done(clean?: (text: string) => string): Promise<string> {
    this.hurry = true;
    this.until = Infinity;
    if (clean) this.wanted = clean(this.wanted);
    this.timer ??= setTimeout(this.step, 0);
    await new Promise<void>((resolve) => this.waiting.push(resolve));
    return this.written.trim();
  }

  /** Puts another text in place of what was said, which turns into it. */
  async swap(text: string): Promise<void> {
    this.target.working(false);
    const veiled = await this.ink.melt();
    if (!this.target.alive()) return;
    try {
      this.target.swap(text, veiled);
    } catch (err) {
      this.ink.show();
      throw err;
    }
    if (veiled) this.ink.raise();
    await this.ink.settled();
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
