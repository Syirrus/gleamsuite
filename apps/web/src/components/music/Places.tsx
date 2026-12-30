"use client";
import * as React from "react";
import { ArrowUpDown, Disc3, Ellipsis, Folder, GripVertical, ListEnd, ListPlus, ListStart, MicVocal, PencilLine, RefreshCw, Search, Settings2, Tags, Trash2 } from "lucide-react";
import { music } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { dropPlaylist, get, moveIn, newPlaylist, renamePlaylist, takeOut, takeState, useChanges, useLong, useMusicState, usePlaylists, type Home } from "@/lib/music/library";
import { add, mixThese, MUSIC_API, playRun, playThese, type From } from "@/lib/music/player";
import { useApp } from "@/components/app/context";
import { FindBox } from "@/components/app/FindBox";
import { letGo, useKept } from "@/components/app/kept";
import { Failed, ListGhost, ScreenBar } from "@/components/app/parts";
import { Sheet } from "@/components/app/Sheet";
import { Actions, AlbumCard, Cover, GhostRow, Mosaic, PlaylistCard, Rows, SongRow, Wall, useOpen } from "./bits";
import { NameField, Option, PutInto } from "./sheets";
import { Sortable } from "./Sortable";
import { Finds, Match, TagSettings } from "./Tags";
import { NoteSettings, WordSettings } from "./Words";
import "./music.css";

/* The places in Music. They are the same on a phone, where each is a screen, and on a computer, where each is a page. */

export function MusicPlace({ path }: { path: string }) {
  const [what, id] = path.split("/");
  switch (what) {
    case "album":
      return id ? <AlbumPlace id={id} /> : <Start />;
    case "artist":
      return id ? <ArtistPlace id={id} /> : <Start />;
    case "genre":
      return id ? <GenrePlace id={id} /> : <Start />;
    case "playlist":
      return id ? <PlaylistPlace id={id} /> : <Start />;
    case "search":
      return <SearchPlace />;
    case "settings":
      return <SettingsPlace />;
    case "tags":
      return <TagsPlace />;
    default:
      return <Start />;
  }
}

