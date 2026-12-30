import { musicLyrics, musicNotes } from "@gleamsuite/core";
import { blend, clamp, glow, ground, rgb, WHITE, type Rgb, type Scene } from "./brush";
import { SIGNS, type Sign } from "./signs";
import { FONT, INK } from "./verse";

/*
 * The notes of a song while it plays: running past on two staves, on the pages of a book, or falling on a keyboard.
 * What they are was heard by software (see music-notes.ts in core), so those it was unsure of are drawn faintly.
 */

type Sheet = musicNotes.Sheet;
type Chord = musicNotes.Chord;
type Sung = { q: number; to: number; text: string; line: number };
export type Score = "run" | "paper" | "keys";
const { SURE } = musicNotes;
const BROWN: Rgb = [38, 31, 26];
const LEAF = "#f7f0e1";
/** Where the signs of a key stand on the upper staff. On the lower one they are two octaves deeper. */
const SHARPS = [38, 35, 39, 36, 33, 37, 34];
const FLATS = [34, 37, 33, 36, 32, 35, 31];
const isBlack = (key: number) => [1, 3, 6, 8, 10].includes(key % 12);

const paths = new Map<Sign, Path2D>();
function put(x: CanvasRenderingContext2D, sign: Sign, X: number, Y: number, sp: number, color: string) {
  let p = paths.get(sign);
  if (!p) paths.set(sign, (p = new Path2D(SIGNS[sign])));
  const k = sp / 250;
  x.save();
  x.translate(X, Y);
  x.scale(k, -k);
  x.fillStyle = color;
  x.fill(p);
  x.restore();
}
/** The first chord that is not before `q`. */
function firstAt(l: readonly { q: number }[], q: number): number {
  let [a, b] = [0, l.length];
  while (a < b) {
    const m = (a + b) >> 1;
    if (l[m]!.q < q) a = m + 1;
    else b = m;
  }
  return a;
}
const yOf = (y: readonly [number, number], sp: number, staff: 0 | 1, step: number) => y[staff] + sp * 4 - ((step - (staff ? 18 : 30)) * sp) / 2;

