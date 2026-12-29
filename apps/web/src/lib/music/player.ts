"use client";
import * as React from "react";
import { music } from "@gleamsuite/core";
import { api } from "@/lib/api";
import { onMic } from "@/lib/mic";

/*
 * What plays. There is one of it for the whole page, outside of every screen, so music goes on while screens change,
 * while a file is open and while the app is locked. One audio element plays song after song: an iPhone in a pocket
 * lets the element go on that a finger once started, and no other. See docs/design/music.md.
 */

export const MUSIC_API = "/addons/music";
export const coverUrl = (id: string, size: "s" | "m" | "l") => `/api${MUSIC_API}/covers/${id}/${size}`;
const fileUrl = (id: string) => `/api${MUSIC_API}/songs/${id}/file`;

/** A song in the queue. The same song can be in it twice, so each has a number of its own. */
export type Item = music.Song & { uid: number };
export interface Playing {
  songs: Item[];
  at: number;
  /** It plays, or will as soon as it can. */
  on: boolean;
  /** It should play and has nothing to play yet, for longer than a moment. */
  waits: boolean;
  repeat: music.Repeat;
  before: string[] | null;
  /** Something played here lately: then the bar shows outside of Music too. */
  awake: boolean;
}

/** Kept where it was so often while it plays. */
const KEEP_MS = 15_000;
/** Paused for so long, the bar goes from the other screens. */
const SLEEPS_MS = 10 * 60_000;
/** Back to the start of the song within its first seconds means the song before. */
const BACK_S = 4;
/** After so many songs in a row that do not play, it stops. */
const GIVE_UP = 4;
const TRIES_MS = [600, 2_000, 5_000, 10_000, 20_000];
/** Nothing, for a tenth of a second: played within the tap when the songs have to be asked for first. */
const NOTHING = "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==";

