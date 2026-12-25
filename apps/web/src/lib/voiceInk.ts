"use client";
import { effectWords, type VoiceShape } from "@gleamsuite/core";
import type { Meter } from "./dictation";

/*
 * A voice, written into the line where its words will stand. While someone speaks, the microphone writes a wave behind
 * the text; when the words are known, their letters rise out of the stretch of wave they were heard in. All of it is one
 * drawing that lies over the text, made anew for every picture. The text itself is written as always. It only keeps
 * room for the voice, and its newest letters are see-through until the drawn ones stand in their place.
 */

/** What a voice is written on: a text field, or the text of an editor. */
export interface Paper {
  /** Lies over the text and scrolls, zooms and turns with it. The drawing and the microphone go in here. */
  layer: HTMLElement;
  /** Stands in the text behind the last word, and holds the room for what is no text yet. */
  tail: HTMLElement;
  /** The box that takes speech, for the light around it. */
  box: HTMLElement;
  /** The text's top left corner in the window's pixels, and how large one of its own pixels is there. */
  origin(): { x: number; y: number; scale: number };
  /** Runs this while the text stands upright: turned text cannot be measured. */
  upright<T>(run: () => T): T;
  /** The letters from..to of what was said, where they stand. */
  range(from: number, to: number): Range | null;
  /** What was said is see-through from this letter on; null shows all of it. */
  veil(from: number | null): void;
  /** The room for the voice has changed. */
  measured?(): void;
  /** A field shows its text through a window, and moves it behind that. An editor's text fills an element of the page. */
  shows: FieldWindow | { page: HTMLElement; scroller: HTMLElement | null };
}
export interface FieldWindow {
  /** Its size, and the edges of the part that text may stand in. */
  window(): { w: number; h: number; left: number; right: number; top: number; bottom: number };
  oneLine: boolean;
  move(x: number, y: number): void;
}

/** One letter takes this long to rise, and starts so long after the one before. */
const [RISE, AFTER] = [380, 15];
/** All of a text falls back into a wave within this time, before its letters turn. */
const [MELT, TURN] = [240, 60];
/** More letters than this move as whole words. */
const MANY = 240;
/** Lengths in heights of a letter: between two samples of the voice, the longest stretch that is not broken into lines, and how fast a voice is written at first. */
const [SAMPLE, LONGEST, PACE] = [0.18, 5.6, 7.6];
/** Room is made for so many samples at a time, because each time the text is laid out anew. */
const ROOM = 8;
/** A voice nobody finds words for does not fill the page: this many samples are kept. */
const MOST = 320;
/** From this level on it is a voice; it goes on through the softer sounds between. */
const [VOICE, SOFT, BREATH_MS] = [0.2, 0.08, 160];
/** Around the page's edges, for strokes that stand out. */
const EDGE = 8;
/** The microphone in the line, with a little air. */
const SEAT = 32;
/** Someone who waits longer sees it all at once: a page out of sight draws nothing. */
const LATEST_MS = 1500;

/** Moves towards a value, by the same amount whatever the screen's speed. */
export const ease = (now: number, to: number, ms: number, over: number) => to + (now - to) * Math.exp(-ms / over);
const share = (v: number) => Math.min(1, Math.max(0, v));
const make = (tag: string, name: string) => Object.assign(document.createElement(tag), { className: name });
const calmly = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------------- the wave ---------------- */

interface Look {
  shape: VoiceShape;
  /** Ramble: a second strand twists through the first. */
  twist: boolean;
  /** The time that moves it, null for a still one. */
  at: number | null;
}

/** Collects strokes of about the same strength, so that they are drawn in one go: many small strokes are what costs. */
export class Pens {
  private paths: (Path2D | undefined)[] = [];