/** How far down each was, for the way back on a computer: there only one of them is there at a time. */
const downs = new Map<string, number>();
function Page({ name, tint, children }: { name: string; tint?: string | null; children: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  const [part, setPart] = React.useState(0);
  React.useLayoutEffect(() => {
    if (!tint) return;
    const look = () => setPart(music.wash(tint, document.documentElement.classList.contains("dark"), 42));
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, [tint]);
  React.useLayoutEffect(() => {
    const el = box.current!;
    el.scrollTop = downs.get(name) ?? 0;
    return () => void downs.set(name, el.scrollTop);
  }, [name]);
  return (
    <div ref={box} className="app-scroll mu-page" data-mu-scroll data-tint={part ? "" : undefined} style={part ? ({ "--glow": `color-mix(in srgb, ${tint} ${part}%, var(--bg))` } as React.CSSProperties) : undefined}>
      {children}
    </div>
  );
}

/** What was there last is shown at once; new music and changed playlists bring it up to date. */
function useThing<T>(key: string, path: string) {
  const got = useKept(`music:${key}`, () => get<T>(path));
  useChanges(got.reload);
  return got;
}
const run = (toast: ReturnType<typeof useToast>, what: Promise<unknown>) => void what.catch((err) => toast(errorMessage(err), "error"));

/* ---------------- listen, and the library ---------------- */

const TABS = ["albums", "artists", "songs", "genres", "playlists"] as const;
const TAB = { albums: "Albums", artists: "Artists", songs: "Songs", genres: "Genres", playlists: "Playlists" };
const SORTS = { name: "By name", artist: "By artist", new: "Newest first" } as const;
type Sort = keyof typeof SORTS;
/** Where someone was, for as long as the page is open. */
const seat: { library: boolean; tab: (typeof TABS)[number]; sort: Sort } = { library: false, tab: "albums", sort: "name" };

function Start() {
  const open = useOpen();
  const { desk } = useApp();
  const [at, setAt] = React.useState(() => ({ ...seat }));
  const go = (to: Partial<typeof seat>) => {
    Object.assign(seat, to);
    setAt({ ...seat });
  };
  return (
    <>
      <ScreenBar
        title=""
        root
        middle={
          <div className="mu-seg" role="radiogroup" aria-label="Music">
            <button type="button" role="radio" aria-checked={!at.library} onClick={() => go({ library: false })}>
              Listen
            </button>
            <button type="button" role="radio" aria-checked={at.library} onClick={() => go({ library: true })}>
              Library
            </button>
          </div>
        }
      >
        <button type="button" className="app-ic" aria-label="Search your music" onClick={() => open("search")}>
          <Search size={21} strokeWidth={1.9} />
        </button>
      </ScreenBar>
      {at.library ? <Library key={at.tab} at={at} go={go} /> : <Listen onAll={() => go({ library: true, tab: "albums" })} desk={!!desk} />}
    </>
  );
}

const TROUBLE = {
  missing: "The folder with your music is not there. Check that it is connected to the Music container as /music.",
  closed: "The folder with your music is there, but Music may not read it. Give its container a group that may: the README of the addon says how.",
  empty: "There is no music in the folder yet.",
  broken: "Reading your music went wrong. The log of the Music container says why.",
};
/** What stands in the way, or how far it has read. */
function Reading({ state }: { state: music.MusicState }) {
  const { looking, trouble, songs } = state;
  if (looking) {
    const part = looking.total ? looking.done / looking.total : 0;
    const words = looking.step === "files" ? `Looking through the folder: ${looking.done.toLocaleString("en")} files so far` : looking.step === "songs" ? `Reading ${looking.done.toLocaleString("en")} of ${music.many(looking.total, "song")}` : `Getting covers ready: ${looking.done.toLocaleString("en")} of ${looking.total.toLocaleString("en")}`;
    return (
      <div className="mu-note" role="status">
        <p>{words}</p>
        <u>
          <i style={{ transform: `scaleX(${part})` }} />
        </u>
        {!songs && <small>What is found shows up here meanwhile. The first time takes a while with a lot of music.</small>}
      </div>
    );
  }
  if (!trouble) return null;
  return (
    <div className="mu-note" role="status">
      <p>{TROUBLE[trouble]}</p>
      {songs > 0 && <small>What was found before is still listed.</small>}
    </div>
  );
}

function Listen({ onAll, desk }: { onAll: () => void; desk: boolean }) {
  const open = useOpen();
  const { data, error, reload } = useThing<Home>("home", "/home");
  const { state: latest } = useMusicState();
  React.useEffect(() => void (data && takeState(data.state)), [data]);
  const state = latest ?? data?.state;
  return (
    <Page name="listen">
      {!data ? (
        error ? <Failed what="Your music" again={reload} /> : <ListGhost />
      ) : (
        <div className="mu-new">
          {state && <Reading state={state} />}
          {data.recent.length > 0 && (
            <>
              <h2 className="mu-sect">Keep listening</h2>
              <div className="mu-rail">{data.recent.map((r) => (r.kind === "album" ? <AlbumCard key={r.album.id} album={r.album} big={!desk} /> : <PlaylistCard key={r.playlist.id} list={r.playlist} />))}</div>
            </>
          )}
          {data.fresh.length > 0 && (
            <>
              <div className="mu-sect">
                <h2>Just added</h2>
                <button type="button" className="mu-link" onClick={onAll}>
                  All {music.many(state?.albums ?? data.fresh.length, "album")}
                </button>
              </div>
              <div className="mu-wall mu-plain">
                {data.fresh.map((a) => (
                  <AlbumCard key={a.id} album={a} />
                ))}
              </div>
            </>
          )}
          <button type="button" className="mu-link mu-foot" onClick={() => open("settings")}>
            <Settings2 size={18} strokeWidth={1.9} /> Music settings
          </button>
        </div>
      )}
    </Page>
  );
}

function Library({ at, go }: { at: typeof seat; go: (to: Partial<typeof seat>) => void }) {
  return (
    <Page name={`library ${at.tab} ${at.tab === "albums" ? at.sort : ""}`}>
      <div className="mu-chips" role="tablist" aria-label="Library">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={t === at.tab} onClick={() => go({ tab: t })}>
            {TAB[t]}
          </button>
        ))}
      </div>
      {at.tab === "albums" ? <Albums sort={at.sort} onSort={(sort) => go({ sort })} /> : at.tab === "artists" ? <Artists /> : at.tab === "songs" ? <Songs /> : at.tab === "genres" ? <Genres /> : <Playlists />}
    </Page>
  );
}

