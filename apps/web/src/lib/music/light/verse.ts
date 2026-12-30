import { musicLyrics } from "@gleamsuite/core";
import { clamp, mix, rgb, type Scene } from "./brush";

/* The words over a moving picture: the line that is sung, and the one that comes. */

export const INK = [244, 241, 234] as const;
export const FONT = "-apple-system,BlinkMacSystemFont,Inter,'Segoe UI',sans-serif";
/** A line is up a little before it is sung, so that one can sing along. */
const EARLY = 0.25;
const GAP = 0.55;

interface Laid {
  rows: { text: string; x: number; at: number }[][];
  top: number;
  high: number;
}

export class Verse {
  private lines: musicLyrics.Line[] = [];
  private laid: Laid[] = [];
  private seen = new Float32Array(0);
  private wide = 0;
  private f = 0;
  /** Where the top of the first line would stand. */
  private y: number | null = null;

  set(lines: musicLyrics.Line[] | null) {
    if (lines === this.lines) return;
    this.lines = lines ?? [];
    this.seen = new Float32Array(this.lines.length);
    this.wide = 0;
    this.y = null;
  }
  get some() {
    return this.lines.length > 0;
  }
  private lay(x: CanvasRenderingContext2D, W: number, f: number) {
    [this.wide, this.f] = [W, f];
    x.font = `700 ${f}px ${FONT}`;
    const most = Math.min(W - 44, 860);
    const space = x.measureText(" ").width;
    let top = 0;
    this.laid = this.lines.map((l) => {
      const rows: Laid["rows"] = [];
      let row: Laid["rows"][number] = [];
      let w = 0;
      const end = () => {
        const left = (W - w) / 2;
        rows.push(row.map((r) => ({ ...r, x: left + r.x })));
        [row, w] = [[], 0];
      };
      for (const word of l.words ?? l.text.split(" ").filter(Boolean).map((text) => ({ text, at: l.at }))) {
        const own = x.measureText(word.text).width;
        if (row.length && w + space + own > most) end();
        const from = row.length ? w + space : 0;
        row.push({ text: word.text, x: from, at: word.at });
        w = from + own;
      }
      if (row.length) end();
      const high = rows.length * f * 1.22;
      const one = { rows, top, high };
      // A pause takes no room.
      top += high ? high + f * GAP : 0;
      return one;
    });
    if (this.seen.length !== this.lines.length) this.seen = new Float32Array(this.lines.length);
  }
  /** `where`: above the picture or below it. */
  draw({ x, w: W, h: H, top, bottom, t, dt, paint }: Scene, where: "top" | "bottom") {
    const { lines } = this;
    if (!lines.length) return;
    const now = musicLyrics.lineAt(lines, t + EARLY);
    // A phone on its side has little room between the controls.
    const size = clamp(Math.min(W * 0.06, (bottom - top) * 0.11), 19, 36);
    if (this.wide !== W || Math.abs(size - this.f) > 0.5) {
      const stood = this.laid[Math.max(0, now)]?.top ?? 0;
      this.lay(x, W, size);
      if (this.y !== null) this.y += stood - this.laid[Math.max(0, now)]!.top;
    }
    let next = now + 1;
    while (next < lines.length && !lines[next]!.text) next++;
    const [a, b] = [this.laid[Math.max(0, now)]!, this.laid[Math.min(next, lines.length - 1)]!];
    const { f } = this;
    // What stands: this line and the next one, whatever they need.
    const small = bottom - top < 6 * f;
    const last = small ? a : b;
    const high = last.top + last.high - a.top;
    const want = (where === "top" ? top + f * 0.4 : bottom - high - f * 0.35) - a.top;
    const jump = !dt || this.y === null || Math.abs(want - this.y) > H;
    this.y = jump ? want : mix(this.y!, want, 1 - Math.exp(-dt * 7));

    const [from, to] = [this.y + a.top - f, this.y + b.top + b.high + f];
    const g = where === "top" ? x.createLinearGradient(0, 0, 0, to + f * 2) : x.createLinearGradient(0, from - f * 2, 0, H);
    for (const [p, k] of where === "top" ? ([[0, 0.94], [0.7, 0.78], [1, 0]] as const) : ([[0, 0], [0.3, 0.7], [1, 0.88]] as const)) g.addColorStop(p, rgb(paint.g, k));
    x.fillStyle = g;
    if (where === "top") x.fillRect(0, 0, W, to + f * 2);
    else x.fillRect(0, from - f * 2, W, H);

    x.font = `700 ${f}px ${FONT}`;
    x.textAlign = "left";
    x.textBaseline = "alphabetic";
    for (let i = Math.max(0, now - 2); i <= Math.min(lines.length - 1, next + 1); i++) {
      const l = this.laid[i]!;
      if (!l.rows.length) continue;
      // The next line stays away while a long pause lasts.
      const aim = i === now ? 1 : i === next && (!small || now < 0) ? (lines[i]!.at - t < 7 ? 0.42 : 0) : 0;
      const seen = (this.seen[i] = jump ? aim : mix(this.seen[i]!, aim, 1 - Math.exp(-dt * (aim ? 8 : 11))));
      if (seen < 0.02) continue;
      const each = !!lines[i]!.words;
      l.rows.forEach((row, r) => {
        const y = this.y! + l.top + (r + 0.88) * f * 1.22;
        for (const word of row) {
          const lit = each && i === now ? mix(0.45, 1, clamp((t - word.at + 0.05) / 0.14)) : 1;
          x.fillStyle = rgb(INK, seen * lit);
          x.fillText(word.text, word.x, y);
        }
      });
    }
  }
}