  /** A stretch of voice, from x on: a pen line whose swing is how loud it was. `y` is the line that letters stand on. */
  write(look: Look, x: number, wide: number, loud: (u: number) => number, y: number, em: number, alpha: number): void {
    const step = Math.ceil(alpha * 6);
    if (step < 1) return;
    const path = (strand: number) => (this.paths[step * 2 + strand] ??= new Path2D());
    const [mid, time] = [y - em * 0.27, look.at === null ? 0 : look.at / 170];
    if (look.shape === "bars") {
      const apart = em * 0.235;
      for (let u = apart / 4; u < wide; u += apart) {
        const high = Math.max(em * 0.12, loud(u) * em * 0.95 * (0.72 + 0.28 * Math.sin((x + u) * 0.9 + time)));
        const p = path(look.twist && Math.round(u / apart) % 2 ? 1 : 0);
        p.moveTo(x + u, mid - high / 2 + 1);
        p.lineTo(x + u, mid + high / 2 - 1);
      }
      return;
    }
    const [k, swing, stride] = [(2 * Math.PI) / (em * 0.7), em * 0.6, em * 0.147];
    for (let strand = look.twist ? 1 : 0; strand >= 0; strand--) {
      // Every letter has its own height, so the line reads as handwriting rather than as a saw.
      const at = (u: number) => {
        const w = x + u;
        const height = 0.62 + 0.38 * Math.sin(w * k * 0.31 + (strand ? 2 : 0));
        return mid - Math.max(0.05, loud(u)) * swing * height * (strand ? Math.sin(w * k * 0.85 + time + 2) : Math.sin(w * k - time));
      };
      const p = path(strand);
      let last = at(0);
      p.moveTo(x, last);
      for (let u = stride; u < wide; u += stride) {
        const next = at(u);
        p.quadraticCurveTo(x + u - stride, last, x + u - stride / 2, (last + next) / 2);
        last = next;
      }
      p.lineTo(x + wide, at(wide));
    }
  }

  draw(g: CanvasRenderingContext2D, shape: VoiceShape, em: number, colours: [string, string]): void {
    g.lineWidth = shape === "bars" ? em * 0.13 : Math.max(1.6, em * 0.1);
    g.lineCap = g.lineJoin = "round";
    // The second strand lies under the first.
    for (const strand of [1, 0]) {
      for (let step = 1; step <= 6; step++) {
        const path = this.paths[step * 2 + strand];
        if (!path) continue;
        g.globalAlpha = step / 6;
        g.strokeStyle = colours[strand]!;
        g.stroke(path);
      }
    }
    g.globalAlpha = 1;
  }
}

/** The two colours of a voice, as they are inside this element. */
export function voiceColours(inside: HTMLElement): [string, string] {
  const probe = make("i", "gs-voice-colour");
  inside.append(probe);
  const { color, backgroundColor } = getComputedStyle(probe);
  const both: [string, string] = [color, backgroundColor];
  probe.remove();
  return both;
}

/* ---------------- letters ---------------- */

interface Letter {
  ch: string;
  /** Where it stands: its left edge, the line under it, and how wide it is. */
  x: number;
  y: number;
  wide: number;
  em: number;
  font: string;
  colour: string;
  /** Where in what was said it stands; -1 when that does not matter. */
  i: number;
  /** Where its sound was drawn, how loud that was, and when it leaves there. */
  from: number;
  loud: number;
  at: number;
  /** The whole word stands by then. */
  done: number;
  /** It falls back into the wave, which is gone by the second time. */
  back?: number;
  /** It came with a whole text, at this moment. The letters of those only come and go: a stretched letter costs far more than a plain one. */
  come?: number;
}