/** While a long list has not come yet, or cannot. */
function Waits({ list, what }: { list: { total: number | null; error: string | null; again: () => void }; what: string }) {
  if (list.total === null) return list.error ? <Failed what={what} again={list.again} /> : <ListGhost />;
  return list.total ? null : <p className="mu-none">Nothing here yet.</p>;
}

function Albums({ sort, onSort }: { sort: Sort; onSort: (to: Sort) => void }) {
  const list = useLong<music.Album>(`/albums?sort=${sort}`);
  const all = Object.keys(SORTS) as Sort[];
  return (
    <>
      <div className="mu-sect mu-small">
        <small>{list.total ? music.many(list.total, "album") : ""}</small>
        <button type="button" className="mu-link" onClick={() => onSort(all[(all.indexOf(sort) + 1) % all.length]!)} aria-label={`Sorted ${SORTS[sort].toLowerCase()}. Change it`}>
          <ArrowUpDown size={16} strokeWidth={2} /> {SORTS[sort]}
        </button>
      </div>
      <Waits list={list} what="Your albums" />
      <Wall key={sort} list={list} letters={sort !== "new"}>
        {(a) => <AlbumCard album={a} />}
      </Wall>
    </>
  );
}

const LINE = 60;
function Artists() {
  const open = useOpen();
  const list = useLong<music.Artist>("/artists");
  return (
    <>
      <Waits list={list} what="Your artists" />
      <Rows count={list.total ?? 0} letters={list.letters} heads row={() => LINE} want={list.want} className="mu-list">
        {(i) => {
          const a = list.at(i);
          return a ? <ArtistRow artist={a} about={music.many(a.albums, "album")} onClick={() => open(`artist/${a.id}`)} /> : <GhostRow />;
        }}
      </Rows>
    </>
  );
}
function ArtistRow({ artist, about, onClick }: { artist: music.Artist; about: string; onClick: () => void }) {
  return (
    <div className="mu-r">
      <button type="button" className="mu-hit" onClick={onClick}>
        <Cover id={artist.cover} size="s" className="mu-round" />
        <span className="mu-t">
          <b>{artist.name}</b>
          <small>{about}</small>
        </span>
      </button>
    </div>
  );
}

function Songs() {
  const list = useLong<music.Song>("/songs");
  return (
    <>
      <Waits list={list} what="Your songs" />
      {!!list.total && <Actions onPlay={() => void playRun({ of: "songs" }, list.at(0) ? { first: list.at(0)! } : {})} onMix={() => void playRun({ of: "songs", mix: true })} />}
      <Rows count={list.total ?? 0} letters={list.letters} heads row={() => LINE} want={list.want} className="mu-list">
        {(i) => {
          const s = list.at(i);
          return s ? <SongRow song={s} onPlay={() => void playRun({ of: "songs", from: i }, { first: s })} /> : <GhostRow />;
        }}
      </Rows>
    </>
  );
}