/** How much a chord glows, and what is left of its light after it was played. */
const lit = (q: number, c: Chord) => {
  const d = q - c.q;
  const len = Math.max(1.6, c.len);
  return { heat: d < 0 ? 0 : d < len ? 1 : clamp(1 - (d - len) / 5), ring: d < 0 ? 0 : clamp(1 - d / 3.2), past: d > len };
};
interface Part {
  x: CanvasRenderingContext2D;
  sp: number;
  /** Between the staves, in spaces. */
  gap: number;
  /** Where a moment stands. */
  X: (q: number) => number;
  from: number;
  to: number;
  y: number;
  left: number;
  right: number;
  ink: Rgb;
  hot: Rgb;
  line: number;
  paper: boolean;
  fade: number;
  state: (c: Chord) => { heat: number; ring: number; a: number };
}
/** One stretch of music on two staves. */
function staves(s: Sheet, o: Part): [number, number] {
  const { x, sp, X, from, to, ink, hot } = o;
  const Y: [number, number] = [o.y, o.y + sp * (4 + o.gap)];
  const y = (staff: 0 | 1, step: number) => yOf(Y, sp, staff, step);
  x.lineWidth = Math.max(1, sp * 0.11);
  x.strokeStyle = rgb(ink, o.line);
  x.beginPath();
  for (const t of Y) {
    for (let i = 0; i < 5; i++) {
      x.moveTo(o.left, t + i * sp);
      x.lineTo(o.right, t + i * sp);
    }
  }
  for (let b = Math.max(0, Math.ceil(from / s.bar)); b <= Math.floor(to / s.bar); b++) {
    const at = X(b * s.bar) - sp * 1.6;
    if (at <= o.left + sp || at > o.right + 1) continue;
    x.moveTo(at, Y[0]);
    x.lineTo(at, Y[1] + 4 * sp);
  }
  x.stroke();

  for (const staff of [0, 1] as const) {
    const list = s.staves[staff];
    const done = new Set<Chord[]>();
    // A bar in which this hand does nothing has a rest.
    if (o.paper) {
      for (let b = Math.ceil(from / s.bar); b * s.bar <= to && b * s.bar <= s.end; b++) {
        const c = list[firstAt(list, b * s.bar)];
        if (!c || c.q >= (b + 1) * s.bar) put(x, "rest", (X(b * s.bar) + X((b + 1) * s.bar)) / 2 - sp * 1.5, Y[staff] + sp, sp, rgb(ink, 0.8));
      }
    }
    for (let i = firstAt(list, from - 4); i < list.length && list[i]!.q <= to + 4; i++) {
      const c = list[i]!;
      const L = o.state(c);
      if (!L.a) continue;
      const together = c.beam ?? [c];
      const steps = together.flatMap((k) => k.notes.filter((n) => n.sure >= SURE || !k.loud).map((n) => n.step));
      const up = steps.reduce((a, b) => a + b, 0) / steps.length < (staff ? 22 : 34);
      const cx = X(c.q);
      const ink1 = rgb(blend(ink, hot, L.heat), L.a);
      const faint = rgb(blend(ink, hot, L.heat * 0.8), L.a * 0.34);
      const low = staff ? 18 : 30;
      for (const n of c.notes) {
        const weak = n.sure < SURE;
        const color = weak ? faint : ink1;
        const [nx, ny] = [cx + (n.aside ? (up ? 1 : -1) * sp * 1.16 : 0), y(staff, n.step)];
        if (n.step <= low - 2 || n.step >= low + 10) {
          x.strokeStyle = rgb(ink, o.line * (weak ? 0.5 : 1.3));
          x.lineWidth = Math.max(1, sp * 0.13);
          x.beginPath();
          const dash = (l: number) => {
            x.moveTo(nx - sp * 0.95, y(staff, l));
            x.lineTo(nx + sp * 0.95, y(staff, l));
          };
          for (let l = low - 2; l >= n.step; l -= 2) dash(l);
          for (let l = low + 10; l <= n.step; l += 2) dash(l);
          x.stroke();
        }
        if (L.ring > 0 && !weak) {
          const r = sp * (2.2 + (1 - L.ring) * 2.6);
          x.globalCompositeOperation = o.paper ? "source-over" : "lighter";
          x.globalAlpha = L.ring * (o.paper ? 0.35 : 0.75) * o.fade;
          x.drawImage(glow(hot), nx - r, ny - r, r * 2, r * 2);
          x.globalAlpha = o.fade;
          x.globalCompositeOperation = "source-over";
        }
        const z = weak ? 1 : 1 + L.ring * 0.22;
        const head: Sign = weak || c.len < 8 ? "head" : c.len < 16 ? "half" : "whole";
        put(x, head, nx - sp * (head === "whole" ? 0.84 : 0.59) * z, ny, sp * z, color);
        if (n.sign !== null) put(x, n.sign ? (n.sign > 0 ? "sharp" : "flat") : "natural", cx - sp * (c.notes.some((k) => k.aside) && !up ? 2.9 : 1.75), ny, sp, color);
        if (!weak && c.loud && [3, 6, 12].includes(c.len)) {
          x.fillStyle = color;
          x.beginPath();
          x.arc(nx + sp * 1.05, ny - (n.step % 2 === low % 2 ? sp / 2 : 0), sp * 0.21, 0, 7);
          x.fill();
        }
      }
      if (!c.loud || c.len >= 16) continue;
      /* the stem, and the beam or the flag at its end */
      const own = c.notes.filter((n) => n.sure >= SURE).map((n) => n.step);
      const root = y(staff, up ? Math.min(...own) : Math.max(...own));
      const sx = cx + (up ? 1 : -1) * sp * 0.545;
      let tip = y(staff, up ? Math.max(...own) : Math.min(...own)) + (up ? -1 : 1) * sp * 3.4;
      if (c.beam) {
        const [F, Z] = [together[0]!, together.at(-1)!];
        const far = (k: Chord) => {
          const all = k.notes.filter((n) => n.sure >= SURE).map((n) => y(staff, n.step));
          return up ? Math.min(...all) : Math.max(...all);
        };
        const slope = clamp((far(Z) - far(F)) * 0.4, -sp * 1.1, sp * 1.1);
        const [x0, x1] = [X(F.q), X(Z.q)];
        const along = (k: number) => (k - x0) / (x1 - x0 || 1);
        let base = up ? Infinity : -Infinity;
        for (const k of together) {
          const v = far(k) + (up ? -1 : 1) * sp * 3 - slope * along(X(k.q));
          base = up ? Math.min(base, v) : Math.max(base, v);
        }
        const height = (k: number) => base + slope * along(k);
        tip = height(cx);
        if (!done.has(together)) {
          done.add(together);
          const dx = (up ? 1 : -1) * sp * 0.545;
          const thick = sp * 0.48 * (up ? 1 : -1);
          const l = o.state(Z);
          x.fillStyle = rgb(blend(ink, hot, l.heat * 0.5), l.a);
          const beam = (a: number, b: number, under: number) => {
            x.beginPath();
            x.moveTo(a + dx, height(a) + under);
            x.lineTo(b + dx, height(b) + under);
            x.lineTo(b + dx, height(b) + under + thick);
            x.lineTo(a + dx, height(a) + under + thick);
            x.fill();
          };
          beam(x0, x1, 0);
          together.forEach((k, j) => {
            if (k.len > 1) return;
            const at = X(k.q);
            const after = together[j + 1];
            if (after?.len === 1) beam(at, X(after.q), thick * 1.55);
            else if (together[j - 1]?.len !== 1) beam(at, at + (j ? -sp : sp) * 0.9, thick * 1.55);
          });
        }
      }
      x.strokeStyle = ink1;
      x.lineWidth = Math.max(1.1, sp * 0.13);
      x.beginPath();
      x.moveTo(sx, root + (up ? -sp * 0.15 : sp * 0.15));
      x.lineTo(sx, tip);
      x.stroke();
      if (!c.beam && c.len < 4) put(x, `flag${c.len === 1 ? "16" : "8"}${up ? "" : "d"}` as Sign, sx - 0.5, tip, sp, ink1);
    }
  }
  return Y;
}
/** Clefs and the signs of the key. */
const signsWide = (s: Sheet, sp: number) => sp * (3.9 + Math.abs(s.fifths) * 0.95);
function clefs(x: CanvasRenderingContext2D, s: Sheet, left: number, Y: readonly [number, number], sp: number, color: string) {
  put(x, "g", left + sp * 0.7, Y[0] + sp * 3, sp, color);
  put(x, "f", left + sp * 0.7, Y[1] + sp, sp, color);
  const places = s.fifths > 0 ? SHARPS : FLATS;
  for (let i = 0; i < Math.abs(s.fifths); i++) {
    for (const staff of [0, 1] as const) put(x, s.fifths > 0 ? "sharp" : "flat", left + sp * (3.8 + i * 0.95), yOf(Y, sp, staff, places[i]! - staff * 14), sp, color);
  }
}