let now: Playing = { songs: [], at: 0, on: false, waits: false, repeat: "off", before: null, awake: false };
const listeners = new Set<() => void>();
const set = (to: Partial<Playing>) => {
  now = { ...now, ...to };
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const NONE = now;
/** What plays, or one thing about it: a screen is drawn again only when that is different. */
export const usePlaying = <T,>(pick: (p: Playing) => T): T => React.useSyncExternalStore(subscribe, () => pick(now), () => pick(NONE));
export const playingNow = () => now;
export const current = (p: Playing = now): Item | null => p.songs[p.at] ?? null;

let say: (text: string) => void = () => {};
/** Whoever is on the screen says what has to be said. */
export const useWords = (fn: (text: string) => void) =>
  React.useEffect(() => {
    say = fn;
  }, [fn]);

let uid = 0;
const items = (songs: readonly music.Song[]): Item[] => songs.map((s) => ({ ...s, uid: ++uid }));

/* ---------------- the element ---------------- */

let audio: HTMLAudioElement | null = null;
/** Which of the queue it has, and where to begin in it. */
let has = 0;
let start = 0;
let tries = 0;
let misses = 0;
let again: ReturnType<typeof setTimeout> | undefined;
let slow: ReturnType<typeof setTimeout> | undefined;
let sleep: ReturnType<typeof setTimeout> | undefined;
let primed = false;

/** Moves with the song. Screens draw their lines by it themselves, without React. */
const watchers = new Set<() => void>();
const moved = () => watchers.forEach((fn) => fn());
export const onPlace = (fn: () => void) => (watchers.add(fn), () => void watchers.delete(fn));
export function place(): { seconds: number; of: number; runs: boolean } {
  const song = current();
  const mine = !!audio && !!song && has === song.uid;
  const real = mine && Number.isFinite(audio!.duration) ? audio!.duration : 0;
  const of = song?.seconds || real;
  const seconds = mine && audio!.readyState > 0 ? audio!.currentTime : start;
  return { seconds: Math.min(seconds, of || seconds), of, runs: mine && now.on && !audio!.paused && audio!.readyState > 2 };
}

type Session = { type: string };
const session = (type: "playback" | "auto") => {
  const s = (navigator as { audioSession?: Session }).audioSession;
  if (s && s.type !== type) s.type = type;
};

function element(): HTMLAudioElement {
  if (audio) return audio;
  const el = (audio = document.createElement("audio"));
  el.preload = "auto";
  el.addEventListener("loadedmetadata", () => {
    if (primed) return;
    if (start && has === current()?.uid) el.currentTime = start;
    start = 0;
    moved();
  });
  el.addEventListener("playing", () => {
    if (primed) return;
    tries = misses = 0;
    clearTimeout(slow);
    if (now.waits) set({ waits: false });
    moved();
    // The phone takes the buttons of its lock screen from here once something plays.
    buttons();
    tellPhone();
    offerLine();
  });
  el.addEventListener("waiting", waits);
  // Stopped by the phone, for a call or by its own button. The end of a song counts as a pause as well.
  el.addEventListener("pause", () => !primed && !el.ended && now.on && has === current()?.uid && !el.error && stopped());
  el.addEventListener("play", () => !primed && !now.on && set({ on: true, awake: true }));
  el.addEventListener("ended", () => !primed && has === current()?.uid && step(1, false));
  for (const name of ["timeupdate", "seeked", "durationchange"]) el.addEventListener(name, () => !primed && moved());
  // The length may come late. Without it the lock screen has no line to move along.
  for (const name of ["seeked", "durationchange"]) el.addEventListener(name, () => !primed && (tellPhone(), offerLine()));
  el.addEventListener("error", () => !primed && el.error && has === current()?.uid && void failed());
  document.addEventListener("visibilitychange", () => (document.hidden ? keepAll() : void backAgain()));
  window.addEventListener("pagehide", keepAll);
  window.addEventListener("online", () => now.on && el.error && play());
  setInterval(() => now.on && keepPlace(), KEEP_MS);
  let hushed = false;
  onMic((busy) => {
    if (busy) {
      hushed = now.on;
      if (now.on) pause();
      session("auto");
    } else if (hushed) {
      hushed = false;
      play();
    }
  });
  return el;
}

function waits() {
  clearTimeout(slow);
  moved();
  slow = setTimeout(() => now.on && set({ waits: true }), 700);
}
function stopped() {
  clearTimeout(slow);
  clearTimeout(again);
  set({ on: false, waits: false });
  moved();
  tellPhone();
  keepPlace();
  clearTimeout(sleep);
  sleep = setTimeout(() => !now.on && set({ awake: false }), SLEEPS_MS);
}

/** Within a tap that has to ask for its songs first: later it would not be let. */
function prime() {
  const el = element();
  if (has || primed) return;
  primed = true;
  session("playback");
  el.src = NOTHING;
  el.play().catch(() => {});
}

function begin(seconds = 0) {
  const el = element();
  const song = current();
  if (!song) return;
  clearTimeout(again);
  primed = false;
  tries = 0;
  has = song.uid;
  start = seconds;
  el.src = fileUrl(song.id);
  moved();
  run();
}
function run() {
  const el = element();
  session("playback");
  clearTimeout(sleep);
  if (!now.on || !now.awake) set({ on: true, awake: true });
  waits();
  el.play().catch((err: unknown) => {
    // Another song took its place, or `error` says it already.
    if (!(err instanceof DOMException) || err.name !== "NotAllowedError") return;
    stopped();
    say("Your browser wants a tap on Play first.");
  });
  tellPhone();
}

/** Why it does not play decides what comes next: a pause in the network is waited for, a file that cannot be played is left out. */
async function failed() {
  const el = element();
  const song = current()!;
  const at = el.currentTime || start;
  if (!now.on) return void (has = 0, start = at);
  const status = await fetch(fileUrl(song.id), { method: "HEAD" }).then((r) => r.status, () => 0);
  if (current()?.uid !== song.uid || !now.on) return;
  if (status === 401 || status === 403) {
    has = 0;
    stopped();
    return say(status === 401 ? "You are signed out." : "Music is not switched on for you any more.");
  }
  // It is all there: so it is the file, unless the line broke in the middle of it.
  const broke = el.error?.code === MediaError.MEDIA_ERR_NETWORK || !status || status >= 500 || status === 429;
  if (broke) {
    const wait = TRIES_MS[tries++];
    if (wait === undefined) {
      has = 0;
      start = at;
      stopped();
      return say("Your GleamSuite does not answer. Check the connection.");
    }
    set({ waits: true });
    again = setTimeout(() => {
      if (current()?.uid !== song.uid || !now.on) return;
      const kept = tries;
      begin(at);
      tries = kept;
    }, wait);
    return;
  }
  say(status === 404 ? `“${song.title}” is not in the folder any more.` : `“${song.title}” cannot be played in this browser.`);
  if (++misses >= GIVE_UP || now.songs.length < 2) {
    has = start = 0;
    return stopped();
  }
  step(1, true);
}

/* ---------------- what the person does ---------------- */

/** Where the songs are from, for “Keep listening”. */
export type From = { kind: "album" | "playlist"; id: string } | null;
const heard = (from?: From) => void (from && api(`${MUSIC_API}/listened`, { body: from }).catch(() => {}));

/** Plays these, from one of them on. */
export function playThese(songs: readonly music.Song[], at = 0, from?: From) {
  if (!songs.length) return;
  // Around the one that was tapped, when there are more than a queue holds.
  const first = Math.max(0, Math.min(at, songs.length - music.MAX_QUEUE));
  set({ songs: items(songs.slice(first, first + music.MAX_QUEUE)), at: at - first, before: null });
  misses = 0;
  begin();
  keepQueue();
  heard(from);
}
/** The same in a new order each time. */
export function mixThese(songs: readonly music.Song[], from?: From) {
  if (!songs.length) return;
  const all = items(songs.slice(0, music.MAX_QUEUE));
  set({ songs: music.mixed(all, -1), at: 0, before: all.map((s) => s.id) });
  misses = 0;
  begin();
  keepQueue();
  heard(from);
}
let asking = 0;
/** For songs that have to be asked for. `first` is the one that was tapped: it plays at once, and the rest follows. */
export async function playRun(run: { of: "songs" | "album" | "artist" | "genre"; id?: string; from?: number; mix?: boolean }, o: { first?: music.Song; from?: From } = {}) {
  const mine = ++asking;
  if (o.first) playThese([o.first], 0, o.from);
  else prime();
  const mineNow = current()?.uid;
  try {
    const q = new URLSearchParams({ of: run.of, ...(run.id ? { id: run.id } : {}), from: String(run.from ?? 0), ...(run.mix ? { mix: "1" } : {}) });
    const { songs } = await api<{ songs: music.Song[] }>(`${MUSIC_API}/run?${q}`);
    if (mine !== asking) return;
    if (!o.first) return playThese(songs, 0, o.from);
    // Something else was chosen meanwhile, or added to it.
    if (current()?.uid !== mineNow || now.songs.length !== 1) return;
    set({ songs: [now.songs[0]!, ...items(songs.slice(1))] });
    keepQueue();
  } catch (err) {
    if (mine === asking) say(err instanceof Error ? err.message : "That did not work.");
  }
}

export function play() {
  const song = current();
  if (!song) return;
  if (has !== song.uid || element().error) begin(place().seconds);
  else run();
}
export function pause() {
  if (!now.on) return;
  element().pause();
  stopped();
}
export const toggle = () => (now.on ? pause() : play());

/** The next one, or the one before. `asked`: the person wants it, not the end of a song. */
export function step(by: 1 | -1, asked = true) {
  if (!now.songs.length) return;
  if (by < 0) {
    if (place().seconds > BACK_S || (!now.at && now.repeat !== "all")) return seek(0);
    return jump(now.at ? now.at - 1 : now.songs.length - 1);
  }
  const next = music.after(now.at, now.songs.length, now.repeat, asked);
  if (next !== null) return jump(next, asked && !now.on);
  // That was the last one: the queue stands at its beginning again.
  element().pause();
  has = start = 0;
  set({ at: 0 });
  stopped();
}
/** Goes to one in the queue. */
export function jump(at: number, still = false) {
  if (!now.songs[at]) return;
  set({ at });
  if (still) {
    element().pause();
    has = start = 0;
    moved();
    tellPhone();
  } else begin();
  keepPlace(0);
}
export function seek(seconds: number) {
  const { of } = place();
  const to = Math.max(0, of ? Math.min(seconds, of - 0.25) : seconds);
  const el = element();
  if (has === current()?.uid && el.readyState > 0) el.currentTime = to;
  else start = to;
  moved();
  tellPhone();
  keepPlace(to);
}
export function setRepeat() {
  set({ repeat: music.REPEATS[(music.REPEATS.indexOf(now.repeat) + 1) % music.REPEATS.length]! });
  keepQueue();
}
export function setMixed() {
  if (now.before) set({ ...music.unmixed(now.songs, now.at, now.before), before: null });
  else set({ songs: music.mixed(now.songs, now.at), before: now.songs.map((s) => s.id) });
  keepQueue();
}
/** Next, or after everything else. */
export function add(songs: readonly music.Song[], where: "next" | "last") {
  if (!songs.length) return;
  if (!now.songs.length) {
    set({ songs: items(songs.slice(0, music.MAX_QUEUE)), at: 0, before: null, awake: true });
    return keepQueue();
  }
  const room = music.MAX_QUEUE - now.songs.length;
  if (room <= 0) return say("The queue is full.");
  const at = where === "next" ? now.at + 1 : now.songs.length;
  set({ songs: [...now.songs.slice(0, at), ...items(songs.slice(0, room)), ...now.songs.slice(at)] });
  keepQueue();
  say(where === "next" ? "Plays next" : "Added to the queue");
}
export function drop(id: number) {
  const at = now.songs.findIndex((s) => s.uid === id);
  if (at < 0 || at === now.at) return;
  set({ songs: now.songs.filter((s) => s.uid !== id), at: at < now.at ? now.at - 1 : now.at });
  keepQueue();
}
export function move(from: number, to: number) {
  set(music.movedTo(now.songs, now.at, from, to));
  keepQueue();
}

/* ---------------- the lock screen ---------------- */

const phone = () => ("mediaSession" in navigator ? navigator.mediaSession : null);
function buttons() {
  const s = phone();
  if (!s) return;
  const on = (what: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try {
      s.setActionHandler(what, fn);
    } catch {
      /* This browser has no such button. */
    }
  };
  // An iPhone has room for two beside Play, and prefers ten seconds back and on when it may have them.
  on("seekbackward", null);
  on("seekforward", null);
  on("play", play);
  on("pause", pause);
  on("previoustrack", () => step(-1));
  on("nexttrack", () => step(1));
}
/**
 * The line to move along. An iPhone decides whether it can be moved when it is offered, and before a song plays the
 * answer is no. So it is taken away and offered again once this song plays and has a length.
 */
let line = 0;
let offer: ReturnType<typeof setTimeout> | undefined;
function offerLine() {
  const s = phone();
  const el = element();
  if (!s || !has || line === has || el.paused || el.readyState < 3 || !place().of) return;
  line = has;
  const on = (fn: MediaSessionActionHandler | null) => {
    try {
      s.setActionHandler("seekto", fn);
    } catch {
      /* This browser has no such line. */
    }
  };
  on(null);
  clearTimeout(offer);
  offer = setTimeout(() => on((d) => typeof d.seekTime === "number" && seek(d.seekTime)), 250);
}
let told = 0;
function tellPhone() {
  const s = phone();
  const song = current();
  if (!s || !song) return;
  if (told !== song.uid) {
    told = song.uid;
    s.metadata = new MediaMetadata({ title: song.title, artist: song.artist, album: song.album, ...(song.cover ? { artwork: [{ src: coverUrl(song.cover, "m"), sizes: "640x640", type: "image/jpeg" }] } : {}) });
    buttons();
  }
  s.playbackState = now.on ? "playing" : "paused";
  const { seconds, of } = place();
  try {
    // Nothing rather than the length of the song before.
    s.setPositionState(of ? { duration: of, position: Math.min(seconds, of), playbackRate: 1 } : undefined);
  } catch {
    /* Not while it has no length yet. */
  }
}

/* ---------------- kept with the account ---------------- */

let dirty = false;
let sending = false;
let soon: ReturnType<typeof setTimeout> | undefined;
/** What the server has, as far as this window knows. */
let known = "";
const markOf = (ids: readonly string[], at: number) => `${at} ${ids.join()}`;
function keepQueue() {
  dirty = true;
  clearTimeout(soon);
  soon = setTimeout(() => void send(), 700);
}
async function send() {
  if (sending || !dirty) return;
  sending = true;
  dirty = false;
  clearTimeout(soon);
  const ids = now.songs.map((s) => s.id);
  const { at, before, repeat } = now;
  try {
    await api(`${MUSIC_API}/now`, { method: "PUT", body: { songs: ids, before: before?.slice(0, music.MAX_QUEUE) ?? null, at, seconds: Math.max(0, place().seconds), repeat } });
    known = markOf(ids, at);
  } catch {
    // Tried again with the next change; music does not wait for it.
  } finally {
    sending = false;
    if (dirty) keepQueue();
  }
}
function keepPlace(seconds = place().seconds) {
  const song = current();
  if (!song || dirty || sending) return;
  known = markOf(now.songs.map((s) => s.id), now.at);
  void api(`${MUSIC_API}/now`, { method: "PATCH", body: { song: song.id, at: now.at, seconds: Math.max(0, seconds) } }).catch(() => {});
}
const keepAll = () => (dirty ? void send() : now.on && keepPlace());

let asked = false;
/** Where it stopped last, here or on another device. It does not begin by itself. */
export async function restore() {
  if (asked) return;
  asked = true;
  try {
    await take();
  } catch {
    asked = false;
  }
}
async function take() {
  const { now: kept } = await api<{ now: music.Now | null }>(`${MUSIC_API}/now`);
  if (!kept?.songs.length || now.on || dirty || sending) return;
  const mark = markOf(kept.songs.map((s) => s.id), kept.at);
  if (now.songs.length && mark === known) return;
  known = mark;
  element().pause();
  has = 0;
  start = kept.seconds;
  set({ songs: items(kept.songs), at: kept.at, repeat: kept.repeat, before: kept.before });
  moved();
}
/** Back at this device, it may have gone on elsewhere. */
async function backAgain() {
  moved();
  if (asked && !now.on) await take().catch(() => {});
}
