import { cursorLook } from "./smoothTyping";

/** Where a text cursor stands, in the window's pixels. */
export interface CaretSpot {
  x: number;
  top: number;
  height: number;
  color: string;
}

/** Width of the layer the cursor is drawn in, only there to learn how far the page around it is zoomed. */
const RULER = 100;
/** How wide the cursor is drawn. On a slide shown small it would shrink along with the text, so it is never less than this on screen. */
const WIDTH = { thin: 1, normal: 2, thick: 3 };
/** Moves further up or down than this many lines are jumps, to another part of the text: gliding there only distracts. */
const NEAR_LINES = 3;

/**
 * A text cursor that glides to its new place instead of jumping there. The browser cannot animate its own, so whoever
 * uses this hides that one. It is moved with a CSS transition on `transform`, which the browser runs apart from the
 * page's own work and at the screen's full speed; the text itself is never touched or held back.
 */
export class GlideCaret {
  private layer = document.createElement("div");
  private bar = document.createElement("div");
  private at: { x: number; y: number; height: number } | null = null;

  constructor() {
    this.layer.className = "gs-caret-layer no-print";
    this.layer.setAttribute("aria-hidden", "true");
    this.layer.style.width = `${RULER}px`;
    this.bar.className = "gs-caret";
    this.bar.hidden = true;
    this.layer.append(this.bar);
  }

  /** Draws the cursor inside this element, so it scrolls and is cut off together with the text. */
  mount(host: HTMLElement, put: (layer: HTMLElement) => void): void {
    if (this.layer.parentNode !== host) put(this.layer);
  }

  show(spot: CaretSpot, glide: boolean): void {
    const origin = this.layer.getBoundingClientRect();
    const scale = origin.width / RULER;
    if (!scale) return this.hide();
    // On a whole pixel of the screen, so it stays sharp when it stands still.
    const grain = scale * (window.devicePixelRatio || 1);
    const snap = (n: number) => Math.round((n / scale) * grain) / grain;
    const look = cursorLook();
    const width = Math.max(WIDTH[look.width], WIDTH[look.width] / scale);
    // The browser's cursor is one pixel wide; this one has the same middle.
    const next = { x: snap(spot.x - origin.left + (scale - width * scale) / 2), y: snap(spot.top - origin.top), height: snap(spot.height) };
    const last = this.at;
    const { style, dataset } = this.bar;
    const color = look.color === "accent" ? "var(--accent)" : spot.color;
    if (style.backgroundColor !== color) style.backgroundColor = color;
    dataset.speed = look.speed;
    dataset.blink = look.blink;
    style.width = `${width}px`;
    if (last && last.x === next.x && last.y === next.y && last.height === next.height) return;
    dataset.glide = String(glide && !!last && Math.abs(next.y - last.y) <= NEAR_LINES * Math.max(next.height, last.height));
    style.transform = `translate(${next.x}px, ${next.y}px)`;
    style.height = `${next.height}px`;
    // Fully visible while it moves; the blinking starts again from there. Two names for one animation restart it.
    dataset.beat = dataset.beat === "a" ? "b" : "a";
    this.at = next;
    this.bar.hidden = false;
  }

  hide(): void {
    this.bar.hidden = true;
    // It appears at its next place rather than gliding over from the old one.
    this.at = null;
  }

  destroy(): void {
    this.layer.remove();
  }
}