export class Book {
  private sheet: Sheet | null = null;
  private lines: musicLyrics.Line[] | null = null;
  private sung: Sung[] = [];
  private leaf = 0;
  private turned = 0;
  private range: [number, number] = [48, 84];

  set(sheet: Sheet | null) {
    if (sheet === this.sheet) return;
    this.sheet = sheet;
    if (sheet) {
      const keys = sheet.notes.filter((n) => n.sure >= SURE).map((n) => n.key).sort((a, b) => a - b);
      // One stray note at either end does not make all keys narrower.
      const at = (p: number) => keys[Math.min(keys.length - 1, Math.floor(keys.length * p))] ?? 60;
      const [lo, hi] = [Math.floor(at(0.004) / 12) * 12, Math.ceil((at(0.996) + 1) / 12) * 12];
      this.range = [lo, Math.max(hi, lo + 24)];
    }
    this.place();
  }
  words(lines: musicLyrics.Line[] | null) {
    this.lines = lines;
    this.place();
  }
  private place() {
    const { sheet, lines } = this;
    this.sung = sheet && lines ? lines.flatMap((l, line) => musicLyrics.wordsOf(l).map((w) => ({ q: musicNotes.quarter(sheet, w.at), to: musicNotes.quarter(sheet, w.to), text: w.text, line }))) : [];
  }

  draw(look: Score, scene: Scene) {
    ground(scene);
    const { sheet } = this;
    if (!sheet || scene.bottom - scene.top < 60) return;
    this[look](sheet, scene, musicNotes.quarter(sheet, scene.t));
  }

