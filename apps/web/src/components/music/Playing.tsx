"use client";
import * as React from "react";
import { flushSync } from "react-dom";
import { ChevronDown, Ellipsis, ListMusic, MicVocal, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Sparkles, X } from "lucide-react";
import { music } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { Slide, type Part } from "@/lib/motion";
import { current, drop, jump, move, onPlace, place, playingNow, restore, seek, setMixed, setRepeat, step, toggle, usePlaying, useWords, type Item, type Playing } from "@/lib/music/player";
import { useLyrics } from "@/lib/music/lyrics";
import { carriesOn, EdgeStrip, useSwipe } from "@/components/app/gestures";
import { Sheet } from "@/components/app/Sheet";
import { Bars, Cover } from "./bits";
import { LightStage, LookSheet } from "./Light";
import { onLeave, setNowOpen, setQueueBeside, setWordsOn, useLook, useNowOpen, useQueueBeside, useWordsOn } from "./open";
import { SongSheet } from "./sheets";
import { Sortable } from "./Sortable";
import { whyNot, WordList } from "./Words";
import "./music.css";

/* What plays: a slim bar, the whole screen that its cover grows into, and the queue. */

/* ---------------- the buttons, and how far it is ---------------- */

export function PlayButton({ big }: { big?: boolean }) {
  const on = usePlaying((p) => p.on);
  const waits = usePlaying((p) => p.waits);
  const size = big ? 32 : 24;
  return (
    <button type="button" className={`app-ic ${big ? "mu-main" : ""}`} data-waits={waits || undefined} aria-label={on ? "Pause" : "Play"} onClick={toggle}>
      {on ? <Pause size={size} fill="currentColor" strokeWidth={1} /> : <Play size={size} fill="currentColor" strokeWidth={1.5} style={{ marginLeft: big ? 4 : 2 }} />}
    </button>
  );
}
const Next = ({ big }: { big?: boolean }) => (
  <button type="button" className="app-ic" aria-label="Next song" onClick={() => step(1)}>
    <SkipForward size={big ? 30 : 22} fill="currentColor" strokeWidth={1.75} />
  </button>
);
const Back = ({ big }: { big?: boolean }) => (
  <button type="button" className="app-ic" aria-label="Song before" onClick={() => step(-1)}>
    <SkipBack size={big ? 30 : 22} fill="currentColor" strokeWidth={1.75} />
  </button>
);
const Modes = () => {
  const mixed = usePlaying((p) => !!p.before);
  const repeat = usePlaying((p) => p.repeat);
  return (
    <span className="flex">
      <button type="button" className="app-ic" aria-pressed={mixed} aria-label="Shuffle" onClick={setMixed}>
        <Shuffle size={19} strokeWidth={2} />
      </button>
      <button type="button" className="app-ic" aria-pressed={repeat !== "off"} aria-label={repeat === "off" ? "Repeat: off" : repeat === "all" ? "Repeat: the whole queue" : "Repeat: this song"} onClick={setRepeat}>
        {repeat === "one" ? <Repeat1 size={19} strokeWidth={2} /> : <Repeat size={19} strokeWidth={2} />}
      </button>
    </span>
  );
};

/** The thin line under the slim bar. Moved a few times a second, less than a pixel each time. */
function Line() {
  const el = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const draw = () => {
      const { seconds, of } = place();
      if (el.current) el.current.style.transform = `scaleX(${of ? Math.min(1, seconds / of) : 0})`;
    };
    draw();
    return onPlace(draw);
  }, []);
  return (
    <u aria-hidden>
      <i ref={el} />
    </u>
  );
}

