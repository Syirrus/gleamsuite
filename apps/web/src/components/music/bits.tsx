"use client";
import * as React from "react";
import { Ellipsis, Music, Play, Shuffle } from "lucide-react";
import { music } from "@gleamsuite/core";
import { coverUrl, current, usePlaying } from "@/lib/music/player";
import type { Long } from "@/lib/music/library";
import { SongSheet, type Chosen } from "./sheets";

/* What the screens of Music are made of. */

/** Opens a place in Music, such as `album/…`. Null where this person has no Music. */
export const MusicOpen = React.createContext<((path?: string) => void) | null>(null);
export const useOpen = () => React.useContext(MusicOpen) ?? (() => {});

const tinted = (tint: string | null | undefined) => (tint ? ({ "--c": tint } as React.CSSProperties) : undefined);
/** Its colour is there before the picture is. */
export function Cover({ id, tint, size, className = "", ...rest }: { id: string | null; tint?: string | null; size: "s" | "m" | "l"; className?: string } & Omit<React.HTMLAttributes<HTMLSpanElement>, "id">) {
  return (
    <span className={`mu-cv ${className}`} style={tinted(tint)} {...rest}>
      {id ? <img src={coverUrl(id, size)} alt="" loading={size === "l" ? "eager" : "lazy"} decoding="async" draggable={false} /> : <Music strokeWidth={1.25} aria-hidden />}
    </span>
  );
}
/** A playlist's cover is made of those in it. */
export function Mosaic({ covers, tint, size }: { covers: string[]; tint?: string | null; size: "s" | "m" }) {
  if (covers.length < 4) return <Cover id={covers[0] ?? null} tint={tint} size={size} />;
  return (
    <span className="mu-cv mu-mix" style={tinted(tint)}>
      {covers.slice(0, 4).map((id) => (
        <img key={id} src={coverUrl(id, "s")} alt="" loading="lazy" decoding="async" draggable={false} />
      ))}
    </span>
  );
}

export const AlbumCard = React.memo(function AlbumCard({ album, big, year }: { album: music.Album; big?: boolean; /** On its artist's page the year says more than the name. */ year?: boolean }) {
  const open = useOpen();
  return (
    <button type="button" className="mu-al" onClick={() => open(`album/${album.id}`)}>
      <Cover id={album.cover} tint={album.tint} size={big ? "l" : "m"} />
      <b>{album.title}</b>
      <small>{year ? (album.year ?? music.many(album.songs, "song")) : album.artist}</small>
    </button>
  );
});
export function PlaylistCard({ list }: { list: music.Playlist }) {
  const open = useOpen();
  return (
    <button type="button" className="mu-al" onClick={() => open(`playlist/${list.id}`)}>
      <Mosaic covers={list.covers} tint={list.tint} size="m" />
      <b>{list.name}</b>
      <small>{music.many(list.songs, "song")}</small>
    </button>
  );
}
export const GhostCard = () => (
  <span className="mu-al" aria-hidden>
    <span className="mu-cv" />
    <b> </b>
    <small> </small>
  </span>
);

/** Moves while music does. */
export function Bars() {
  const on = usePlaying((p) => p.on && !p.waits);
  return (
    <span className="mu-eq" data-on={on || undefined} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  );
}