  /** Words under the notes, as in a song book. Where they come faster than they have room, they push each other on. */
  private under(o: Pick<Part, "x" | "sp" | "X" | "from" | "to" | "ink" | "hot" | "paper" | "fade" | "right">, Y: readonly [number, number], q: number, back: string) {
    const { x, sp, paper } = o;
    const { sung } = this;
    if (!sung.length) return;
    const f = Math.max(paper ? 11.5 : 15, sp * (paper ? 1.5 : 1.25));
    const y = Y[0] + sp * 4 + (Y[1] - Y[0] - sp * 4) / 2 + f * 0.36;
    x.textAlign = "left";
    x.textBaseline = "alphabetic";
    x.lineJoin = "round";
    x.font = `650 ${f}px ${FONT}`;
    let end = -Infinity;
    let i = firstAt(sung, o.from - (paper ? 0 : 24));
    // From the beginning of its line, so that all of it moves alike.
    if (!paper) while (i > 0 && sung[i - 1]!.line === sung[i]?.line) i--;
    for (; i < sung.length && sung[i]!.q <= o.to; i++) {
      const s = sung[i]!;
      const wide = x.measureText(s.text).width;
      const at = Math.max(o.X(s.q) - Math.min(wide / 2, sp * 1.2), end + f * 0.32);
      end = at + wide;
      if (end < 0) continue;
      if (paper && end > o.right + sp) break;
      const on = q >= s.q && q < s.to;
      const past = q >= s.to;
      x.globalAlpha = o.fade;
      x.strokeStyle = back;
      x.lineWidth = f * 0.42;
      x.strokeText(s.text, at, y);
      x.fillStyle = on ? rgb(paper ? o.hot : blend(o.hot, WHITE, 0.2)) : rgb(o.ink, paper ? 0.95 : past ? 0.5 : 0.95);
      x.fillText(s.text, at, y);
    }
  }

  private run(s: Sheet, scene: Scene, q: number) {
    const { x, w: W, top, bottom, paint, sound, over } = scene;
    const area = bottom - top;
    const some = this.sung.length > 0;
    const sp = clamp(area / (some ? 26.5 : 25), 6, 17);
    const gap = some ? 6.8 : 5.2;
    const y = top + (area - sp * (8 + gap)) / 2;
    const wide = signsWide(s, sp) + sp * 1.7;
    const head = Math.max(W * (W < 600 ? 0.36 : 0.32), wide + sp * 2);
    const px = clamp(sp * 2.55, 20, 40);
    const X = (k: number) => head + (k - q) * px;
    const r = sp * (11 + sound.bass * 9);
    x.globalCompositeOperation = "lighter";
    x.globalAlpha = 0.16 + sound.all * 0.35;
    x.drawImage(glow(paint.b), head - r, y + sp * 6.5 - r * 1.15, r * 2, r * 2.3);
    x.globalAlpha = 1;
    x.globalCompositeOperation = "source-over";
    const o: Part = {
      x, sp, gap, X, from: q - head / px - 3, to: q + (W - head) / px + 3, y, left: 0, right: W, ink: INK, hot: paint.a, line: 0.34, paper: false, fade: 1,
      state: (c) => {
        const l = lit(q, c);
        return { heat: l.heat, ring: l.ring, a: l.past ? clamp(1 - (q - c.q - c.len) / 26, 0.3, 0.75) : 0.96 };
      },
    };
    const Y = staves(s, o);
    this.under(o, Y, q, rgb(paint.g, 0.9));
    x.fillStyle = rgb(paint.a, 0.55);
    x.fillRect(head - 0.75, Y[0] - sp * 2.4, 1.5, sp * (12.8 + gap));
    // What has passed goes away under the clefs.
    const g = x.createLinearGradient(0, 0, wide, 0);
    for (const [p, a] of [[0, 1], [0.72, 0.96], [1, 0]] as const) g.addColorStop(p, rgb(paint.g, a));
    x.fillStyle = g;
    if (over) x.globalCompositeOperation = "destination-out";
    x.fillRect(0, top, wide, area);
    x.globalCompositeOperation = "source-over";
    x.strokeStyle = rgb(INK, 0.34);
    x.lineWidth = Math.max(1, sp * 0.11);
    x.beginPath();
    for (const a of Y) {
      for (let i = 0; i < 5; i++) {
        x.moveTo(0, a + i * sp);
        x.lineTo(wide * 0.76, a + i * sp);
      }
    }
    x.stroke();
    clefs(x, s, sp * 0.2, Y, sp, rgb(INK));
  }

