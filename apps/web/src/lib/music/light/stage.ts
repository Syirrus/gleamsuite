import type { musicLyrics, musicNotes } from "@gleamsuite/core";
import { musicLight } from "@gleamsuite/core";
import { onPlace, place } from "../player";
import { blend, clamp, mix, Sound, type Paint, type Scene } from "./brush";
import { aurora, bars, halo, ridges } from "./looks";
import { Book, type Score } from "./score";
import { Tunnel } from "./tunnel";
import { Verse } from "./verse";

/*
 * The moving picture behind the player. It has two canvases, one for the tunnel and one for everything that is drawn
 * with a pen, and goes by the place in the song, never the other way round: the song itself is not touched. It draws
 * only while the song runs and someone sees it. When the pictures come too slowly it draws them less sharply.
 */

const PEN: Record<string, (s: Scene) => void> = { aurora, ridges, halo, bars };
/** How much of the tunnel is seen behind another picture. */
const DIM = 0.42;
const SCORES: Record<string, Score> = { run: "run", paper: "paper", keys: "keys" };
const SLOW = 50;
const LEAST = 0.55;

type Box = { top: number; bottom: number };
/** The songs' own colours are worked out once for each cover. */
const paints = new Map<string, Paint>();
export const PLAIN = musicLight.paintOf(null);

export class Stage {
  private readonly pen: HTMLCanvasElement;
  private readonly x: CanvasRenderingContext2D;
  private deep: { el: HTMLCanvasElement; tunnel: Tunnel | null } | null = null;
  private readonly sound = new Sound();
  private readonly verse = new Verse();
  private readonly book = new Book();
  private look = "";
  private behind = false;
  private paint: Paint = PLAIN;
  private to: Paint = PLAIN;
  private cover: HTMLImageElement | null = null;
  private box: Box = { top: 0, bottom: 0 };
  private want: Box | null = null;
  private w = 0;
  private h = 0;
  private fine = 1;
  private was = 0;
  private settled = false;
  private pos = 0;
  private seen = -1;
  private going = false;
  private last = 0;
  private since = 0;
  private count = 0;
  private readonly host: HTMLElement;
  private readonly told: (perSecond: number) => void;
  private readonly off: (() => void)[] = [];

  constructor(host: HTMLElement, told: (perSecond: number) => void = () => {}) {
    [this.host, this.told] = [host, told];
    this.pen = document.createElement("canvas");
    this.x = this.pen.getContext("2d")!;
    host.append(this.pen);
    const watch = new ResizeObserver(() => this.fit());
    watch.observe(host);
    this.off.push(() => watch.disconnect(), onPlace(() => this.wake()));
    const shown = () => !document.hidden && this.wake();
    document.addEventListener("visibilitychange", shown);
    this.off.push(() => document.removeEventListener("visibilitychange", shown));
    this.pos = place().seconds;
  }
  close() {
    this.going = false;
    this.off.forEach((fn) => fn());
    this.deep?.tunnel?.close();
    this.host.replaceChildren();
  }

  /** What is drawn. `behind`: the tunnel behind the others as well. */
  show(look: string, behind: boolean) {
    [this.look, this.behind] = [look, behind];
    if ((look === "tunnel" || behind) && !this.deep) {
      const el = document.createElement("canvas");
      this.host.prepend(el);
      this.deep = { el, tunnel: Tunnel.on(el) };
    }
    if (this.deep) this.deep.el.hidden = !this.under;
    this.redraw();
  }
  private get under(): boolean {
    return !!this.deep?.tunnel && (this.look === "tunnel" || this.behind);
  }
  /** Another song: its sound comes when it is there, and the colours go over into its own. */
  song(o: { light: musicLight.Light | null; paint?: Paint; cover?: HTMLImageElement | null }) {
    if (o.light !== this.sound.light) {
      this.sound.light = o.light;
      this.deep?.tunnel?.forget();
    }
    if (o.paint) this.to = o.paint;
    if (o.cover !== undefined) this.cover = o.cover;
    this.redraw();
  }
  notes(sheet: musicNotes.Sheet | null) {
    this.book.set(sheet);
    this.redraw();
  }
  /** Words that have times, or none. */
  words(lines: musicLyrics.Line[] | null) {
    this.verse.set(lines);
    this.book.words(lines);
    this.redraw();
  }
  /** Between which heights the controls leave it free. */
  room(to: Box, smooth: boolean) {
    if (smooth && this.box.bottom) this.want = to;
    else [this.box, this.want] = [to, null];
    this.redraw();
  }
  /** Asks for one picture if nothing moves, and for all of them otherwise. */
  private redraw() {
    if (this.going) return;
    this.going = true;
    this.last = this.since = this.count = 0;
    requestAnimationFrame(this.tick);
  }
  private wake() {
    // While it stands still, only another place in the song needs another picture.
    if (!this.going && (place().runs || Math.abs(place().seconds - this.pos) > 0.05)) this.redraw();
  }
  private fit() {
    const { width, height } = this.host.getBoundingClientRect();
    [this.w, this.h] = [width, height];
    // At once: it is empty after it was given another size.
    if (width) this.draw(0);
  }
  private get dpr(): number {
    return Math.max(Math.min(1, window.devicePixelRatio), Math.min(2, window.devicePixelRatio || 1) * this.fine);
  }
  private size() {
    const d = this.dpr;
    const [w, h] = [Math.round(this.w * d), Math.round(this.h * d)];
    if (this.pen.width === w && this.pen.height === h) return;
    [this.pen.width, this.pen.height] = [w, h];
    this.x.setTransform(d, 0, 0, d, 0, 0);
  }