/** One song. `n`: its number, in place of its cover. */
export const SongRow = React.memo(function SongRow({ song, n, onPlay, more, children }: { song: music.Song; n?: number | null; onPlay: () => void; more?: Omit<Chosen, "song">; /** In place of the dots. */ children?: React.ReactNode }) {
  const here = usePlaying((p) => current(p)?.id === song.id);
  const [menu, setMenu] = React.useState(false);
  return (
    <div className="mu-r" data-on={here || undefined}>
      <button type="button" className="mu-hit" onClick={onPlay} aria-current={here || undefined}>
        {n === undefined ? (
          <span className="relative">
            <Cover id={song.cover} tint={song.tint} size="s" />
            {here && (
              <i className="mu-over">
                <Bars />
              </i>
            )}
          </span>
        ) : (
          <span className="mu-n">{here ? <Bars /> : n}</span>
        )}
        <span className="mu-t">
          <b>{song.title}</b>
          {n === undefined && <small>{song.artist}</small>}
        </span>
        {n !== undefined && <time>{song.seconds ? music.clock(song.seconds) : ""}</time>}
      </button>
      {children ?? (
        <button type="button" className="app-ic" aria-label={`More for ${song.title}`} onClick={() => setMenu(true)}>
          <Ellipsis size={20} strokeWidth={2} />
        </button>
      )}
      {menu && <SongSheet chosen={{ song, ...more }} onClose={() => setMenu(false)} />}
    </div>
  );
});
export const GhostRow = () => (
  <div className="mu-r" aria-hidden>
    <span className="mu-hit">
      <span className="mu-cv" />
      <span className="app-ghost h-3.5 w-1/2" />
    </span>
  </div>
);

export function Actions({ onPlay, onMix, children }: { onPlay: () => void; onMix: () => void; children?: React.ReactNode }) {
  return (
    <div className="mu-act">
      <button type="button" className="mu-pill" data-main onClick={onPlay}>
        <Play size={18} fill="currentColor" strokeWidth={1.5} /> Play
      </button>
      <button type="button" className="mu-pill" onClick={onMix}>
        <Shuffle size={18} strokeWidth={2} /> Shuffle
      </button>
      {children}
    </div>
  );
}

/* ---------------- long lists ---------------- */

const HEAD = 42;
const AHEAD = 6;
const scrollerOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-mu-scroll]")!;

/**
 * Only what is on the screen is drawn, however long the list is. `cols` and `row` say how many stand side by side and
 * how high a line of them is, for a width. With letters, a strip at the side goes to each.
 */
export function Rows({ count, letters = [], heads, cols = () => 1, row, gap = 0, want, children, className = "" }: { count: number; letters?: [string, number][]; /** Letters stand between the lines too. */ heads?: boolean; cols?: (width: number) => number; row: (width: number, cols: number) => number; gap?: number; want?: (from: number, to: number) => void; children: (i: number) => React.ReactNode; className?: string }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);
  const [seen, setSeen] = React.useState<[number, number]>([0, 0]);
  const side = Math.max(1, cols(width));
  const high = row(width, side);
  const lines = Math.ceil(count / side);
  const marks = heads ? letters : [];
  const above = (line: number) => marks.reduce((n, [, at]) => n + (at <= line ? 1 : 0), 0);
  const top = (line: number) => line * high + above(line) * HEAD;
  const all = lines * high + marks.length * HEAD - (lines ? gap : 0);

  const look = React.useRef(() => {});
  React.useLayoutEffect(() => {
    look.current = () => {
      const el = box.current!;
      const scroller = scrollerOf(el);
      const y = scroller.getBoundingClientRect().top - el.getBoundingClientRect().top;
      // The heads make it a little less than this many lines; the lines ahead make up for them.
      const from = Math.max(0, Math.floor((y - marks.length * HEAD) / high) - AHEAD);
      const to = Math.min(lines, Math.ceil((y + scroller.clientHeight) / high) + AHEAD);
      const next: [number, number] = [Math.floor(from / 4) * 4, Math.min(lines, Math.ceil(to / 4) * 4)];
      setSeen((was) => (was[0] === next[0] && was[1] === next[1] ? was : next));
    };
    look.current();
  });
  React.useLayoutEffect(() => {
    const el = box.current!;
    const scroller = scrollerOf(el);
    const scroll = () => look.current();
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      look.current();
    });
    watch.observe(el);
    watch.observe(scroller);
    scroller.addEventListener("scroll", scroll, { passive: true });
    return () => {
      watch.disconnect();
      scroller.removeEventListener("scroll", scroll);
    };
  }, []);
  const [from, to] = [Math.min(seen[0], lines), Math.min(seen[1], lines)];
  React.useEffect(() => {
    if (to > from) want?.(from * side, Math.min(count, to * side));
  }, [from, to, side, count, want]);

  const go = (letter: number) => {
    const el = box.current!;
    const scroller = scrollerOf(el);
    const line = Math.floor(letter / side);
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + top(line) - (marks.length ? HEAD : 0) - parseFloat(getComputedStyle(scroller).scrollPaddingTop || "0");
  };
  const drawn: React.ReactNode[] = [];
  if (width)
    for (let line = from; line < to; line++) {
      const head = marks.find(([, at]) => at === line);
      if (head)
        drawn.push(
          <h3 key={`= ${head[0]}`} className="mu-let" style={{ top: top(line) - HEAD, height: HEAD }}>
            {head[0]}
          </h3>,
        );
      drawn.push(
        <div key={line} className="mu-line" data-line={line} style={{ top: top(line), height: high - gap, ...(side > 1 ? { gridTemplateColumns: `repeat(${side}, minmax(0, 1fr))` } : {}) }}>
          {Array.from({ length: Math.min(side, count - line * side) }, (_, i) => (
            <React.Fragment key={i}>{children(line * side + i)}</React.Fragment>
          ))}
        </div>,
      );
    }
  return (
    <div ref={box} className={`mu-rows ${className}`} data-letters={letters.length > 1 || undefined} style={{ height: Math.max(0, all) }}>
      {letters.length > 1 && <Letters letters={letters} go={go} />}
      {drawn}
    </div>
  );
}