let ruler: CanvasRenderingContext2D | null = null;
const measuring = () => (ruler ??= document.createElement("canvas").getContext("2d")!);
const rises = new Map<string, number>();
/** Which share of a line's height lies above the line that letters stand on. */
function above(font: string): number {
  let part = rises.get(font);
  if (part === undefined) {
    const g = measuring();
    g.font = font;
    const m = g.measureText("x");
    rises.set(font, (part = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) || 0.8));
  }
  return part;
}
const fontOf = (s: CSSStyleDeclaration) => `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;

type Place = Pick<Letter, "ch" | "x" | "y" | "wide" | "em" | "font" | "colour" | "i">;
/** Reads where every letter in a stretch of the page stands. */
function lettersIn(range: Range, o: { x: number; y: number; scale: number }, first: number): Place[] {
  const root = range.commonAncestorContainer;
  const nodes: Text[] = [];
  if (root instanceof Text) nodes.push(root);
  else {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    // The names at other people's cursors are not part of the text.
    while (walk.nextNode()) if (range.intersectsNode(walk.currentNode) && !walk.currentNode.parentElement?.closest("[contenteditable=false]")) nodes.push(walk.currentNode as Text);
  }
  const pieces = nodes.map((node) => {
    const [a, b] = [node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length];
    return { node, a, words: effectWords(node.data.slice(a, b)), long: Math.max(0, b - a) };
  });
  const many = pieces.reduce((sum, p) => sum + p.long, 0) > MANY;
  const spot = document.createRange();
  const found: Place[] = [];
  let before = first;
  for (const { node, a, words, long } of pieces) {
    const style = getComputedStyle(node.parentElement!);
    const font = fontOf(style);
    const [em, up, colour] = [parseFloat(style.fontSize), above(font), style.color];
    for (const word of words) {
      for (const { start, end } of many || !word.letters ? [word] : word.letters) {
        spot.setStart(node, a + start);
        spot.setEnd(node, a + end);
        const r = spot.getClientRects()[0];
        if (r?.width) found.push({ ch: node.data.slice(a + start, a + end), x: (r.left - o.x) / o.scale, y: (r.top + r.height * up - o.y) / o.scale, wide: r.width / o.scale, em, font, colour, i: first < 0 ? -1 : before + start });
      }
    }
    before += long;
  }
  return found;
}

/* ---------------- the drawing ---------------- */

/** A stretch of voice that has no words yet. They break into lines as words do. */
interface Stretch {
  loud: number[];
  when: number[];
  /** Where it is drawn, and where it belongs by now. */
  x: number;
  to: number;
  y: number;
}
const fresh = (): Stretch => ({ loud: [], when: [], x: 0, to: 0, y: NaN });

/** The microphone's parts that move with the voice. */
export interface Beat {
  mark: HTMLElement;
  near: HTMLElement;
  far: HTMLElement;
}

export interface InkOptions {
  meter: Meter;
  shape: VoiceShape;
  twist: () => boolean;
  /** The microphone stands in the line. Otherwise it is somewhere else, and the voice alone is written. */
  seat: boolean;
}

let count = 0;

export class VoiceInk {
  /** Tells one recording from the next. */
  readonly id = ++count;
  /** How loud it is, following closely and slowly. */
  quick = 0;
  slow = 0;
  /** Nothing was heard since the start, though the microphone is on. */
  silent = false;
  beat: Beat | null = null;
  private watchers = new Set<(now: number, ms: number) => void>();

  private g: CanvasRenderingContext2D;
  private canvas = make("canvas", "gs-voice-drawing") as HTMLCanvasElement;
  /** What keeps the room: one for each stretch that is written to its end, and how wide each was made. */
  private rooms: HTMLElement[] = [];
  private roomWide: number[] = [];
  private end = make("span", "gs-voice-end");
  private last = make("i", "gs-voice-room");
  private seat = make("i", "gs-voice-room");
  private colours: [string, string];
  private calm = calmly();
  private em = 16;
  private font = "";
  /** Text that starts at the left makes room for the voice. In a centred line it is drawn past the end instead, or every sound would push the words. */
  private roomy = true;
  private wide = 0;
  private base = { x: 0, y: 0, scale: 1 };
  private size = { w: 0, h: 0, d: 0, x: 0, y: 0 };
  private stretches: Stretch[] = [fresh()];
  private letters: Letter[] = [];
  private run = 0;
  private pen = 0;
  private pace = PACE;
  private learned = 0;
  private lastVoice = -Infinity;
  private listening = true;
  private left = false;
  /** Nothing is drawn, so there is nothing to wipe away. */
  private blank = true;
  private block: Element | null = null;
  private stale = false;
  private frame = 0;
  private time = performance.now();
  /** Where the line ends, and where the microphone is on its way there. */
  private tip = { x: 0, y: 0 };
  private mark = { x: 0, y: NaN };
  /** How far a field's text is moved, or how far the page still has to go. */
  private view = { x: 0, y: 0, toX: 0, toY: 0 };
  private follows = true;
  private waiting: (() => void)[] = [];
  private stop: (() => void)[] = [];

  constructor(readonly paper: Paper, private how: InkOptions) {
    const { layer, tail, shows } = paper;
    this.end.append(this.last, this.seat);
    tail.append(this.end);
    this.g = this.canvas.getContext("2d")!;
    ("window" in shows ? layer.querySelector(".gs-voice-window")! : layer).prepend(this.canvas);
    this.colours = voiceColours(layer);
    const watch = new ResizeObserver(() => (this.stale = true));
    watch.observe("page" in shows ? shows.page : layer);
    this.stop.push(() => watch.disconnect());
    if ("page" in shows) {
      // Whoever scrolls away wants to see something else.
      const away = () => (this.follows = false);
      for (const type of ["wheel", "touchmove"]) {
        shows.scroller?.addEventListener(type, away, { passive: true });
        this.stop.push(() => shows.scroller?.removeEventListener(type, away));
      }
    }
    this.lay();
    this.measure();
    this.frame = requestAnimationFrame(this.step);
  }

  /** The look of the text at the place, read once for a stretch. */
  private learnLook(): void {
    const { tail } = this.paper;
    const style = getComputedStyle(tail);
    this.em = parseFloat(style.fontSize) || 16;
    this.font = fontOf(style);
    const start = style.textAlign === "start" || style.textAlign === "justify" || style.textAlign === (style.direction === "rtl" ? "right" : "left");
    this.roomy = (start || tail.hasAttribute("data-before")) && style.direction !== "rtl";
  }

  private get gap() {
    return this.em * SAMPLE;
  }

  /* ---------------- the room in the line ---------------- */

  private lay(): void {
    const set = (el: HTMLElement, wide: number, i: number) => {
      if (this.roomWide[i] !== wide) el.style.width = `${(this.roomWide[i] = wide)}px`;
    };
    const { stretches: all, gap } = this;
    set(this.seat, this.roomy ? this.air() : 0, 0);
    set(this.last, this.roomy ? Math.ceil(all.at(-1)!.loud.length / ROOM) * ROOM * gap : 0, 1);
    if (!this.roomy) return;
    while (this.rooms.length < all.length - 1) {
      const el = make("i", "gs-voice-room");
      this.end.before(el);
      this.rooms.push(el);
    }
    this.rooms.forEach((el, i) => {
      const long = i < all.length - 1 ? all[i]!.loud.length * gap : 0;
      set(el, long, i + 2);
      el.hidden = !long;
    });
  }

  /** Reads where everything stands. Only after the line has changed, never for a picture alone. */
  private measure(): void {
    const { paper, stretches: all, gap } = this;
    if (!paper.tail.isConnected) return;
    // The cursor was put into another paragraph, which may look different.
    if (paper.tail.parentElement !== this.block) {
      this.block = paper.tail.parentElement;
      this.learnLook();
      this.lay();
    }
    paper.measured?.();
    paper.upright(() => {
      const o = (this.base = paper.origin());
      const at = (el: Element) => {
        const r = el.getBoundingClientRect();
        return { x: (r.left - o.x) / o.scale, y: (r.bottom - o.y) / o.scale };
      };
      const seat = at(this.seat);
      let past = seat.x + this.em * 0.28;
      all.forEach((s, i) => {
        const place = this.roomy ? at(i < all.length - 1 ? this.rooms[i]! : this.last) : { x: past, y: seat.y };
        if (!this.roomy) past += s.loud.length * gap;
        // In another line it starts there, and does not fly over.
        if (!(Math.abs(s.y - place.y) < 2)) s.x = place.x;
        s.to = place.x;
        s.y = place.y;
      });
      this.tip = { x: all.at(-1)!.to, y: seat.y };
      // In a centred line every word moves the ones before it.
      if (!this.roomy) this.stand();
      this.cover(seat.y);
    });
  }

  /** Letters on their way go to where they belong by now. */
  private stand(): void {
    const live = this.letters.filter((l) => l.i >= 0 && !l.back);
    if (!live.length) return;
    const first = Math.min(...live.map((l) => l.i));
    const range = this.paper.range(first, Math.max(...live.map((l) => l.i + l.ch.length)));
    const now = new Map(range && lettersIn(range, this.base, first).map((p) => [p.i, p]));
    for (const l of live) {
      const p = now.get(l.i);
      if (p) Object.assign(l, { from: l.from + p.x - l.x, x: p.x, y: p.y });
    }
  }

  /** Puts the drawing over the lines it is needed at, and says how far to scroll. */
  private cover(line: number): void {
    const { shows } = this.paper;
    const { base: o, em, size } = this;
    let box: { x: number; y: number; w: number; h: number };
    if ("window" in shows) {
      const { w, h, left, right, top, bottom } = shows.window();
      box = { x: 0, y: 0, w, h };
      this.wide = right - left;
      this.view.toX = shows.oneLine ? Math.max(0, this.tip.x + this.voiceLength() + this.air() - right) : 0;
      this.view.toY = shows.oneLine ? 0 : Math.max(0, Math.min(Math.max(this.view.toY, line + em * 0.45 - bottom), line - em * 1.2 - top));
    } else {
      const page = shows.page.getBoundingClientRect();
      const room = (shows.scroller ?? document.documentElement).getBoundingClientRect();
      const roof = Math.max(shows.scroller ? room.top : 0, 0);
      const floor = Math.min(shows.scroller ? room.bottom : window.innerHeight, window.innerHeight);
      this.wide = page.width / o.scale;
      const lines = [line, ...this.stretches.map((s) => s.y), ...this.letters.map((l) => l.y)].filter((y) => y === y);
      const [top, bottom] = [Math.max(Math.min(...lines) - em * 1.6, (roof - o.y) / o.scale), Math.min(Math.max(...lines) + em, (floor - o.y) / o.scale)];
      const x = (page.left - o.x) / o.scale - EDGE;
      const w = this.wide + 2 * EDGE;
      const keeps = size.w === w && size.x === x && top >= size.y - 1 && bottom <= size.y + size.h + 1;
      box = keeps ? size : { x, y: top, w, h: Math.max(bottom - top + em * 2, em * 7, size.w === w ? size.h : 0) };
      const at = o.y + line * o.scale;
      // The page goes along when the line comes near its end.
      if (at < floor && at > roof) this.follows = true;
      this.view.toY = this.follows && shows.scroller ? Math.max(0, at + em * 2.4 * o.scale - floor) : 0;
    }
    const d = Math.min(3, (window.devicePixelRatio || 1) * o.scale);
    if (box.w !== size.w || box.h !== size.h || d !== size.d) {
      this.canvas.width = Math.ceil(box.w * d);
      this.canvas.height = Math.ceil(box.h * d);
      this.canvas.style.width = `${this.canvas.width / d}px`;
      this.canvas.style.height = `${this.canvas.height / d}px`;
    }
    if (box.x !== size.x || box.y !== size.y) this.canvas.style.transform = `translate(${box.x}px, ${box.y}px)`;
    this.size = { ...box, d };
  }

  private voiceLength = () => this.stretches.at(-1)!.loud.length * this.gap;
  /** What the line needs behind the voice. */
  private air = () => (this.left ? 0 : this.how.seat ? SEAT / this.base.scale : 4);

  /* ---------------- words ---------------- */

  /** What the next words do to those still on their way; returns from which letter on the text stays see-through. */
  veil = (at: number, plain: boolean): number | null => {
    const now = performance.now();
    this.letters = this.letters.filter((l) => l.back || (l.i < at && now < l.done));
    const rising = this.letters.filter((l) => !l.back && l.i >= 0).map((l) => l.i);
    if (!plain && !this.calm) rising.push(at);
    return rising.length ? Math.min(...rising) : null;
  };

  /**
   * A word stands in the text. It takes its share of the voice that was heard up to `until`, as `rest` is still to
   * come, and rises out of that. A `plain` one only puts right what stood there already.
   */
  wrote(at: number, word: string, rest: string, until: number, plain: boolean): void {
    const now = performance.now();
    const from: { x: number; y: number; loud: number }[] = [];
    if (!plain) {
      const g = measuring();
      g.font = this.font;
      const [long, more] = [g.measureText(word).width, g.measureText(rest).width];
      const heard = this.stretches.reduce((n, s) => n + s.when.filter((t) => t <= until).length, 0);
      // How fast this person fills a line, so that the wave is about as long as its words.
      if (until !== this.learned && heard > 8) this.pace = Math.min(PACE * 2, Math.max(PACE * 0.55, this.pace * Math.sqrt((long + more) / (heard * this.gap))));
      this.learned = until;
      this.take(rest.trim() ? Math.round((heard * long) / (long + more)) : heard, (x, y, loud) => from.push({ x, y, loud }));
    }
    this.lay();
    this.measure();
    if (plain || this.calm) return;
    const range = this.paper.range(at, at + word.length);
    if (range) this.rise(this.paper.upright(() => lettersIn(range, this.base, at)), now, from, AFTER);
  }

  /** Takes the first samples of the voice away. */
  private take(count: number, each: (x: number, y: number, loud: number) => void): void {
    const { stretches: all, gap } = this;
    for (let i = 0; count > 0 && i < all.length; ) {
      const s = all[i]!;
      const n = Math.min(count, s.loud.length);
      for (let k = 0; k < n; k++) each(s.x + k * gap, s.y, s.loud[k]!);
      s.loud.splice(0, n);
      s.when.splice(0, n);
      s.x += n * gap;
      count -= n;
      if (!s.loud.length && i < all.length - 1) all.splice(i, 1);
      else i++;
    }
  }

  private rise(places: Place[], now: number, from: { x: number; y: number; loud: number }[], each: number, come?: number): void {
    const all = places.reduce((sum, l) => sum + l.wide, 0);
    let past = 0;
    const done = now + places.length * each + RISE;
    places.forEach((l, i) => {
      const f = from[Math.floor(((past + l.wide / 2) / all) * from.length)];
      past += l.wide;
      // From where its sound was drawn, unless that was in another line.
      this.letters.push({ ...l, from: f && Math.abs(f.y - l.y) < l.em * 0.5 ? f.x : l.x, loud: f ? Math.max(0.2, f.loud) : 0.35, at: now + i * each, done, come });
    });
  }

  /** The voice up to this moment has all the words it gets: what is left of it fades. */
  drop(until: number): void {
    const now = performance.now();
    const n = this.stretches.reduce((sum, s) => sum + s.when.filter((t) => t <= until).length, 0);
    if (!n) return;
    const gone: Letter[] = [];
    this.take(n, (x, y, loud) => gone.push({ ch: "", x, from: x, y, wide: this.gap, em: this.em, font: this.font, colour: "", i: -1, loud, at: now, done: now + RISE / 2 }));
    this.letters.push(...gone);
    this.lay();
    this.measure();
  }

  /** Nobody speaks any more. */
  hush(): void {
    this.listening = false;
  }

  /** Resolves once every word stands. */
  async settled(): Promise<void> {
    const late = setTimeout(() => this.waiting.splice(0).forEach((done) => done()), LATEST_MS);
    await new Promise<void>((done) => {
      this.waiting.push(done);
      if (!this.letters.length) this.waiting.splice(0).forEach((d) => d());
    });
    clearTimeout(late);
    if (this.letters.some((l) => !l.back)) this.show();
  }

  /** The text itself, at once. */
  show(): void {
    this.letters = [];
    this.paper.veil(null);
  }

  /** The words fall back into one wave. Resolves at the moment to put another text there, with whether that one is to rise too. */
  async melt(): Promise<boolean> {
    const range = !this.calm && this.paper.range(0, Infinity);
    if (!range) return false;
    this.stale = true;
    const now = performance.now();
    const old = this.paper.upright(() => lettersIn(range, (this.base = this.paper.origin()), -1));
    const [each, turn] = [MELT / Math.max(1, old.length), now + MELT + RISE + TURN];
    this.paper.veil(0);
    this.letters = old.map((l, i) => ({ ...l, from: l.x, loud: 0.45 + 0.3 * Math.sin(i * 0.5), at: now + i * each, done: turn + 180, back: turn + 180 }));
    this.measure();
    await new Promise((done) => setTimeout(done, turn - now));
    return true;
  }

  /** The other text stands there, still see-through, and rises. */
  raise(): void {
    this.lay();
    this.measure();
    const range = this.paper.range(0, Infinity);
    if (!range) return;
    const places = this.paper.upright(() => lettersIn(range, this.base, -1));
    const now = performance.now();
    const end = places.at(-1);
    // Behind a shorter text stands what came after it, and the old wave does not lie over that.
    for (const l of this.letters) if (l.back && end && (l.y > end.y + 1 || (l.y > end.y - 1 && l.x > end.x))) l.back = Math.min(l.back, now + 60);
    this.rise(places, now + 90, [], Math.min(9, 420 / Math.max(1, places.length)), now);
    this.measure();
  }

  /* ---------------- every picture ---------------- */

  private step = (now: number): void => {
    this.frame = requestAnimationFrame(this.step);
    const ms = Math.max(0, Math.min(now - this.time, 100));
    this.time = now;
    if (!this.paper.tail.isConnected) {
      for (const done of this.waiting.splice(0)) done();
      return;
    }
    let changed = this.stale;
    this.stale = false;
    const sound = this.listening ? this.how.meter() : null;
    // Without a meter it breathes slowly, so it is never a dead picture.
    const level = sound ? sound.level : this.listening ? 0.22 + 0.16 * Math.sin(now / 420) : 0;
    this.silent = !!sound && !sound.heard;
    this.quick = ease(this.quick, level, ms, level > this.quick ? 35 : 130);
    this.slow = ease(this.slow, level, ms, level > this.slow ? 110 : 340);
    this.pen = ease(this.pen, level, ms, level > this.pen ? 28 : 62);
    if (sound && (level > VOICE || (level > SOFT && now - this.lastVoice < BREATH_MS))) this.lastVoice = now;
    if (sound && now - this.lastVoice < BREATH_MS) changed = this.record(now, ms, level) || changed;
    if (changed) {
      this.lay();
      this.measure();
    }
    if (this.letters.length) this.tidy(now);
    this.scroll(ms);
    this.paint(now, ms);
    this.move(ms);
    if (this.beat) {
      const { near, far } = this.beat;
      near.style.transform = `scale(${(1 + this.quick * 0.4).toFixed(3)})`;
      near.style.opacity = (this.quick * 0.45).toFixed(3);
      far.style.transform = `scale(${(1 + this.slow * 0.85).toFixed(3)})`;
      far.style.opacity = (this.slow * 0.26).toFixed(3);
    }
    for (const look of this.watchers) look(now, ms);
  };

  /** Calls this for every picture, with the time and how long the last one stood. Returns how to stop. */
  watch(look: (now: number, ms: number) => void): () => void {
    this.watchers.add(look);
    return () => void this.watchers.delete(look);
  }

  /** Writes the voice on. The line waits in a silence. Returns whether it needs other room now. */
  private record(now: number, ms: number, level: number): boolean {
    const { stretches: all, gap } = this;
    const s = all.at(-1)!;
    const had = Math.ceil(s.loud.length / ROOM);
    for (this.run += (ms * this.pace * this.em) / 1000; this.run >= gap; this.run -= gap) {
      s.loud.push(this.pen);
      s.when.push(now);
    }
    const long = s.loud.length * gap;
    if ((level < 0.12 && long > this.em * 1.5) || long > Math.min(this.em * LONGEST, this.wide * 0.5)) {
      all.push({ ...fresh(), x: s.x + long, y: s.y });
      // Two of the oldest become one, half as long: nobody waits for words behind a page of waves.
      if (all.reduce((n, a) => n + a.loud.length, 0) > MOST) {
        const old = all.find((a) => a.loud.length > ROOM)!;
        old.loud = old.loud.filter((_, i) => i % 2);
        old.when = old.when.filter((_, i) => i % 2);
      }
      return true;
    }
    return Math.ceil(s.loud.length / ROOM) !== had;
  }

  /** Drawn letters go once the text's own can be seen. */
  private tidy(now: number): void {
    // A word that stands stays drawn until the last one does, so the text is changed once and not for each of them.
    if (this.letters.some((l) => now < l.done)) return;
    const mine = this.letters.some((l) => !l.back && l.ch);
    this.letters = [];
    if (mine) this.paper.veil(null);
    for (const done of this.waiting.splice(0)) done();
  }

  private scroll(ms: number): void {
    const { view } = this;
    const { shows } = this.paper;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.4;
    if ("window" in shows) {
      if (near(view.x, view.toX) && near(view.y, view.toY)) return;
      view.x = near(view.x, view.toX) ? view.toX : ease(view.x, view.toX, ms, 90);
      view.y = near(view.y, view.toY) ? view.toY : ease(view.y, view.toY, ms, 90);
      const d = this.size.d || 1;
      shows.move(Math.round(view.x * d) / d, Math.round(view.y * d) / d);
    } else if (view.toY >= 1 && shows.scroller) {
      const by = Math.max(1, view.toY - ease(view.toY, 0, ms, 90));
      const was = shows.scroller.scrollTop;
      shows.scroller.scrollTop += by;
      // At the end of the page there is nowhere left to go.
      view.toY = shows.scroller.scrollTop === was ? 0 : view.toY - by;
    }
  }

  private paint(now: number, ms: number): void {
    const { g, size, how, gap } = this;
    const { d } = size;
    const field = "window" in this.paper.shows;
    const nothing = !this.letters.length && !this.stretches.some((s) => s.loud.length);
    if (nothing && this.blank) return;
    this.blank = nothing;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(d, 0, 0, d, -(field ? this.view.x : size.x) * d, -(field ? this.view.y : size.y) * d);
    const look: Look = { shape: how.shape, twist: how.twist(), at: this.calm ? null : now };
    const pens = new Pens();
    // Past the page's edge there is nothing to write on: what was said first makes way.
    const over = this.roomy ? 0 : Math.max(0, this.tip.x + this.voiceLength() + this.air() - (size.x + size.w - EDGE));
    const start = this.stretches[0]!.to;
    for (const s of this.stretches) {
      s.x = ease(s.x, s.to, ms, 70);
      const long = s.loud.length * gap;
      if (long <= 2) continue;
      const cut = over ? Math.max(0, start - (s.x - over)) : 0;
      if (cut >= long) continue;
      const loud = (u: number) => {
        const i = (u + cut) / gap;
        const a = s.loud[Math.floor(i)] ?? 0;
        const b = s.loud[Math.floor(i) + 1] ?? a;
        return (a + (b - a) * (i % 1)) * Math.min(1, (u + 1) / 7, (long - cut - u + 1) / 7);
      };
      pens.write(look, s.x - over + cut, long - cut, loud, s.y, this.em, 1);
    }
    let [font, fill] = ["", ""];
    const ink = (l: Letter, colour: string, alpha: number, x: number, y: number) => {
      if (font !== l.font) g.font = font = l.font;
      if (fill !== colour) g.fillStyle = fill = colour;
      g.globalAlpha = alpha;
      g.fillText(l.ch, x, y);
    };
    for (const l of this.letters) {
      const part = share((now - l.at) / RISE);
      const q = l.back ? 1 - part : part;
      const e = 1 - (1 - q) ** 3;
      const x = l.from + (l.x - l.from) * e;
      const there = l.back ? share((l.back - now) / 180) : l.come ? share((now - l.come) / 180) : 1;
      if (q < 0.46) pens.write(look, x, l.wide, () => l.loud * (1 + q), l.y, l.em, (1 - q / 0.46) * there);
      const alpha = share((q - 0.2) / 0.5) * there;
      if (!alpha || !l.ch) continue;
      if (l.back || l.come || q === 1) {
        ink(l, l.colour, Math.round(alpha * 8) / 8, x, l.y);
        continue;
      }
      // It unfolds from the height that its sound had.
      const mid = l.em * 0.27;
      g.save();
      g.translate(x, l.y - mid);
      g.scale(1, 0.3 + 0.7 * e + 0.12 * Math.sin(Math.PI * q));
      if (q < 0.9) ink(l, this.colours[0], alpha * (1 - q), 0, mid);
      ink(l, l.colour, alpha * (0.25 + 0.75 * q), 0, mid);
      g.restore();
      font = fill = "";
    }
    pens.draw(g, look.shape, this.em, this.colours);
  }

  /** The microphone goes along at the end of the line, wherever that is by now. */
  private move(ms: number): void {
    const { mark, tip, base: o, size, beat } = this;
    if (!beat || !this.how.seat) return;
    const last = this.stretches.at(-1)!;
    const x = Math.min(last.to + last.loud.length * this.gap, "page" in this.paper.shows ? size.x + size.w - EDGE - this.air() : Infinity);
    if (!(Math.abs(mark.y - tip.y) < 4)) {
      const first = mark.y !== mark.y;
      Object.assign(mark, { x, y: tip.y });
      if (!this.calm && !first) beat.mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
    } else Object.assign(mark, { x: ease(mark.x, x, ms, 45), y: tip.y });
    const [dx, dy] = "window" in this.paper.shows ? [this.view.x, this.view.y] : [0, 0];
    beat.mark.style.transform = `translate(${(mark.x - dx + 2).toFixed(2)}px, ${(mark.y - dy - this.em * 0.36).toFixed(2)}px)${o.scale === 1 ? "" : ` scale(${(1 / o.scale).toFixed(3)})`}`;
  }

  /** Lets the line close where the microphone stood. Resolves when it can go. */
  async leave(): Promise<void> {
    this.hush();
    this.stretches = [fresh()];
    if (this.letters.length) this.show();
    this.left = true;
    this.lay();
    this.measure();
    await new Promise((done) => setTimeout(done, this.calm ? 0 : 300));
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    for (const stop of this.stop) stop();
    for (const done of this.waiting.splice(0)) done();
    this.canvas.remove();
    this.end.remove();
    this.beat = null;
  }
}