function Genres() {
  const open = useOpen();
  const { data, error, reload } = useThing<{ genres: music.Genre[] }>("genres", "/genres");
  if (!data) return error ? <Failed what="Your genres" again={reload} /> : <ListGhost />;
  if (!data.genres.length) return <p className="mu-none">None of your songs says which genre it is.</p>;
  return (
    <div className="mu-gen">
      {data.genres.map((g) => (
        <button key={g.id} type="button" style={g.tint ? ({ "--c": g.tint } as React.CSSProperties) : undefined} onClick={() => open(`genre/${g.id}`)}>
          <b>{g.name}</b>
          <small>{music.many(g.albums, "album")}</small>
          <Cover id={g.cover} tint={g.tint} size="s" />
        </button>
      ))}
    </div>
  );
}

function Playlists() {
  const open = useOpen();
  const toast = useToast();
  const { lists, error, load } = usePlaylists();
  const [making, setMaking] = React.useState(false);
  if (!lists) return error ? <Failed what="Your playlists" again={() => void load()} /> : <ListGhost />;
  return (
    <>
      <div className="mu-sect mu-small">
        <small>{lists.length ? music.many(lists.length, "playlist") : ""}</small>
        <button type="button" className="mu-link" onClick={() => setMaking(true)}>
          New playlist
        </button>
      </div>
      {lists.length ? (
        <div className="mu-wall mu-plain">
          {lists.map((l) => (
            <PlaylistCard key={l.id} list={l} />
          ))}
        </div>
      ) : (
        <p className="mu-none">A playlist is yours alone, and is kept in GleamSuite. Your music files stay as they are.</p>
      )}
      {making && (
        <Sheet mid label="New playlist" onClose={() => setMaking(false)}>
          {(close) => (
            <>
              <h2>New playlist</h2>
              <NameField
                label="Name"
                action="Create"
                busy={false}
                onName={(name) =>
                  run(
                    toast,
                    newPlaylist(name).then((l) => {
                      close();
                      open(`playlist/${l.id}`);
                    }),
                  )
                }
              />
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

/* ---------------- one album, artist, genre, playlist ---------------- */

/** What someone opened may have gone meanwhile. */
const Gone = ({ error, what, again }: { error: unknown; what: string; again: () => void }) => ((error as { status?: number }).status === 404 ? <p className="mu-none" style={{ paddingTop: 80 }}>{what} is not there any more.</p> : <Failed what={what} again={again} />);
const Dots = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button type="button" className="app-ic" aria-label={label} onClick={onClick}>
    <Ellipsis size={22} strokeWidth={2} />
  </button>
);

/** The album is in the folder more than once: which copy is to be heard. */
function Copies({ album, copies, on, done }: { album: string; copies: music.Copy[]; on: string | null; done: () => unknown }) {
  const toast = useToast();
  // Shown as chosen at once; the songs of it follow.
  const [want, setWant] = React.useState<string | null>(null);
  React.useEffect(() => setWant(null), [on]);
  const choose = async (copy: string) => {
    if (copy === (want ?? on)) return;
    setWant(copy);
    try {
      await api(`${MUSIC_API}/albums/${album}/copy`, { method: "PUT", body: { copy } });
      await done();
    } catch (err) {
      setWant(null);
      toast(errorMessage(err), "error");
    }
  };
  return (
    <div className="mu-copies" role="radiogroup" aria-label={`${copies.length} copies of this album`}>
      {copies.map((c) => {
        const [, name = c.format, rest = ""] = /^(\S+?),?(?: (.*))?$/.exec(c.format) ?? [];
        return (
          <button key={c.id} type="button" role="radio" aria-checked={c.id === (want ?? on)} onClick={() => void choose(c.id)}>
            <b>{name}{c.format === copies[0]!.format && c.format !== copies.at(-1)!.format && <i>Best</i>}</b>
            <small>{c.folder ?? rest}</small>
          </button>
        );
      })}
    </div>
  );
}

function AlbumPlace({ id }: { id: string }) {
  const { user } = useApp();
  const [match, setMatch] = React.useState(false);
  const open = useOpen();
  const { data, error, reload } = useThing<music.OneAlbum>(`album:${id}`, `/albums/${id}`);
  const [menu, setMenu] = React.useState<"menu" | "put" | null>(null);
  const from: From = { kind: "album", id };
  const a = data?.album;
  const discs = new Set(data?.songs.map((s) => s.disc)).size > 1;
  const formats = [...new Set(data?.songs.map((s) => s.format))];
  return (
    <>
      <ScreenBar big={a?.title ?? "Album"}>{a && <Dots label={`More for ${a.title}`} onClick={() => setMenu("menu")} />}</ScreenBar>
      <Page name={`album ${id}`} tint={a?.tint}>
        {!data || !a ? (
          error ? <Gone error={error} what="This album" again={reload} /> : <ListGhost />
        ) : (
          <div className="mu-new">
            <div className="mu-top">
              <Cover id={a.cover} tint={a.tint} size="l" />
              <div>
                <h1 className="app-big">{a.title}</h1>
                <p>
                  <button type="button" onClick={() => open(`artist/${a.artistId}`)}>
                    {a.artist}
                  </button>
                </p>
                <p>{[a.year, music.lasting(a.seconds), formats.length === 1 ? formats[0] : null].filter(Boolean).join(", ")}</p>
              </div>
              <Actions onPlay={() => playThese(data.songs, 0, from)} onMix={() => mixThese(data.songs, from)} />
            </div>
            {data.copies?.length > 1 && <Copies album={id} copies={data.copies} on={data.copy} done={reload} />}
            <div className="mu-list">
              {data.songs.map((s, i) => (
                <React.Fragment key={s.id}>
                  {discs && s.disc !== data.songs[i - 1]?.disc && <h3 className="mu-let mu-disc">Disc {s.disc ?? 1}</h3>}
                  <SongRow song={s} n={s.track ?? i + 1} onPlay={() => playThese(data.songs, i, from)} />
                </React.Fragment>
              ))}
            </div>
            {data.more.length > 0 && (
              <>
                <h2 className="mu-sect">{a.genre ? `More ${a.genre}` : "More like this"}</h2>
                <div className="mu-wall mu-plain">
                  {data.more.map((m) => (
                    <AlbumCard key={m.id} album={m} />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </Page>
      {menu && a && (
        <Sheet mid label={a.title} onClose={() => setMenu(null)}>
          {(close) =>
            menu === "put" ? (
              <PutInto songs={data.songs.map((s) => s.id)} close={close} />
            ) : (
              <>
                <h2>{a.title}</h2>
                <Option icon={ListStart} onClick={() => (add(data.songs, "next"), close())}>
                  Play next
                </Option>
                <Option icon={ListEnd} onClick={() => (add(data.songs, "last"), close())}>
                  Add to the queue
                </Option>
                <Option icon={ListPlus} onClick={() => setMenu("put")}>
                  Add to a playlist
                </Option>
                <Option
                  icon={MicVocal}
                  onClick={() => {
                    close();
                    open(`artist/${a.artistId}`);
                  }}
                >
                  Go to the artist
                </Option>
                {user.isAdmin && (
                  <Option
                    icon={Tags}
                    onClick={() => {
                      close();
                      setMatch(true);
                    }}
                  >
                    Cover and tags
                  </Option>
                )}
              </>
            )
          }
        </Sheet>
      )}
      {match && <Match album={id} onClose={() => setMatch(false)} onDone={(now) => (now === id ? reload() : open(`album/${now}`))} />}
    </>
  );
}

function ArtistPlace({ id }: { id: string }) {
  const { data, error, reload } = useThing<{ artist: music.Artist; albums: music.Album[]; songs: music.Song[] }>(`artist:${id}`, `/artists/${id}`);
  const a = data?.artist;
  const all = { of: "artist", id } as const;
  return (
    <>
      <ScreenBar big={a?.name ?? "Artist"} />
      <Page name={`artist ${id}`}>
        {!data || !a ? (
          error ? <Gone error={error} what="This artist" again={reload} /> : <ListGhost />
        ) : (
          <div className="mu-new">
            <div className="mu-top mu-artist">
              <Cover id={a.cover} size="m" className="mu-round" />
              <div>
                <h1 className="app-big">{a.name}</h1>
                <p>{[a.albums ? music.many(a.albums, "album") : null, music.many(a.songs, "song")].filter(Boolean).join(", ")}</p>
              </div>
              <Actions onPlay={() => void playRun(all)} onMix={() => void playRun({ ...all, mix: true })} />
            </div>
            {data.albums.length > 0 && (
              <>
                <h2 className="mu-sect">Albums</h2>
                <div className="mu-wall mu-plain">
                  {data.albums.map((m) => (
                    <AlbumCard key={m.id} album={m} year />
                  ))}
                </div>
              </>
            )}
            {data.songs.length > 0 && (
              <>
                <h2 className="mu-sect">Songs</h2>
                <Rows count={data.songs.length} row={() => LINE} className="mu-list">
                  {(i) => <SongRow song={data.songs[i]!} onPlay={() => playThese(data.songs, i)} />}
                </Rows>
              </>
            )}
          </div>
        )}
      </Page>
    </>
  );
}

function GenrePlace({ id }: { id: string }) {
  const { data, error, reload } = useThing<{ genre: music.Genre }>(`genre:${id}`, `/genres/${id}`);
  const list = useLong<music.Album>(`/albums?sort=name&genre=${id}`);
  const all = { of: "genre", id } as const;
  return (
    <>
      <ScreenBar big={data?.genre.name ?? "Genre"} />
      <Page name={`genre ${id}`}>
        {!data ? (
          error ? <Gone error={error} what="This genre" again={reload} /> : <ListGhost />
        ) : (
          <>
            <h1 className="app-big mu-title">{data.genre.name}</h1>
            <Actions onPlay={() => void playRun(all)} onMix={() => void playRun({ ...all, mix: true })} />
            <Waits list={list} what="These albums" />
            <Wall list={list}>{(a) => <AlbumCard album={a} />}</Wall>
          </>
        )}
      </Page>
    </>
  );
}

function PlaylistPlace({ id }: { id: string }) {
  const { back } = useApp();
  const toast = useToast();
  const { data, error, reload } = useThing<{ playlist: music.Playlist; songs: music.ListedSong[] }>(`playlist:${id}`, `/playlists/${id}`);
  const [menu, setMenu] = React.useState<"menu" | "name" | "drop" | null>(null);
  const [moving, setMoving] = React.useState(false);
  /** Moved here already, while the server still hears of it. */
  const [mine, setMine] = React.useState<{ of: typeof data; songs: music.ListedSong[] } | null>(null);
  const songs = (mine && mine.of === data ? mine.songs : data?.songs) ?? [];
  const p = data?.playlist;
  const from: From = { kind: "playlist", id };
  const seconds = songs.reduce((n, s) => n + s.seconds, 0);
  const row = (i: number, grip?: React.ReactNode) => {
    const s = songs[i]!;
    return (
      <SongRow song={s} onPlay={() => playThese(songs, i, from)} more={{ onTakeOut: () => run(toast, takeOut(id, s.at, s.id)) }}>
        {grip}
      </SongRow>
    );
  };
  return (
    <>
      <ScreenBar big={p?.name ?? "Playlist"}>
        {p &&
          (moving ? (
            <button type="button" className="app-ic mu-done" onClick={() => setMoving(false)}>
              Done
            </button>
          ) : (
            <Dots label={`More for ${p.name}`} onClick={() => setMenu("menu")} />
          ))}
      </ScreenBar>
      <Page name={`playlist ${id}`} tint={p?.tint}>
        {!data || !p ? (
          error ? <Gone error={error} what="This playlist" again={reload} /> : <ListGhost />
        ) : (
          <div className="mu-new">
            <div className="mu-top">
              <Mosaic covers={p.covers} tint={p.tint} size="m" />
              <div>
                <h1 className="app-big">{p.name}</h1>
                <p>{songs.length ? `${music.many(songs.length, "song")}, ${music.lasting(seconds)}` : "Empty so far"}</p>
              </div>
              {songs.length > 0 && <Actions onPlay={() => playThese(songs, 0, from)} onMix={() => mixThese(songs, from)} />}
            </div>
            {!songs.length && <p className="mu-none">Tap the dots next to a song, then “Add to a playlist”.</p>}
            {moving ? (
              <Sortable
                count={songs.length}
                row={LINE}
                onMove={(a, b) => {
                  const [s, to] = [songs[a]!, songs[b]!];
                  // Each keeps its place number until the server has them in order again.
                  const next = music.movedTo(songs, 0, a, b).songs;
                  setMine({ of: data, songs: next });
                  run(toast, moveIn(id, s.at, s.id, to.at).finally(reload));
                }}
              >
                {(i, grip) => row(i, grip)}
              </Sortable>
            ) : (
              <Rows count={songs.length} row={() => LINE} className="mu-list">
                {(i) => row(i)}
              </Rows>
            )}
          </div>
        )}
      </Page>
      {menu && p && (
        <Sheet mid label={p.name} onClose={() => setMenu(null)}>
          {(close) =>
            menu === "name" ? (
              <>
                <h2>Rename the playlist</h2>
                <NameField label="Name" action="Save" start={p.name} busy={false} onName={(name) => run(toast, renamePlaylist(id, name).then(close))} />
              </>
            ) : menu === "drop" ? (
              <>
                <h2>Delete “{p.name}”?</h2>
                <p className="px-1.5 pb-5 text-muted">The songs stay in your library.</p>
                <button
                  type="button"
                  className="app-btn"
                  data-bad
                  data-wide
                  onClick={() =>
                    run(
                      toast,
                      dropPlaylist(id).then(() => {
                        letGo(`music:playlist:${id}`);
                        letGo("music:home");
                        close();
                        back();
                      }),
                    )
                  }
                >
                  Delete the playlist
                </button>
              </>
            ) : (
              <>
                <h2>{p.name}</h2>
                <Option icon={PencilLine} onClick={() => setMenu("name")}>
                  Rename
                </Option>
                {songs.length > 1 && (
                  <Option
                    icon={GripVertical}
                    onClick={() => {
                      setMoving(true);
                      close();
                    }}
                  >
                    Change the order
                  </Option>
                )}
                <Option icon={Trash2} bad onClick={() => setMenu("drop")}>
                  Delete
                </Option>
              </>
            )
          }
        </Sheet>
      )}
    </>
  );
}

/* ---------------- search and settings ---------------- */

let sought = "";
function SearchPlace() {
  const open = useOpen();
  const { desk } = useApp();
  const [q, setQ] = React.useState(sought);
  const [found, setFound] = React.useState<{ q: string; artists: music.Artist[]; albums: music.Album[]; songs: music.Song[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const words = q.trim();
  React.useEffect(() => {
    sought = q;
    if (!words) return;
    let live = true;
    const t = setTimeout(() => {
      get<Omit<NonNullable<typeof found>, "q">>(`/search?q=${encodeURIComponent(words)}`).then(
        (r) => live && (setFound({ q: words, ...r }), setError(null)),
        (err) => live && setError(errorMessage(err)),
      );
    }, 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, words]);
  const box = React.useRef<HTMLDivElement>(null);
  // On a phone the keyboard comes only with a tap.
  React.useEffect(() => {
    if (desk) box.current?.querySelector("input")?.focus();
  }, [desk]);
  const none = found && !found.artists.length && !found.albums.length && !found.songs.length;
  return (
    <>
      <ScreenBar title="Search" />
      <Page name="search">
        <div ref={box}>
          <FindBox value={q} onChange={setQ} placeholder="Albums, artists, songs" label="Search your music" style={{ margin: "4px 0 14px" }} />
        </div>
        {!words ? (
          <>
            <h2 className="mu-sect">Genres</h2>
            <Genres />
          </>
        ) : error ? (
          <p className="mu-none">{error}</p>
        ) : !found ? (
          <ListGhost />
        ) : none ? (
          <p className="mu-none">Nothing in your music matches “{found.q}”.</p>
        ) : (
          <>
            {found.artists.map((a) => (
              <ArtistRow key={a.id} artist={a} about="Artist" onClick={() => open(`artist/${a.id}`)} />
            ))}
            {found.albums.length > 0 && (
              <>
                <h2 className="mu-sect">Albums</h2>
                <div className="mu-wall mu-plain">
                  {found.albums.map((a) => (
                    <AlbumCard key={a.id} album={a} />
                  ))}
                </div>
              </>
            )}
            {found.songs.length > 0 && (
              <>
                <h2 className="mu-sect">Songs</h2>
                <div className="mu-list">
                  {found.songs.map((s, i) => (
                    <SongRow key={s.id} song={s} onPlay={() => playThese(found.songs, i)} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </Page>
    </>
  );
}

function TagsPlace() {
  const { user } = useApp();
  return (
    <>
      <ScreenBar big="Covers and tags" />
      <Page name="tags">
        <h1 className="app-big mu-title">Covers and tags</h1>
        {user.isAdmin ? <Finds /> : <p className="mu-none">Only admins of this workspace can do that.</p>}
      </Page>
    </>
  );
}

function SettingsPlace() {
  const { user } = useApp();
  const toast = useToast();
  const { state, error, look } = useMusicState();
  const [busy, setBusy] = React.useState(false);
  const last = state?.last;
  return (
    <>
      <ScreenBar big="Music settings" />
      <Page name="settings">
        <h1 className="app-big mu-title">Music settings</h1>
        {!state ? (
          error ? <p className="mu-none">{error}</p> : <ListGhost />
        ) : (
          <>
            <Reading state={state} />
            <div className="app-group mu-set">
              <div className="app-row" style={{ background: "none" }}>
                <Folder size={23} strokeWidth={1.75} className="shrink-0" />
                <span>
                  Your music
                  <small style={{ whiteSpace: "normal" }}>
                    {music.many(state.songs, "song")}, {music.many(state.albums, "album")}, {music.many(state.artists, "artist")}. The folder can only be read: your files are never changed.
                  </small>
                </span>
              </div>
              <button
                type="button"
                className="app-row"
                disabled={busy || !!state.looking}
                onClick={() => {
                  setBusy(true);
                  look().catch((err) => toast(errorMessage(err), "error")).finally(() => setBusy(false));
                }}
              >
                <RefreshCw size={22} strokeWidth={1.75} className="shrink-0" />
                <span>
                  Look for new music
                  <small style={{ whiteSpace: "normal" }}>{last ? `Last looked ${new Date(last.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. ` : ""}Also happens by itself every six hours.</small>
                </span>
              </button>
              {!!last && last.others + last.closed > 0 && (
                <div className="app-row" style={{ background: "none" }}>
                  <Disc3 size={23} strokeWidth={1.75} className="shrink-0" />
                  <span>
                    {music.many(last.others + last.closed, "file")} left out
                    <small style={{ whiteSpace: "normal" }}>{[last.others ? `${last.others.toLocaleString("en")} are of a kind that browsers do not play` : "", last.closed ? `${last.closed.toLocaleString("en")} may not be opened by the addon` : ""].filter(Boolean).join(", ")}.</small>
                  </span>
                </div>
              )}
            </div>
            {user.isAdmin && <TagSettings />}
            {user.isAdmin && <WordSettings />}
            {user.isAdmin && <NoteSettings />}
          </>
        )}
      </Page>
    </>
  );
}