/** The position, to be moved. It goes there once it is let go. */
function Seek({ children }: { children?: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  const uid = usePlaying((p) => current(p)?.uid);
  React.useEffect(() => {
    const el = box.current!;
    const range = el.querySelector("input")!;
    const [gone, left] = el.querySelectorAll("time");
    let held = false;
    const write = (seconds: number, of: number) => {
      range.max = String(Math.max(1, Math.round(of)));
      if (!held) range.value = String(seconds);
      range.style.setProperty("--p", `${of ? Math.min(100, (seconds / of) * 100) : 0}%`);
      range.setAttribute("aria-valuetext", `${music.clock(seconds)} of ${music.clock(of)}`);
      gone!.textContent = music.clock(seconds);
      left!.textContent = `-${music.clock(of - seconds)}`;
    };
    const draw = () => {
      const { seconds, of } = place();
      if (!held) write(seconds, of);
    };
    const input = () => {
      held = true;
      write(Number(range.value), place().of);
    };
    const change = () => {
      held = false;
      seek(Number(range.value));
    };
    range.addEventListener("input", input);
    range.addEventListener("change", change);
    draw();
    const off = onPlace(draw);
    return () => {
      off();
      range.removeEventListener("input", input);
      range.removeEventListener("change", change);
    };
  }, [uid]);
  return (
    <div ref={box} className="mu-seek">
      <input type="range" min={0} max={1} step={1} defaultValue={0} aria-label="Position in the song" />
      <time />
      {children}
      <time />
    </div>
  );
}

const tint = (song: Item | null) => (song?.tint ? ({ "--c": song.tint } as React.CSSProperties) : undefined);
const useDark = () => {
  const [dark, set] = React.useState(false);
  React.useLayoutEffect(() => {
    const look = () => set(document.documentElement.classList.contains("dark"));
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);
  return dark;
};

/* ---------------- the slim bar ---------------- */

/** `always`: in Music itself. Elsewhere it shows only when something played lately. */
export function MiniBar({ always, below }: { always?: boolean; /** Lies over the end of the screen, and not above a message box. */ below?: boolean }) {
  const song = usePlaying(current);
  const awake = usePlaying((p) => p.awake);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => void restore(), []);
  const shown = !!song && (always || awake);
  if (!shown) return null;
  return (
    <div className={below ? "mu-below" : "mu-above"}>
      <div ref={box} className="mu-mini" style={tint(song)}>
        <Grow box={box} />
        <button type="button" className="mu-hit" aria-label={`Playing: ${song.title}, ${song.artist}. Open the player`} onClick={() => setNowOpen(true)}>
          <span data-mini-cover>
            <Cover key={song.uid} id={song.cover} tint={song.tint} size="s" />
          </span>
          <span className="mu-t">
            <b>{song.title}</b>
            <small>{song.artist}</small>
          </span>
        </button>
        <PlayButton />
        <Next />
        <Line />
      </div>
    </div>
  );
}
/** Pushed upwards, it opens as well. */
function Grow({ box }: { box: React.RefObject<HTMLDivElement | null> }) {
  useSwipe(box, "y", (direction) => {
    if (direction < 0) setNowOpen(true);
    return null;
  });
  return null;
}

/** On a computer: at the bottom of every page. */
export function PlayerBar({ always }: { always: boolean }) {
  const song = usePlaying(current);
  const awake = usePlaying((p) => p.awake);
  const beside = useQueueBeside();
  const [sheet, setSheet] = React.useState(false);
  React.useEffect(() => void restore(), []);
  if (!song || !(always || awake)) return null;
  const queue = () => (always && window.matchMedia("(min-width: 64rem)").matches ? setQueueBeside(!beside) : setSheet(true));
  return (
    <section className="mu-dock" aria-label="Music">
      <div className="mu-mini" data-wide style={tint(song)}>
        <button type="button" className="mu-hit" aria-label={`Playing: ${song.title}, ${song.artist}. Open the player`} onClick={() => setNowOpen(true)}>
          <span data-mini-cover>
            <Cover key={song.uid} id={song.cover} tint={song.tint} size="s" />
          </span>
          <span className="mu-t">
            <b>{song.title}</b>
            <small>{song.artist}</small>
          </span>
        </button>
        <span className="mu-only-wide">
          <Back />
        </span>
        <PlayButton />
        <Next />
        <span className="mu-only-wide mu-stretch">
          <Seek />
        </span>
        <button type="button" className="app-ic" aria-label="Queue" aria-pressed={always && beside} onClick={queue}>
          <ListMusic size={21} strokeWidth={1.9} />
        </button>
        <Line />
      </div>
      {sheet && <QueueSheet onClose={() => setSheet(false)} />}
    </section>
  );
}

/* ---------------- the queue ---------------- */

const LINE = 60;
function Queue() {
  const songs = usePlaying((p) => p.songs);
  const at = usePlaying((p) => p.at);
  const song = songs[at];
  const next = songs.slice(at + 1);
  if (!song) return <p className="mu-none">Nothing plays.</p>;
  return (
    <>
      <div className="mu-r" data-on>
        <span className="mu-hit">
          <Cover id={song.cover} tint={song.tint} size="s" />
          <span className="mu-t">
            <b>{song.title}</b>
            <small>{song.artist}</small>
          </span>
        </span>
        <span className="pr-3.5">
          <Bars />
        </span>
      </div>
      <h3 className="mu-let mu-disc">{next.length ? `Next: ${music.many(next.length, "song")}, ${music.lasting(next.reduce((n, s) => n + s.seconds, 0))}` : "Nothing comes after this"}</h3>
      <Sortable count={next.length} row={LINE} onMove={(a, b) => move(at + 1 + a, at + 1 + b)}>
        {(i, grip) => {
          const s = next[i]!;
          return (
            <div className="mu-r" key={s.uid}>
              <button type="button" className="mu-hit" onClick={() => jump(at + 1 + i)}>
                <Cover id={s.cover} tint={s.tint} size="s" />
                <span className="mu-t">
                  <b>{s.title}</b>
                  <small>{s.artist}</small>
                </span>
              </button>
              <button type="button" className="app-ic" aria-label={`Take ${s.title} out of the queue`} onClick={() => drop(s.uid)}>
                <X size={18} strokeWidth={1.9} />
              </button>
              {grip}
            </div>
          );
        }}
      </Sortable>
    </>
  );
}
export function QueueSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet mid scroll label="Queue" onClose={onClose}>
      <div className="mu-head">
        <h2>Queue</h2>
        <Modes />
      </div>
      <Queue />
    </Sheet>
  );
}
/** On a computer, beside the page. */
export function QueuePanel() {
  const on = useQueueBeside();
  const some = usePlaying((p) => p.songs.length > 0);
  if (!on || !some) return null;
  return (
    <aside className="mu-side" aria-label="Queue">
      <div className="mu-head">
        <h2>Queue</h2>
        <Modes />
      </div>
      <div className="mu-side-in" data-mu-scroll>
        <Queue />
      </div>
    </aside>
  );
}