const MOST = 27;
function Letters({ letters, go }: { letters: [string, number][]; go: (at: number) => void }) {
  const last = React.useRef(-1);
  const from = React.useRef(0);
  const shown = letters.length <= MOST ? letters : Array.from({ length: MOST }, (_, i) => letters[Math.round((i * (letters.length - 1)) / (MOST - 1))]!);
  const to = (e: React.PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(shown.length - 1, Math.floor(((e.clientY - r.top) / r.height) * shown.length)));
    if (i === last.current) return;
    last.current = i;
    go(shown[i]![1]);
    // The list goes up below the bar, and would take the letters along from under the finger.
    const el = e.currentTarget;
    el.style.transform = "";
    el.style.transform = `translateY(${from.current - el.getBoundingClientRect().top}px)`;
  };
  const rest = (e: React.PointerEvent<HTMLElement>) => {
    const el = e.currentTarget;
    const { transform } = el.style;
    el.style.transform = "";
    if (transform) el.animate([{ transform }, { transform: "none" }], { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  };
  // For a finger or the mouse. With a keyboard or a screen reader the search is the quicker way.
  return (
    <div className="mu-az" aria-hidden>
      <div
        data-no-swipe
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          last.current = -1;
          from.current = e.currentTarget.getBoundingClientRect().top;
          to(e);
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && to(e)}
        onLostPointerCapture={rest}
      >
        {shown.map(([l]) => (
          <span key={l}>{l}</span>
        ))}
      </div>
    </div>
  );
}

const wallCols = (w: number) => (w < 560 ? 2 : Math.floor((w + 20) / 176));
const wallRow = (w: number, n: number) => (w - (n - 1) * (n > 2 ? 20 : 16)) / n + 52 + 22;
/** A wall of covers. */
export function Wall<T>({ list, letters, children }: { list: Long<T>; letters?: boolean; children: (item: T) => React.ReactNode }) {
  return (
    <Rows count={list.total ?? 0} letters={letters ? list.letters : []} cols={wallCols} row={wallRow} gap={22} want={list.want} className="mu-wall">
      {(i) => {
        const item = list.at(i);
        return item ? children(item) : <GhostCard />;
      }}
    </Rows>
  );
}