  private paper(s: Sheet, scene: Scene, q: number) {
    const { x, w: W, top, bottom, paint, dt } = scene;
    const area = bottom - top;
    const wide = Math.min(W - 24, 980);
    const per = wide < 520 ? 1 : wide < 800 ? 2 : 3;
    const some = this.sung.length > 0;
    const sp = clamp(Math.min(area / (per === 1 ? 41 : 34), (wide / (per * s.bar * 2.75 + 7)) * 1.02), 4.6, 10);
    const gap = some ? 6.6 : 4.4;
    const high = sp * (8 + gap + 6.4);
    const rows = Math.max(1, Math.floor((area - sp * 1.6) / high));
    const left = (W - wide) / 2;
    const bar = Math.max(0, Math.floor(q / s.bar));
    const leaf = Math.floor(bar / (per * rows));
    if (leaf !== this.leaf) [this.turned, this.leaf] = [dt ? 1 : 0, leaf];
    this.turned = Math.max(0, this.turned - dt * 2.6);
    const e = this.turned ** 3;
    const hot = blend(paint.b, [0, 0, 0], 0.12);
    const page = (color: string, dx: number, dy: number) => {
      x.fillStyle = color;
      x.beginPath();
      x.roundRect(left + dx, top + dy, wide, area, 10);
      x.fill();
    };
    page("rgba(0,0,0,.35)", 5, 8);
    page(LEAF, 0, 0);
    x.save();
    x.beginPath();
    x.roundRect(left, top, wide, area, 10);
    x.clip();
    x.globalAlpha = 1 - e;
    const pad = sp * 1.6;
    const start = signsWide(s, sp) + sp * 1.1;
    const extra = (area - rows * high) / (rows + 1);
    for (let r = 0; r < rows; r++) {
      const b0 = leaf * per * rows + r * per;
      const [from, to] = [b0 * s.bar, (b0 + per) * s.bar - 0.01];
      if (from > s.end) break;
      const y = top + extra * (r + 1) + high * r + sp * 3.2;
      const x0 = left + pad;
      const right = left + wide - pad;
      // The first one says how a bar is counted.
      const count = b0 ? 0 : sp * 2.4;
      const X = (k: number) => x0 + start + count + sp * 1.7 + ((k - from) / (per * s.bar)) * (right - x0 - start - count - sp * 0.6) + e * 30;
      if (bar >= b0 && bar < b0 + per) {
        x.fillStyle = rgb(paint.b, 0.13);
        x.beginPath();
        x.roundRect(X(q) - sp * 1.6, y - sp * 2.4, sp * 3.2, sp * (12.8 + gap), sp);
        x.fill();
      }
      const o: Part = {
        x, sp, gap, X, from, to, y, left: x0, right, ink: BROWN, hot, line: 0.5, paper: true, fade: 1 - e,
        state: (c) => {
          if (c.q < from || c.q > to) return { heat: 0, ring: 0, a: 0 };
          const l = lit(q, c);
          return { heat: l.heat, ring: l.ring * 0.8, a: 0.94 };
        },
      };
      const Y = staves(s, o);
      this.under(o, Y, q, LEAF);
      x.strokeStyle = rgb(BROWN, 0.75);
      x.lineWidth = Math.max(1, sp * 0.16);
      x.beginPath();
      for (const at of [x0, right]) {
        x.moveTo(at, Y[0]);
        x.lineTo(at, Y[1] + 4 * sp);
      }
      x.stroke();
      clefs(x, s, x0, Y, sp, rgb(BROWN));
      if (count) {
        for (const a of Y) {
          put(x, s.per === 3 ? "three" : "four", x0 + start - sp * 0.4, a + sp, sp, rgb(BROWN));
          put(x, "four", x0 + start - sp * 0.4, a + sp * 3, sp, rgb(BROWN));
        }
      }
    }
    x.restore();
    x.globalAlpha = 1;
  }

