import { GlideCaret, type CaretSpot } from "./glideCaret";
import { onSmoothTyping, smoothTyping } from "./smoothTyping";

/** Hebrew, Arabic and other text that runs from right to left. */
export const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

/** Marks text whose cursor is drawn here. */
const DRAWN = "data-own-caret";

/**
 * Draws the gliding cursor over one piece of editable text and hides the browser's own there. Kinds of text differ in
 * how to find the cursor's place, which is left to the classes that build on this. Whenever that place is not certain,
 * the browser's own cursor shows instead.
 */
export abstract class CaretKeeper {
  private caret = new GlideCaret();
  private frame = 0;
  private composing = false;
  private stop: (() => void)[] = [];

  constructor(protected dom: HTMLElement) {
    this.listen(dom, "focus", () => this.queue());
    this.listen(dom, "blur", () => this.queue());
    // Input methods for Chinese, Japanese and others mark the word being built, with the browser's cursor in it.
    this.listen(dom, "compositionstart", () => {
      this.composing = true;
      this.place(false);
    });
    this.listen(dom, "compositionend", () => {
      this.composing = false;
      this.queue();
    });
    // Scrolled text, also in a table or code block inside it, moves under the cursor.
    this.listen(dom, "scroll", () => this.place(false), { capture: true, passive: true });
    // Called after layout and before painting, so the cursor never trails text that was laid out anew.
    const resized = new ResizeObserver(() => this.place(false));
    resized.observe(dom);
    this.stop.push(() => resized.disconnect(), onSmoothTyping(() => this.queue()));
  }

  /** Whether the text takes typing now. */
  protected abstract editable(): boolean;
  /** Where the browser would draw its cursor, null when that cannot be told for certain, "none" when it would draw none. */
  protected abstract spot(): CaretSpot | null | "none";
  /** Whether the last change came from this person, so the cursor glides, or from elsewhere, so it keeps to its text. */
  protected glides(): boolean {
    return true;
  }
  /** An element around the text that is turned by its `transform`, if there is one. */
  protected turned(): HTMLElement | null {
    return null;
  }

  /** Adds what is drawn to the page, in the element around the text. */
  protected put(part: HTMLElement, host: HTMLElement): void {
    host.append(part);
  }

  protected listen(target: EventTarget, type: string, run: () => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, run, options);
    this.stop.push(() => target.removeEventListener(type, run, options));
  }

  /** Once per frame, right before it is drawn: the text and the cursor change in the same frame. */
  queue(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.place(this.glides());
    });
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    for (const stop of this.stop) stop();
    this.caret.destroy();
    this.dom.removeAttribute(DRAWN);
  }

  private place(glide: boolean): void {
    const { dom, caret } = this;
    const host = dom.parentElement;
    if (!host) return caret.hide();
    // Places on the screen say little about turned text. It is set upright to measure it and turned back before
    // anything is drawn; the cursor lies inside the turned element and so turns along.
    const turned = this.turned();
    const angle = turned?.style.transform ?? "";
    if (turned) turned.style.transform = "none";
    try {
      const off = !smoothTyping() || !this.editable() || this.composing;
      let spot: CaretSpot | null | "none" = off ? null : "none";
      // While someone speaks into it, the cursor is the microphone (lib/voiceInk.ts).
      if (!off && !dom.hasAttribute("data-voiced") && dom.ownerDocument.activeElement === dom && document.hasFocus()) {
        try {
          spot = this.spot();
        } catch {
          spot = null; // A place that cannot be measured.
        }
      }
      // Hides the browser's own (globals.css), whatever colour the page gave it.
      dom.toggleAttribute(DRAWN, !!spot);
      if (spot && spot !== "none") {
        caret.mount(host, (layer) => this.put(layer, host));
        caret.show(spot, glide);
      } else caret.hide();
    } finally {
      if (turned) turned.style.transform = angle;
    }
  }
}
