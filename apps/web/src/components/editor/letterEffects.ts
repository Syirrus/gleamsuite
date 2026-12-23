import { effectWords, type TextEffect } from "@gleamsuite/core";

/*
 * The effects that move single letters. The answer itself is never touched: its newest words are only made
 * see-through for a moment, while copies of their letters play above them. So lines cannot shift, and copying
 * or reading aloud always gets the real words.
 */

type Moving = Exclude<TextEffect, "soft">;

/** How long each letter takes, in milliseconds; some take a little longer, at random. */
const LIFE: Record<Moving, number> = { slot: 760, fire: 900, rain: 420, assemble: 620, ember: 950, ripple: 720, scramble: 460, glitch: 420 };
/** The time between two letters, at the usual reading pace. */
const STEP = 1000 / 90;
/** When the text runs ahead, letters follow each other faster so that they are never further behind than this. */
const LAG = 320;
/** With this many letters on the move, further ones come in softly, so a fast model cannot overload the page. */
const MOST = 320;
/** How long the soft fade takes. Kept in step with `.gs-md-in` in globals.css. */
const FADE = 420;
/** How far the layers reach above the text, for letters that fall in and flames that rise. */
export const LAYER_ABOVE = 70;

interface Letter {
  el: HTMLSpanElement;
  fx: Moving;
  ch: string;
  at: number;
  life: number;
  /** Three numbers from 0 to 1 that make this letter's path its own. */
  r: [number, number, number];
  x: number;
  y: number;
  w: number;
  h: number;
  done: boolean;
  tick: number;
  landed: boolean;
  drum: { glyphs: string[]; faces: HTMLSpanElement[] } | null;
}
interface Word {
  start: number;
  span: HTMLSpanElement;
  letters: Letter[];
  /** Where the word was when its letters were placed. */
  spot: string;
  /** The list item this word opens, whose bullet or number waits for the first letter. */
  item: HTMLElement | null;
}
interface Stretch {
  start: number;
  end: number;
  from: number;
  to: number;
  fx: TextEffect;
}
interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  life: number;
  size: number;
}