  private keys(s: Sheet, scene: Scene, q: number) {
    const { x, w: W, top, bottom, paint, over } = scene;
    const [lo, hi] = this.range;
    const white: number[] = [];
    for (let k = lo; k <= hi; k++) if (!isBlack(k)) white.push(k);
    const w = W / white.length;
    const high = clamp(w * 5.4, Math.min(70, (bottom - top) * 0.3), (bottom - top) * 0.3);
    const ky = bottom - high;
    const fall = Math.max(9, (ky - top) / 12);
    const place = (k: number): [number, number] => {
      let i = white.length - 1;
      while (i > 0 && white[i]! > k) i--;
      return isBlack(k) ? [(i + 1) * w - w * 0.31, w * 0.62] : [i * w + w * 0.06, w * 0.88];
    };
    const down = new Map<number, number>();
    // Two lines of the words stand above.
    const from = top + (this.lines?.length ? clamp(Math.min(W * 0.06, (bottom - top) * 0.11), 19, 36) * 3 : 0);
    x.save();
    x.beginPath();
    x.rect(0, from, W, ky - from);
    x.clip();
    const ahead = (ky - from) / fall;
    for (let b = Math.floor(q / 4); b * 4 < q + ahead; b++) {
      x.fillStyle = rgb(INK, b % s.per ? 0.05 : 0.13);
      x.fillRect(0, ky - (b * 4 - q) * fall, W, 1);
    }
    for (let i = firstAt(s.notes, q - 40); i < s.notes.length && s.notes[i]!.q < q + ahead + 1; i++) {
      const n = s.notes[i]!;
      const long = clamp(n.long, 0.6, 32);
      const d = n.q - q;
      if (d + long < -1 || n.key < lo || n.key > hi) continue;
      const [X, wide] = place(n.key);
      const y = ky - d * fall;
      const h = Math.max(8, long * fall - 3);
      const on = d <= 0 && d + long > 0;
      const weak = n.sure < SURE;
      const c = n.key >= 60 ? paint.a : blend(paint.b, paint.c, 0.35);
      if (on && !weak) down.set(n.key, clamp(1 + (d / Math.max(2, long)) * 0.5));
      x.fillStyle = rgb(on ? blend(c, WHITE, 0.35) : isBlack(n.key) ? blend(c, paint.g, 0.22) : c, weak ? 0.24 : 0.94);
      x.beginPath();
      x.roundRect(X, y - h, wide, h, Math.min(wide / 2, 6));
      x.fill();
    }
    if (over) x.globalCompositeOperation = "destination-out";
    const g = x.createLinearGradient(0, from, 0, from + 70);
    g.addColorStop(0, rgb(paint.g));
    g.addColorStop(1, rgb(paint.g, 0));
    x.fillStyle = g;
    x.fillRect(0, from, W, 70);
    x.restore();
    x.globalCompositeOperation = "lighter";
    for (const [k, e] of down) {
      const [X, wide] = place(k);
      const r = w * (2 + e * 2.2);
      x.globalAlpha = 0.75 * e;
      x.drawImage(glow(k >= 60 ? paint.a : paint.b), X + wide / 2 - r, ky - r * 1.15, r * 2, r * 2.1);
    }
    x.globalAlpha = 1;
    x.globalCompositeOperation = "source-over";
    white.forEach((k, i) => {
      const e = down.has(k);
      x.fillStyle = e ? rgb(blend([240, 236, 228], k >= 60 ? paint.a : blend(paint.b, WHITE, 0.2), 0.85)) : "#efebe3";
      x.beginPath();
      x.roundRect(i * w + 0.75, ky, w - 1.5, high, [0, 0, 5, 5]);
      x.fill();
    });
    for (let k = lo; k < hi; k++) {
      if (!isBlack(k)) continue;
      const [X, wide] = place(k);
      x.fillStyle = down.has(k) ? rgb(k >= 60 ? paint.a : paint.b) : rgb(blend(paint.g, [0, 0, 0], 0.35));
      x.beginPath();
      x.roundRect(X, ky, wide, high * 0.62, [0, 0, 4, 4]);
      x.fill();
    }
    x.fillStyle = rgb(paint.a, 0.8);
    x.fillRect(0, ky - 1.5, W, 2);
  }
}
