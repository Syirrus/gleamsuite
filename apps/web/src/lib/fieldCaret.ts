"use client";
import * as React from "react";
import { CaretKeeper, RIGHT_TO_LEFT } from "./caretKeeper";
import type { CaretSpot } from "./glideCaret";

/** What decides where each letter of a text field stands. */
const LOOK = [
  "width", "boxSizing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "fontStretch", "fontKerning", "fontVariant", "fontFeatureSettings", "fontVariationSettings",
  "lineHeight", "letterSpacing", "wordSpacing", "textAlign", "textIndent", "textTransform", "textRendering", "tabSize",
  "whiteSpace", "overflowWrap", "wordBreak", "lineBreak",
] as const;

/** Takes no room, but has the height of the text around it. */
const NOTHING = "\u200b";
/** Copying a text this long on every key would be felt; the browser's own cursor does there. */
const LONG = 10_000;
/** Letters measured together, so joined ones and ones with accents are never cut in two. */
const TOGETHER = 16;
const LOOK_AGAIN_MS = 300;

export type Field = HTMLInputElement | HTMLTextAreaElement;
/** Kinds of input that tell where the cursor is. Email and number fields do not. */
const KINDS = new Set(["text", "search", "tel", "url"]);
/** Passwords are never copied, not even one that is being shown. */
const isPlainField = (el: Element | null): el is Field =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && KINDS.has(el.type) && !/password|one-time-code/.test(el.autocomplete));

/** Makes an element lay out its text as this field does. */
export function takeLook(field: Field, copy: HTMLElement): CSSStyleDeclaration {
  const look = getComputedStyle(field);
  for (const name of LOOK) copy.style[name] = look[name];
  return look;
}

/** Adds something to the page beside a field, over it when the field itself lies over others. */
export function putBeside(field: Field, part: HTMLElement, host: HTMLElement): void {
  // Before the last child: page styles space out all children but the last, and that has to stay the same one.
  host.insertBefore(part, host.lastChild);
  const { position, zIndex } = getComputedStyle(field);
  if (position !== "static") part.style.zIndex = String((parseInt(zIndex) || 0) + 1);
}

/**
 * Finds where the cursor of a text field stands. Browsers do not say, so its text is laid out a second time, unseen, in
 * an element that looks the same, and measured there.
 */
class FieldRuler {
  private copy = document.createElement("div");
  private text = document.createTextNode("");

  constructor(private field: Field) {
    this.copy.setAttribute("aria-hidden", "true");
    this.copy.className = "gs-caret-copy no-print";
    this.copy.append(this.text);
  }

  destroy(): void {
    this.copy.remove();
  }

  /** The place in the window's pixels, null when it cannot be told for certain, "none" while text is selected. */
  spot(): CaretSpot | null | "none" {
    const { field, copy, text } = this;
    const { value, selectionStart: at } = field;
    if (at === null) return null;
    if (at !== field.selectionEnd) return "none";
    if (value.length > LONG || RIGHT_TO_LEFT.test(value) || !field.parentElement) return null;

    const look = takeLook(field, copy);
    const oneLine = field instanceof HTMLInputElement;
    if (oneLine) copy.style.whiteSpace = "pre";
    // A scrollbar that takes room leaves less of it for the text.
    const bar = field.offsetWidth - field.clientWidth - parseFloat(look.borderLeftWidth) - parseFloat(look.borderRightWidth);
    if (bar >= 1) copy.style.paddingRight = `${parseFloat(look.paddingRight) + bar}px`;
    const starts = at === 0 || value[at - 1] === "\n";
    const shown = starts ? value.slice(0, at) + NOTHING + value.slice(at) : value;
    if (text.data !== shown) text.data = shown;
    if (copy.parentNode !== field.parentElement) putBeside(field, copy, field.parentElement);

    // The last box of a stretch: at the start of a line, Safari also gives one for the end of the line above.
    const box = (from: number, to: number) => {
      const range = document.createRange();
      range.setStart(text, from);
      range.setEnd(text, to);
      return [...range.getClientRects()].at(-1);
    };
    const line = value.lastIndexOf("\n", at - 1) + 1;
    const before = starts ? box(at, at + 1) : box(Math.max(line, at - TOGETHER), at);
    if (!before?.height) return null;
    if (!starts && at < value.length && value[at] !== "\n") {
      // Where a line wraps, this place is the end of one line and the start of the next; only the browser knows which it shows.
      const after = box(at, at + 1);
      if (!after || Math.abs(after.top - before.top) > before.height / 2) return null;
    }

    const from = copy.getBoundingClientRect();
    const to = field.getBoundingClientRect();
    const scale = to.width / field.offsetWidth;
    const x = to.left + (starts ? before.left : before.right) - from.left - field.scrollLeft * scale;
    // One line stands in the middle of its field, however high that is.
    const [above, below] = [parseFloat(look.paddingTop), parseFloat(look.paddingBottom)];
    const top = oneLine
      ? to.top + (field.clientTop + above + (field.clientHeight - above - below) / 2) * scale - before.height / 2
      : to.top + before.top - from.top - field.scrollTop * scale;
    // Scrolled out of the field, or beyond its edge after spaces at the end of a line.
    const left = to.left + field.clientLeft * scale;
    const roof = to.top + field.clientTop * scale;
    if (x < left - 1 || x > left + field.clientWidth * scale + 1 || top < roof - 1 || top + before.height > roof + field.clientHeight * scale + 1) return null;
    return { x, top, height: before.height, color: field.style.caretColor || look.color };
  }
}

/** The gliding cursor of a text field. */
class FieldCaret extends CaretKeeper {
  private ruler: FieldRuler;
  private timer: ReturnType<typeof setInterval>;

  constructor(private field: Field) {
    super(field);
    this.ruler = new FieldRuler(field);
    this.listen(field, "input", () => this.queue());
    // Text set by the page itself, such as a box emptied after sending, tells nobody. It mostly follows a key or a
    // click; the timer catches the rest, and runs only while the field is in use.
    for (const type of ["selectionchange", "keydown", "keyup", "click"]) this.listen(document, type, () => this.queue());
    this.timer = setInterval(() => this.queue(), LOOK_AGAIN_MS);
  }

  destroy(): void {
    clearInterval(this.timer);
    super.destroy();
    this.ruler.destroy();
  }

  protected editable(): boolean {
    return !this.field.readOnly && !this.field.disabled && isPlainField(this.field);
  }

  protected put(part: HTMLElement, host: HTMLElement): void {
    putBeside(this.field, part, host);
  }

  protected spot(): CaretSpot | null | "none" {
    return this.ruler.spot();
  }
}

/**
 * Gives the gliding cursor to whichever text field is being typed in, anywhere in the app: search boxes, cells, notes
 * and forms alike. What is typed, the browser's undo and the fields themselves stay as they are.
 */
export function SmoothFields(): null {
  React.useEffect(() => {
    let caret: FieldCaret | null = null;
    const leave = () => {
      caret?.destroy();
      caret = null;
    };
    const enter = () => {
      leave();
      const field = document.activeElement;
      if (!isPlainField(field)) return;
      caret = new FieldCaret(field);
      caret.queue();
    };
    enter();
    document.addEventListener("focusin", enter);
    document.addEventListener("focusout", leave);
    return () => {
      document.removeEventListener("focusin", enter);
      document.removeEventListener("focusout", leave);
      leave();
    };
  }, []);
  return null;
}