/* ---------------- the whole screen ---------------- */

const neighbour = (p: Playing, by: 1 | -1): Item | null => {
  const to = by > 0 ? music.after(p.at, p.songs.length, p.repeat, true) : p.at ? p.at - 1 : p.repeat === "all" ? p.songs.length - 1 : null;
  return to === null || to === p.at ? null : (p.songs[to] ?? null);
};

export function NowPlaying() {
  const open = useNowOpen();
  const toast = useToast();
  useWords(React.useCallback((text: string) => toast(text), [toast]));
  const song = usePlaying(current);
  React.useEffect(() => {
    if (open && !song) setNowOpen(false);
  }, [open, song]);
  return open && song ? <Whole song={song} /> : null;
}

/** The slim bar in front, whose cover this one grows out of. */
const small = () => [...document.querySelectorAll<HTMLElement>("[data-mini-cover]")].reverse().find((el) => el.offsetWidth && !el.closest("[data-below], [data-leaving], [hidden]")) ?? null;

function Whole({ song }: { song: Item }) {
  const before = usePlaying((p) => neighbour(p, -1));
  const next = usePlaying((p) => neighbour(p, 1));
  const whole = React.useRef<HTMLDialogElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const ground = React.useRef<HTMLDivElement>(null);
  const art = React.useRef<HTMLDivElement>(null);
  const track = React.useRef<HTMLDivElement>(null);
  const [slide] = React.useState(() => new Slide(1));
  const [turn] = React.useState(() => new Slide(0.5));
  const [sheet, setSheet] = React.useState<"queue" | "song" | "look" | null>(null);
  const look = useLook();
  /** The picture begins once the screen is there, so that nothing slows its way in. */
  const [here, setHere] = React.useState(false);
  const lit = look !== "off";
  const [alone, setAlone] = React.useState(false);
  const wordsOn = useWordsOn();
  const told = useLyrics(song.id, wordsOn && here);
  const lyrics = told?.words?.lyrics ?? null;
  const timed = lyrics?.kind === "timed" ? lyrics.lines : null;
  const list = !lit && lyrics && lyrics.kind !== "none" ? lyrics : null;
  const sorry = whyNot(told, lit);
  const part = music.wash(song.tint, useDark());

  /* ---- the cover grows out of the slim bar, and goes back into it ---- */

  const from = React.useRef<HTMLElement | null>(null);
  const way = React.useRef({ x: 0, y: 300, k: 0.2 });
  const measure = () => {
    from.current?.removeAttribute("data-away");
    const el = (from.current = small());
    el?.setAttribute("data-away", "");
    const big = track.current!.getBoundingClientRect();
    const to = el?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2 - 23, window.innerHeight, 46, 46);
    way.current = { x: to.x + to.width / 2 - big.x - big.width / 2, y: to.y + to.height / 2 - big.y - big.height / 2, k: to.width / big.width };
  };
  const parts = (): Part[] => {
    const { x, y, k } = way.current;
    return [
      { el: ground.current!, pose: (at) => ({ opacity: String(Math.max(0, Math.min(1, (1 - at) * 1.5))) }) },
      { el: track.current!, pose: (at) => ({ transform: `translate(${x * at}px, ${y * at}px) scale(${1 + (k - 1) * at})` }) },
      ...[...box.current!.querySelectorAll<HTMLElement>("[data-fades]")].map((el): Part => ({ el, pose: (at) => ({ transform: `translateY(${at * 110}px)`, opacity: String(Math.max(0, 1 - at * 2.6)) }) })),
    ];
  };
  const closing = React.useRef(false);
  const go = (to: 0 | 1, o: { from?: number; speed?: number } = {}) => {
    const el = whole.current;
    if (!el) return;
    closing.current = to === 1;
    if (to) {
      // On its way out it is only a picture: what lies below can be used at once.
      el.close();
      el.setAttribute("open", "");
      el.dataset.leaving = "";
    }
    slide.go(parts(), to, {
      ...o,
      then: () => {
        if (!to) return slide.rest(0), setHere(true);
        from.current?.removeAttribute("data-away");
        setNowOpen(false);
      },
    });
  };
  const close = () => {
    if (closing.current) return;
    flushSync(() => setAlone(false));
    turn.rest(0.5);
    measure();
    go(1);
  };
  const act = React.useRef({ go, close });
  React.useLayoutEffect(() => {
    act.current = { go, close };
  });
  React.useLayoutEffect(() => {
    const el = whole.current!;
    if (!el.open) el.showModal();
    // The browser goes to the first button and draws a ring around it. The next Tab gets there soon enough.
    el.focus({ preventScroll: true });
    measure();
    act.current.go(0, { from: 1 });
    onLeave(() => act.current.close());
    // The browser's way back leads out of here first.
    const back = () => act.current.close();
    window.addEventListener("popstate", back);
    return () => {
      window.removeEventListener("popstate", back);
      onLeave(null);
      slide.rest();
      turn.rest();
      from.current?.removeAttribute("data-away");
      el.close();
    };
  }, [slide, turn]);
  useSwipe(box, "y", (direction, target) => {
    if (closing.current || direction < 0 || (target instanceof Element && target.closest("input, .mu-words"))) return null;
    turn.rest(0.5);
    // Taken hold of while it still comes in, it goes back the way it came.
    const start = slide.hold(parts());
    if (!start) {
      slide.rest(0);
      measure();
      slide.hold(parts(), 0);
    }
    const size = window.innerHeight * 0.8;
    return {
      move: (by) => slide.move(start + by / size),
      end: (by, speed) => go(carriesOn(by, speed, size * 0.7) ? 1 : 0, { speed: (speed * 1000) / size }),
    };
  });

  /* ---- sideways to the song before and after ---- */

  const wide = () => track.current!.offsetWidth + 40;
  const along = (): Part[] => {
    const w = wide();
    return [{ el: track.current!, pose: (at) => ({ transform: `translateX(${(0.5 - at) * 2 * w}px)` }) }];
  };
  const settle = (speed = 0) => turn.go(along(), 0.5, { speed, then: () => (turn.rest(0.5), track.current?.removeAttribute("data-turns")) });
  /** Where the covers stand under the finger, for the moment another song takes its place in the middle. */
  const hand = React.useRef({ at: 0.5, speed: 0 });
  const was = React.useRef({ uid: song.uid, before: before?.uid, next: next?.uid });
  React.useLayoutEffect(() => {
    const old = was.current;
    was.current = { uid: song.uid, before: before?.uid, next: next?.uid };
    if (old.uid === song.uid || closing.current) return;
    const by = song.uid === old.next ? 1 : song.uid === old.before ? -1 : 0;
    const { at, speed } = hand.current;
    hand.current = { at: 0.5, speed: 0 };
    if (!by) return turn.rest(0.5);
    track.current!.dataset.turns = "";
    turn.hold(along(), at - by * 0.5);
    settle(speed);
  });
  useSwipe(art, "x", () => {
    if (closing.current) return null;
    track.current!.dataset.turns = "";
    const w = wide();
    const start = turn.hold(along());
    const at = (by: number) => {
      const to = start - by / (2 * w);
      // Nothing there: it gives way a little and comes back.
      return (to > 0.5 && !next) || (to < 0.5 && !before) ? 0.5 + (to - 0.5) * 0.25 : to;
    };
    return {
      move: (by) => turn.move(at(by)),
      end: (by, speed) => {
        const forth = by < 0;
        const to = forth ? next : before;
        const pace = (-speed * 1000) / (2 * w);
        if (!to || !carriesOn(Math.abs(by), forth ? -speed : speed, w * 0.7)) return settle(pace);
        hand.current = { at: at(by), speed: pace };
        flushSync(() => jump(playingNow().songs.findIndex((s) => s.uid === to.uid)));
      },
    };
  });

  const covers = [before && next?.uid === before.uid ? null : before, song, next];
  return (
    <dialog
      ref={whole}
      className="mu-now"
      data-lit={lit || undefined}
      data-look={look}
      data-words={!!list || undefined}
      data-alone={(lit && alone) || undefined}
      tabIndex={-1}
      aria-label="Now playing"
      style={{ ...tint(song), "--p": `${part}%` } as React.CSSProperties}
      onCancel={(e) => {
        if (e.target !== whole.current) return;
        e.preventDefault();
        close();
      }}
    >
      <div ref={ground} className="mu-ground">
        {lit && here && <LightStage song={song} next={next} look={look} alone={alone} words={timed} controls={box} />}
      </div>
      <div ref={box} className="mu-in">
        <header data-fades>
          <button type="button" className="app-ic" aria-label="Close" onClick={close}>
            <ChevronDown size={27} strokeWidth={1.9} />
          </button>
          <span>{song.album}</span>
          <button type="button" className="app-ic" aria-label="What you see" aria-pressed={lit} onClick={() => setSheet("look")}>
            <Sparkles size={21} strokeWidth={1.9} />
          </button>
          <button type="button" className="app-ic" aria-label="Queue" onClick={() => setSheet("queue")}>
            <ListMusic size={22} strokeWidth={1.9} />
          </button>
        </header>
        <div ref={art} className="mu-art">
          {lit && <button type="button" className="mu-only" aria-label={alone ? "Show the controls" : "Show the picture alone"} onClick={() => setAlone(!alone)} />}
          <div ref={track} className="mu-track">
            {covers.map((c, i) => c && <Cover key={c.uid} id={c.cover} tint={c.tint} size="l" data-side={i - 1} />)}
          </div>
          {list && <WordList key={song.uid} lyrics={list} />}
          {sorry && !alone && (
            <p key={`${song.uid}${sorry}`} className="mu-sorry" role="status">
              {sorry}
            </p>
          )}
        </div>
        <div className="mu-title-row" data-fades>
          <div key={song.uid}>
            <h2>{song.title}</h2>
            <p>{song.artist}</p>
          </div>
          <button type="button" className="app-ic" aria-label="Words of the song" aria-pressed={wordsOn} onClick={() => setWordsOn(!wordsOn)}>
            <MicVocal size={21} strokeWidth={1.9} />
          </button>
          <button type="button" className="app-ic" aria-label={`More for ${song.title}`} onClick={() => setSheet("song")}>
            <Ellipsis size={24} strokeWidth={2} />
          </button>
        </div>
        <div data-fades className="mu-sk">
          <Seek>
            <span>{song.format}</span>
          </Seek>
        </div>
        <div className="mu-ctl" data-fades>
          <Back big />
          <PlayButton big />
          <Next big />
        </div>
      </div>
      {sheet === "queue" && <QueueSheet onClose={() => setSheet(null)} />}
      {sheet === "look" && <LookSheet onClose={() => setSheet(null)} />}
      {sheet === "song" && <SongSheet chosen={{ song }} onClose={() => setSheet(null)} />}
      <EdgeStrip />
    </dialog>
  );
}