const any = (from: string) => from[Math.floor(Math.random() * from.length)]!;
/** Another letter of about the same width and script, for the drum and the scramble. */
function like(ch: string): string {
  if (/[iljtfr.,:;'’!|1]/.test(ch)) return any("ijltfr1");
  if (/[mwMW]/.test(ch)) return any("mwMW");
  if (/\p{Script=Cyrillic}/u.test(ch)) return any("абвгдежзиклмнопрстухчэя");
  if (/\p{Script=Greek}/u.test(ch)) return any("αβγδεζηθκλμνξπρστυφχψω");
  if (/\p{Script=Hebrew}/u.test(ch)) return any("אבגדהחטכלמנסעפצקרשת");
  if (/\p{Script=Hangul}/u.test(ch)) return any("가나다라마바사아자차카타파하");
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) return any("アカサタナハマヤラワイキシチニ");
  return /\p{Lu}/u.test(ch) ? any("ABCDEHKNPRSUXZ") : any("abcdeghknopqsuvxyz023456789");
}

type Draw = (l: Letter, s: CSSStyleDeclaration, t: number, age: number) => void;
const DRAW: Record<Moving, Draw> = {
  /** A drum turns past a few letters and stops at the right one. Its faces fade towards the edges, so no window shows. */
  slot(l, s, t) {
    if (!l.drum) {
      const faces = [0, 1].map(() => {
        const face = document.createElement("span");
        face.style.cssText = "position:absolute;left:50%;top:0";
        return face;
      });
      l.drum = { glyphs: [l.ch, ...Array.from({ length: 6 }, () => like(l.ch))], faces };
      l.el.replaceChildren(...faces);
    }
    const { glyphs, faces } = l.drum;
    const u = t - 1;
    const turned = 6 * (1 - (1 + 1.75 * u * u * u + 0.75 * u * u));
    const first = Math.floor(turned);
    s.opacity = String(Math.min(1, t * 5));
    faces.forEach((face, i) => {
      const n = first + i;
      const off = n - turned;
      const glyph = glyphs[Math.max(0, Math.min(6, n))]!;
      if (face.textContent !== glyph) face.textContent = glyph;
      face.style.opacity = n < 0 ? "0" : Math.pow(Math.max(0, 1 - Math.abs(off)), 1.3).toFixed(3);
      face.style.transform = `translate(-50%, ${(Math.sin((off * Math.PI) / 2) * 0.8).toFixed(3)}em) scaleY(${Math.max(0.05, Math.cos((off * Math.PI) / 2)).toFixed(3)})`;
    });
  },
  fire(l, s, t) {
    s.opacity = String(Math.min(1, t * 5));
    s.textShadow = dark() ? "0 0 3px rgb(20 8 0 / 0.9), 0 0 1px rgb(20 8 0 / 0.9)" : "0 0 3px rgb(255 248 235 / 0.9)";
  },
  rain(l, s, _t, age) {
    const { wait, fall, height } = rainPath(l);
    const t = (age - wait) / fall;
    if (t < 0) s.opacity = "0";
    else if (t < 1) {
      // Faint until nearly down, so the lines it passes stay readable.
      s.opacity = (0.12 + 0.78 * t * t * t).toFixed(2);
      s.transform = `translateY(${(-height * (1 - t * t)).toFixed(1)}px) scale(${(1 - 0.12 * t).toFixed(3)}, ${(1 + 0.3 * t).toFixed(3)})`;
    } else {
      const u = Math.min(1, (age - wait - fall) / SETTLE);
      const give = Math.sin(u * Math.PI) * (1 - u);
      s.opacity = "1";
      s.transform = `scale(${(1 + 0.12 * give).toFixed(3)}, ${(1 - 0.24 * give).toFixed(3)})`;
    }
  },
  assemble(l, s, t) {
    const far = Math.pow(1 - t, 3);
    s.opacity = String(Math.min(1, t * 3));
    s.transform = `translate(${((l.r[0] * 2 - 1) * 34 * far).toFixed(1)}px, ${((l.r[1] * 2 - 1) * 26 * far).toFixed(1)}px) rotate(${((l.r[2] * 2 - 1) * 80 * far).toFixed(1)}deg)`;
  },
  ember(_l, s, t) {
    const heat = Math.pow(1 - t, 1.4);
    s.opacity = String(Math.min(1, t * 8));
    s.color = `color-mix(in srgb, #ef9f27 ${Math.round(100 * heat)}%, var(--gs-letter))`;
    s.textShadow = `0 0 ${(10 * heat).toFixed(1)}px rgb(216 90 48 / ${(0.85 * heat).toFixed(2)})`;
  },
  ripple(_l, s, t) {
    s.opacity = String(Math.min(1, t * 5));
    s.transform = `translateY(${(-11 * Math.sin(t * Math.PI * 1.7) * Math.pow(1 - t, 1.3)).toFixed(2)}px)`;
    s.color = t < 0.45 ? "var(--accent)" : "var(--gs-letter)";
  },
  scramble(l, s, _t, age) {
    s.opacity = "1";
    s.color = "var(--accent)";
    const tick = Math.floor(age / 65);
    if (tick === l.tick) return;
    l.tick = tick;
    l.el.textContent = like(l.ch);
  },
  glitch(l, s, t, age) {
    const tick = Math.floor(age / 60);
    if (tick === l.tick) return;
    l.tick = tick;
    const left = 1 - t;
    const jolt = () => (Math.random() * 2 - 1) * left;
    const split = 2.5 * left + jolt();
    s.opacity = (0.55 + 0.45 * t).toFixed(2);
    s.transform = `translate(${(jolt() * 3).toFixed(1)}px, ${(jolt() * 2).toFixed(1)}px) skewX(${(jolt() * 14).toFixed(1)}deg)`;
    s.textShadow = `${(-split).toFixed(1)}px 0 #e24b4a, ${split.toFixed(1)}px 0 #2bb7c9`;
  },
};

/** How long a fallen letter gives before it stands still. */
const SETTLE = 190;
const rainPath = (l: Letter) => ({ wait: l.r[0] * 520, height: 30 + l.r[1] * 32, fall: 230 + l.r[2] * 110 });
const dark = () => document.documentElement.classList.contains("dark");

/** A soft round spot of one colour, drawn once and stamped many times. */
function puff(rgb: string): HTMLCanvasElement {
  const spot = document.createElement("canvas");
  spot.width = spot.height = 64;
  const g = spot.getContext("2d");
  if (!g) return spot;
  const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  fill.addColorStop(0, `rgba(${rgb}, 1)`);
  fill.addColorStop(0.45, `rgba(${rgb}, 0.55)`);
  fill.addColorStop(1, `rgba(${rgb}, 0)`);
  g.fillStyle = fill;
  g.fillRect(0, 0, 64, 64);
  return spot;
}
let puffs: HTMLCanvasElement[] | null = null;

/** Plays the newest letters of one answer. `back` lies behind the text, for flames and rain; `front` above it, for the letters. */
export class LetterShow {
  private stretches: Stretch[] = [];
  private words: Word[] = [];
  /** Words further on that finished before the ones in front of them. */
  private over = new Set<number>();
  private frame = 0;
  private before = 0;
  private width = 0;
  private bits: Bit[] = [];
  private canvas: HTMLCanvasElement | null = null;
  private resized: ResizeObserver;

  constructor(
    private text: HTMLElement,
    private back: HTMLElement,
    private front: HTMLElement,
    /** How much of the text was there before. */
    private known = 0,
  ) {
    this.resized = new ResizeObserver(() => {
      const width = this.front.clientWidth;
      if (width === this.width) return;
      this.width = width;
      for (const word of this.words) word.spot = "";
      this.place();
    });
    this.resized.observe(this.front);
  }

  /** The text was drawn anew. What lies beyond the letters known so far comes in with `fx`, or at once when it is null. */
  update(fx: TextEffect | null, now = performance.now()) {
    const total = this.text.textContent?.length ?? 0;
    if (total < this.known) {
      // Markup that was still open has closed, and a few characters went with it.
      this.stretches = this.stretches.filter((s) => s.start < total).map((s) => ({ ...s, end: Math.min(s.end, total) }));
    } else if (total > this.known && fx) {
      const moving = this.words.reduce((n, w) => n + w.letters.length, 0);
      const from = Math.min(Math.max(now, this.stretches.at(-1)?.to ?? 0), now + LAG);
      const to = Math.min(from + (total - this.known) * STEP, Math.max(from, now + LAG));
      this.stretches.push({ start: this.known, end: total, from, to, fx: moving > MOST ? "soft" : fx });
    }
    this.known = total;
    this.stretches = this.stretches.filter((s) => now < s.to + 2000);
    this.wrap(now);
    this.place();
    this.draw(now);
  }

  /** Stops at once and leaves the plain text. */
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    for (const word of this.words) this.finish(word);
    this.words = [];
    this.stretches = [];
    this.over.clear();
    this.bits = [];
    this.canvas?.remove();
    this.canvas = null;
  }

  destroy() {
    this.stop();
    this.resized.disconnect();
  }

  private finish(word: Word) {
    word.span.style.opacity = "";
    word.item?.classList.remove("gs-fx-waiting");
    for (const l of word.letters) l.el.remove();
  }

  /** Puts the words that are coming in into spans of their own, and keeps the letters that were already on their way. */
  private wrap(now: number) {
    const earlier = new Map(this.words.map((w) => [w.start, w]));
    this.words = [];
    if (this.stretches.length) {
      const first = this.stretches[0]!.start;
      const walker = document.createTreeWalker(this.text, NodeFilter.SHOW_TEXT);
      const nodes: { node: Text; at: number }[] = [];
      let offset = 0;
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        if (offset + n.data.length > first) nodes.push({ node: n, at: offset });
        offset += n.data.length;
      }
      for (const { node, at } of nodes) this.wrapNode(node, at, now, earlier);
      this.items(now);
    }
    for (const word of earlier.values()) this.finish(word);
  }

  private wrapNode(node: Text, at: number, now: number, earlier: Map<number, Word>) {
    const code = Boolean(node.parentElement?.closest("pre, code"));
    const pieces = document.createDocumentFragment();
    let cursor = 0;
    for (const word of effectWords(node.data)) {
      const start = at + word.start;
      const stretch = this.stretches.find((s) => start >= s.start && start < s.end);
      if (!stretch || this.over.has(start)) continue;
      const due = (offset: number) => stretch.from + ((offset - stretch.start) / (stretch.end - stretch.start)) * (stretch.to - stretch.from);
      const moving = !code && word.letters && stretch.fx !== "soft" ? stretch.fx : null;
      const begun = now - due(start);
      if (!moving && begun >= FADE) continue;
      const span = document.createElement("span");
      span.textContent = node.data.slice(word.start, word.end);
      if (word.start > cursor) pieces.append(node.data.slice(cursor, word.start));
      pieces.append(span);
      cursor = word.end;
      if (!moving) {
        span.className = "gs-md-in";
        span.style.animationDelay = `${-begun}ms`;
        continue;
      }
      span.style.opacity = "0";
      const known = earlier.get(start);
      earlier.delete(start);
      const letters = word.letters!.map((l, i) => {
        const ch = node.data.slice(l.start, l.end);
        const same = known?.letters[i];
        if (same?.ch === ch) return same;
        same?.el.remove();
        return this.letter(ch, moving, same?.at ?? due(at + l.start));
      });
      for (const l of known?.letters.slice(letters.length) ?? []) l.el.remove();
      const unchanged = known?.letters.length === letters.length && letters.every((l, i) => l === known.letters[i]);
      this.words.push({ start, span, letters, spot: unchanged ? known.spot : "", item: null });
    }
    if (!cursor) return;
    if (cursor < node.data.length) pieces.append(node.data.slice(cursor));
    node.replaceWith(pieces);
  }

  /** Finds the words that open a list item. Runs once the words are in place. */
  private items(now: number) {
    const seen = new Set<HTMLElement>();
    for (const word of this.words) {
      const item = word.span.closest("li");
      if (!item || seen.has(item)) continue;
      seen.add(item);
      const before = document.createRange();
      before.setStart(item, 0);
      before.setEndBefore(word.span);
      if (word.letters[0]!.at <= now || before.toString().trim()) continue;
      word.item = item;
      item.classList.add("gs-fx-waiting");
    }
  }

  private letter(ch: string, fx: Moving, at: number): Letter {
    const el = document.createElement("span");
    el.className = "gs-fx-letter";
    el.textContent = ch;
    el.style.opacity = "0";
    const r: Letter["r"] = [Math.random(), Math.random(), Math.random()];
    const l: Letter = { el, fx, ch, at, life: LIFE[fx], r, x: 0, y: 0, w: 0, h: 0, done: false, tick: -1, landed: false, drum: null };
    if (fx === "slot") l.life += r[0] * 300;
    if (fx === "rain") {
      const { wait, fall } = rainPath(l);
      l.life = wait + fall + SETTLE;
    }
    return l;
  }

  /** Lays every copy exactly over its letter. Measures first and moves afterwards, so the page is laid out once. */
  private place() {
    if (!this.words.length) return;
    const origin = this.front.getBoundingClientRect();
    const range = document.createRange();
    const looks = new Map<Element, string>();
    const moves: (() => void)[] = [];
    for (const word of this.words) {
      const box = word.span.getBoundingClientRect();
      const spot = [box.left - origin.left, box.top - origin.top, box.width, box.height].map((n) => n.toFixed(1)).join();
      if (spot === word.spot) continue;
      word.spot = spot;
      const parent = word.span.parentElement ?? this.text;
      let look = looks.get(parent);
      if (look === undefined) {
        const cs = getComputedStyle(parent);
        look = `font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};letter-spacing:${cs.letterSpacing};--gs-letter:${cs.color}`;
        looks.set(parent, look);
      }
      const node = word.span.firstChild!;
      let from = 0;
      for (const l of word.letters) {
        range.setStart(node, from);
        range.setEnd(node, (from += l.ch.length));
        const q = range.getBoundingClientRect();
        [l.x, l.y, l.w, l.h] = [q.left - origin.left, q.top - origin.top, q.width, q.height];
        const kept = l.el.style;
        const now = { opacity: kept.opacity, transform: kept.transform, color: kept.color, textShadow: kept.textShadow };
        moves.push(() => {
          kept.cssText = `${look};left:${l.x.toFixed(2)}px;top:${l.y.toFixed(2)}px;width:${l.w.toFixed(2)}px;height:${l.h.toFixed(2)}px;line-height:${l.h.toFixed(2)}px`;
          Object.assign(kept, now);
          if (!l.el.isConnected) this.front.append(l.el);
        });
      }
    }
    for (const move of moves) move();
  }

  private draw = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, (now - this.before) / 1000));
    this.before = now;
    const left: Word[] = [];
    for (const word of this.words) {
      let busy = false;
      if (word.item && now >= word.letters[0]!.at) {
        word.item.classList.remove("gs-fx-waiting");
        word.item = null;
      }
      for (const l of word.letters) {
        if (l.done) continue;
        const age = now - l.at;
        if (age >= l.life) {
          l.done = true;
          l.drum = null;
          l.el.textContent = l.ch;
          Object.assign(l.el.style, { opacity: "1", transform: "", color: "", textShadow: "" });
          continue;
        }
        busy = true;
        if (age >= 0) DRAW[l.fx](l, l.el.style, age / l.life, age);
      }
      if (busy) left.push(word);
      else {
        this.over.add(word.start);
        this.finish(word);
      }
    }
    this.scenery(now, dt);
    this.words = left;
    cancelAnimationFrame(this.frame);
    this.frame = left.length || this.bits.length ? requestAnimationFrame(this.draw) : 0;
    if (!this.frame) {
      this.over.clear();
      this.stretches = this.stretches.filter((s) => s.fx === "soft" || now < s.from);
    }
  };

  /** What plays behind the letters: flames, or the streaks and splashes of rain. The canvas only covers the lines in use. */
  private scenery(now: number, dt: number) {
    const letters = this.words.flatMap((w) => w.letters.filter((l) => (l.fx === "fire" || l.fx === "rain") && now >= l.at));
    if (!letters.length && !this.bits.length) {
      this.canvas?.remove();
      this.canvas = null;
      return;
    }
    const fire = letters.some((l) => l.fx === "fire") || (!letters.length && this.canvas?.dataset.fx === "fire");
    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.canvas.style.cssText = "position:absolute;left:0";
      this.back.append(this.canvas);
    }
    const canvas = this.canvas;
    canvas.dataset.fx = fire ? "fire" : "rain";
    const rows = [...letters.map((l) => l.y), ...this.bits.map((b) => b.y)];
    const top = Math.max(0, Math.floor(rows.reduce((a, b) => Math.min(a, b), Infinity) - LAYER_ABOVE));
    const high = Math.ceil((rows.reduce((a, b) => Math.max(a, b), 0) + 48 - top) / 64) * 64;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const wide = this.front.clientWidth;
    if (canvas.width !== Math.round(wide * scale) || canvas.height !== Math.round(high * scale)) {
      canvas.width = Math.round(wide * scale);
      canvas.height = Math.round(high * scale);
      canvas.style.width = `${wide}px`;
      canvas.style.height = `${high}px`;
    }
    canvas.style.top = `${top}px`;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, wide, high);
    g.translate(0, -top);
    if (fire) this.flames(g, letters, now, dt);
    else this.rain(g, letters, now, dt);
  }

  private flames(g: CanvasRenderingContext2D, letters: Letter[], now: number, dt: number) {
    puffs ??= [puff("255, 214, 92"), puff("246, 134, 38"), puff("205, 58, 24")];
    for (const l of letters) {
      const age = now - l.at;
      if (age > 520 || this.bits.length > 600 || Math.random() > dt * 30 * (1 - age / 620)) continue;
      this.bits.push({ x: l.x + Math.random() * l.w, y: l.y + l.h * 0.9 + Math.random() * 3, vx: (Math.random() - 0.5) * 12, vy: -30 - Math.random() * 46, born: now, life: 320 + Math.random() * 380, size: 4 + Math.random() * 4.5 });
    }
    this.bits = this.bits.filter((b) => now - b.born < b.life);
    const night = dark();
    g.globalCompositeOperation = night ? "lighter" : "source-over";
    for (const b of this.bits) {
      const t = (now - b.born) / b.life;
      b.x += (b.vx + Math.sin(now / 90 + b.size * 9) * 10) * dt;
      b.y += b.vy * dt;
      const r = b.size * (1.05 - 0.75 * t);
      g.globalAlpha = Math.min(1, t * 8) * (1 - t) * (night ? 0.34 : 0.42);
      g.drawImage(puffs[t < 0.12 ? 0 : t < 0.5 ? 1 : 2]!, b.x - r, b.y - r * 2, r * 2, r * 4);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
  }

  private rain(g: CanvasRenderingContext2D, letters: Letter[], now: number, dt: number) {
    const water = dark() ? "133, 183, 235" : "55, 138, 221";
    for (const l of letters) {
      const { wait, fall, height } = rainPath(l);
      const t = (now - l.at - wait) / fall;
      if (t < 0) continue;
      const x = l.x + l.w / 2;
      const ground = l.y + l.h * 0.82;
      if (t < 1) {
        const end = ground - height * (1 - t * t) - 13;
        const start = end - 8 - 20 * t;
        const streak = g.createLinearGradient(0, start, 0, end);
        streak.addColorStop(0, `rgba(${water}, 0)`);
        streak.addColorStop(1, `rgba(${water}, ${(0.5 * Math.min(1, t * 2)).toFixed(2)})`);
        g.strokeStyle = streak;
        g.lineWidth = 1.2;
        g.beginPath();
        g.moveTo(x, start);
        g.lineTo(x, end);
        g.stroke();
      } else if (!l.landed) {
        l.landed = true;
        for (let i = 0; i < 3; i++) this.bits.push({ x: x + Math.random() * 4 - 2, y: ground, vx: Math.random() * 68 - 34, vy: -26 - Math.random() * 36, born: now, life: 180 + Math.random() * 140, size: 1 });
      }
    }
    this.bits = this.bits.filter((b) => now - b.born < b.life);
    for (const b of this.bits) {
      b.vy += 260 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      g.fillStyle = `rgba(${water}, ${(0.75 * (1 - (now - b.born) / b.life)).toFixed(2)})`;
      g.beginPath();
      g.arc(b.x, b.y, b.size, 0, 7);
      g.fill();
    }
  }
}