  private readonly tick = (ms: number) => {
    if (!this.going) return;
    const dt = this.last ? Math.min(0.05, (ms - this.last) / 1000) : 0;
    this.last = ms;
    const { seconds, runs } = place();
    if (runs) {
      /* The song says where it is only now and then. In between it goes on by the clock, and drifts back unseen. */
      this.pos += dt;
      const off = seconds - this.pos;
      if (seconds !== this.seen) this.pos += Math.abs(off) > 0.12 ? off : off * 0.08;
      this.seen = seconds;
    } else this.pos = seconds;
    const turning = this.turn(dt);
    if (this.want) {
      const k = 1 - Math.exp(-dt * 11);
      this.box = { top: mix(this.box.top, this.want.top, k), bottom: mix(this.box.bottom, this.want.bottom, k) };
      if (Math.abs(this.want.top - this.box.top) + Math.abs(this.want.bottom - this.box.bottom) < 0.6) [this.box, this.want] = [this.want, null];
    }
    this.draw(runs ? dt : 0);
    this.since ||= ms;
    this.count++;
    if (ms - this.since > 1_000) {
      const n = ((this.count - 1) / (ms - this.since)) * 1_000;
      if (runs) {
        this.told(Math.round(n));
        this.keepUp(n);
      }
      [this.count, this.since] = [1, ms];
    }
    if (runs || turning || this.want) requestAnimationFrame(this.tick);
    else this.going = false;
  };
  private turn(dt: number): boolean {
    const [a, b] = [this.paint, this.to];
    if (a === b) return false;
    const far = [a.a, a.b, a.c, a.g].reduce((n, c, i) => n + [b.a, b.b, b.c, b.g][i]!.reduce((m, v, j) => m + Math.abs(v - c[j]!), 0), 0);
    if (far < 8) {
      this.paint = b;
      return false;
    }
    const k = 1 - Math.exp(-dt * 4);
    const go = (p: musicLight.Rgb, q: musicLight.Rgb) => blend(p, q, k);
    this.paint = { a: go(a.a, b.a), b: go(a.b, b.b), c: go(a.c, b.c), g: go(a.g, b.g), tun: [go(a.tun[0], b.tun[0]), go(a.tun[1], b.tun[1]), go(a.tun[2], b.tun[2])] };
    return true;
  }
  private draw(dt: number) {
    const { w, h, x, box, sound, paint, under, pos: t } = this;
    if (!w || !h || !this.look) return;
    this.size();
    const bottom = box.bottom || h;
    sound.listen(t, dt || 0.6);
    if (under) this.deep!.tunnel!.draw({ t, w, h, dpr: Math.min(2, window.devicePixelRatio || 1) * this.fine, y: (box.top + bottom) / 2, gain: this.look === "tunnel" ? 1 : DIM, sound, paint });
    const pen = PEN[this.look] ?? (this.look === "tunnel" && !under ? aurora : null);
    const scene: Scene = { x, w, h, top: box.top, bottom, t, dt, sound, paint, over: under, cover: this.cover };
    const score = SCORES[this.look];
    if (score) this.book.draw(score, scene);
    else if (pen) pen(scene);
    else x.clearRect(0, 0, w, h);
    // Under the notes the words have their own place.
    if (score !== "run" && score !== "paper") this.verse.draw(scene, score ? "top" : "bottom");
  }
  /** Less sharp when it cannot keep up. If that does not help, it is something else, and it goes back to how it was. */
  private keepUp(n: number) {
    if (this.settled || document.hidden) return;
    if (this.was && n < this.was * 1.08) {
      [this.fine, this.settled] = [1, true];
      return;
    }
    this.was = 0;
    if (n >= SLOW || this.fine <= LEAST) return;
    this.was = n;
    this.fine = clamp(this.fine * 0.78, LEAST, 1);
  }
}

/** The picture of a cover, and its colours. */
export async function dress(url: string | null): Promise<{ paint: Paint; cover: HTMLImageElement | null }> {
  if (!url) return { paint: PLAIN, cover: null };
  const cover = new Image();
  cover.src = url;
  await cover.decode();
  let paint = paints.get(url);
  if (!paint) {
    const small = document.createElement("canvas");
    small.width = small.height = 40;
    const x = small.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(cover, 0, 0, 40, 40);
    paints.set(url, (paint = musicLight.paintOf(x.getImageData(0, 0, 40, 40).data)));
  }
  return { paint, cover };
}
