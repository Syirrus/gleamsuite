"use client";
import * as React from "react";
import { ArrowRight, Check, ChevronDown, ChevronRight, ImageOff, ListChecks, Search, Sparkles, Undo2 } from "lucide-react";
import { music, musicTags as tags } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { answer, choicesFor, choose, findsOf, pictureUrl, switchTags, undoAll, useTagState } from "@/lib/music/tags";
import { ListGhost } from "@/components/app/parts";
import { Switch } from "@/components/app/PlusSheet";
import { Sheet } from "@/components/app/Sheet";
import { Cover, useOpen } from "./bits";

/* Missing covers and tags: the switch for it, what was found, and choosing by hand. See docs/design/music.md. */

const albums = (n: number) => music.many(n, "album");

/** In the settings of Music, for admins. */
export function TagSettings() {
  const toast = useToast();
  const open = useOpen();
  const { state, error } = useTagState();
  const [busy, setBusy] = React.useState(false);
  const [sure, setSure] = React.useState(false);
  if (!state) return error ? <p className="mu-none">{error}</p> : null;
  const run = (what: Promise<unknown>) => {
    setBusy(true);
    what.catch((err) => toast(errorMessage(err), "error")).finally(() => setBusy(false));
  };
  const { on, waits, filled, missed } = state;
  return (
    <>
      <h2 className="mu-sect">Covers and tags</h2>
      {on && (state.busy || state.trouble) && (
        <div className="mu-note mu-set-note" role="status">
          <p>{state.busy ? `Looking up ${(state.done + 1).toLocaleString("en")} of ${albums(state.total)}` : state.trouble}</p>
          {state.busy && (
            <>
              <u>
                <i style={{ transform: `scaleX(${state.done / Math.max(1, state.total)})` }} />
              </u>
              <small>It takes a few seconds for each album and goes on by itself. What is found shows up in between.</small>
            </>
          )}
        </div>
      )}
      <div className="app-group mu-set">
        <Switch
          on={on}
          disabled={busy}
          onChange={(next) => run(switchTags(next))}
          icon={<Sparkles size={22} strokeWidth={1.75} className="shrink-0" />}
          label="Look up what is missing"
          about="Fills in covers, years, genres and names from MusicBrainz and the Cover Art Archive. They see the names of albums and artists, or of the folder when the tags name none. Never your music, or who listens."
        />
        {(waits > 0 || filled > 0 || missed > 0) && (
          <button type="button" className="app-row" onClick={() => open("tags")}>
            <ListChecks size={22} strokeWidth={1.75} className="shrink-0" />
            <span>
              {waits ? `${albums(waits)} to look through` : `${albums(filled)} filled in`}
              <small style={{ whiteSpace: "normal" }}>{[waits && filled ? `${albums(filled)} filled in` : "", missed ? `${albums(missed)} not found` : ""].filter(Boolean).join(", ") || "Nothing waits for you"}</small>
            </span>
            <ChevronRight size={20} className="shrink-0 text-muted" />
          </button>
        )}
        {filled > 0 && (
          <button type="button" className="app-row" disabled={busy} onClick={() => setSure(true)}>
            <Undo2 size={22} strokeWidth={1.75} className="shrink-0" />
            <span>
              Take everything back
              <small style={{ whiteSpace: "normal" }}>All is shown as your files have it</small>
            </span>
          </button>
        )}
      </div>
      <p className="app-hint mu-hint">Only what is beyond doubt and was missing is filled in by itself. Your files stay as they are: this is kept in GleamSuite, so other players do not see it.</p>
      {sure && (
        <Sheet mid label="Take everything back" onClose={() => setSure(false)}>
          {(close) => (
            <>
              <h2>Take everything back?</h2>
              <p className="mu-say">Covers and tags of {albums(filled)} go back to what your files say, also those you chose yourself. Looking up is switched off.</p>
              <div className="mu-two">
                <button type="button" className="app-btn" onClick={close}>
                  Cancel
                </button>
                <button type="button" className="app-btn" data-bad="" onClick={() => (run(undoAll()), close())}>
                  Take back
                </button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

/* ---------------- what was found ---------------- */

const KINDS: [tags.FindState, string][] = [
  ["waits", "To look at"],
  ["in", "Filled in"],
  ["none", "Not found"],
];
const NOTHING: Record<tags.FindState, string> = { waits: "Nothing waits for you.", in: "Nothing was filled in yet.", none: "Everything that was looked up was found." };

export function Finds() {
  const { state } = useTagState();
  const [kind, setKind] = React.useState<tags.FindState | null>(null);
  const shown = kind ?? (state?.waits || !state?.filled ? "waits" : "in");
  const count = state && { waits: state.waits, in: state.filled, none: state.missed };
  return (
    <>
      <div className="mu-seg mu-kinds" role="radiogroup" aria-label="Show">
        {KINDS.map(([k, name]) => (
          <button key={k} type="button" role="radio" aria-checked={shown === k} onClick={() => setKind(k)}>
            {name}
            {!!count?.[k] && <small>{count[k].toLocaleString("en")}</small>}
          </button>
        ))}
      </div>
      {state && <List key={shown} kind={shown} count={count![shown]} />}
    </>
  );
}

function List({ kind, count }: { kind: tags.FindState; count: number }) {
  const toast = useToast();
  const [finds, setFinds] = React.useState<tags.TagFind[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [match, setMatch] = React.useState<string | null>(null);
  const answered = React.useRef(new Set<string>());
  const load = React.useCallback(
    async (from: number) => {
      try {
        const got = await findsOf(kind, from);
        const next = got.finds.filter((f) => !answered.current.has(f.id));
        setTotal(got.total);
        setFinds((was) => (from && was ? [...was, ...next.filter((f) => !was.some((w) => w.id === f.id))] : next));
      } catch (err) {
        toast(errorMessage(err), "error");
        setFinds((was) => was ?? []);
      }
    },
    [kind, toast],
  );
  // More was found, or a choice was made elsewhere. What stands there while someone reads it does not move.
  const few = (finds?.length ?? 0) < 6;
  React.useEffect(() => {
    if (few) void load(0);
  }, [load, count, few]);
  const say = async (f: tags.TagFind, what: "yes" | "no" | "undo") => {
    answered.current.add(f.id);
    setFinds((was) => was!.filter((w) => w.id !== f.id));
    setTotal((n) => n - 1);
    try {
      await answer(f.id, what);
    } catch (err) {
      answered.current.delete(f.id);
      toast(errorMessage(err), "error");
      void load(0);
    }
  };
  if (!finds) return <ListGhost />;
  if (!finds.length) return <p className="mu-none">{NOTHING[kind]}</p>;
  return (
    <div className="mu-finds">
      {finds.map((f) => (
        <Find key={f.id} find={f} onSay={(what) => void say(f, what)} onMatch={() => setMatch(f.album)} />
      ))}
      {total > finds.length && (
        <button type="button" className="app-btn" data-wide="" onClick={() => void load(finds.length)}>
          Show more
        </button>
      )}
      {match && (
        <Match
          album={match}
          onClose={() => setMatch(null)}
          onDone={() => {
            for (const f of finds) if (f.album === match) answered.current.add(f.id);
            setFinds((was) => was!.filter((f) => f.album !== match));
          }}
        />
      )}
    </div>
  );
}

function Picture({ name, className = "" }: { name: string; className?: string }) {
  const [none, setNone] = React.useState(false);
  return <span className={`mu-cv ${className}`}>{none ? <ImageOff strokeWidth={1.25} aria-hidden /> : <img src={pictureUrl(name)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setNone(true)} />}</span>;
}

function Find({ find: f, onSay, onMatch }: { find: tags.TagFind; onSay: (what: "yes" | "no" | "undo") => void; onMatch: () => void }) {
  const open = useOpen();
  const waits = f.state === "waits";
  return (
    <article className="mu-find">
      <button type="button" className="mu-hit" onClick={() => open(`album/${f.album}`)}>
        {f.picture && (waits || !f.cover) ? <Picture name={f.picture} /> : <Cover id={f.cover} size="s" />}
        <span className="mu-t">
          <b>{f.title}</b>
          <small>{f.artist ?? "Artist not known"}</small>
        </span>
      </button>
      {waits && f.found && (
        <p>
          Could be <b>{f.found.title}</b> by {f.found.artist}
          {f.found.year ? `, ${f.found.year}` : ""}
        </p>
      )}
      {f.parts.length > 0 && <Parts parts={f.parts} />}
      <div className="mu-two">
        {waits ? (
          <>
            <button type="button" className="app-btn" data-go="" onClick={() => onSay("yes")}>
              Yes, use it
            </button>
            <button type="button" className="app-btn" onClick={() => onSay("no")}>
              No
            </button>
            <button type="button" className="mu-link" onClick={onMatch}>
              Others
            </button>
          </>
        ) : f.state === "in" ? (
          <button type="button" className="app-btn" onClick={() => onSay("undo")}>
            <Undo2 size={18} /> Take back
          </button>
        ) : (
          <button type="button" className="app-btn" onClick={onMatch}>
            <Search size={18} /> Search by hand
          </button>
        )}
      </div>
    </article>
  );
}

/** What it was and what it becomes. With `chosen` each can be left out. */
function Parts({ parts, chosen, onChange }: { parts: tags.PartOf[]; chosen?: tags.Part[]; onChange?: (next: tags.Part[]) => void }) {
  const [wide, setWide] = React.useState<tags.Part | null>(null);
  return (
    <ul className="mu-parts">
      {parts.map((p) => {
        const on = chosen?.includes(p.part);
        const [first] = p.rows;
        const many = p.rows.length > 1;
        const words = (
          <>
            <b>{tags.PART_NAMES[p.part]}</b>
            <span>
              {!first ? (
                "Found"
              ) : many ? (
                music.many(p.songs, "song")
              ) : (
                <Change from={first[0]} to={first[1]} />
              )}
            </span>
          </>
        );
        return (
          <li key={p.part}>
            <div>
              {onChange ? (
                <button type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? chosen!.filter((c) => c !== p.part) : [...chosen!, p.part])}>
                  <i className="mu-tick">{on && <Check size={15} strokeWidth={3} />}</i>
                  {words}
                </button>
              ) : (
                <p>{words}</p>
              )}
              {many && (
                <button type="button" className="app-ic" aria-expanded={wide === p.part} aria-label={`Show all ${tags.PART_NAMES[p.part].toLowerCase()}`} onClick={() => setWide(wide === p.part ? null : p.part)}>
                  <ChevronDown size={19} style={{ transform: wide === p.part ? "rotate(180deg)" : undefined }} />
                </button>
              )}
            </div>
            {many && wide === p.part && (
              <ol>
                {p.rows.map(([from, to], i) => (
                  <li key={i}>
                    <Change from={from} to={to} />
                  </li>
                ))}
              </ol>
            )}
          </li>
        );
      })}
    </ul>
  );
}
const Change = ({ from, to }: { from: string; to: string }) => (
  <>
    {from && (
      <>
        <s>{from}</s> <ArrowRight size={13} aria-label="becomes" />{" "}
      </>
    )}
    {to}
  </>
);

/* ---------------- choosing by hand ---------------- */

export function Match({ album, onClose, onDone }: { album: string; onClose: () => void; onDone: (now: string) => void }) {
  return (
    <Sheet mid label="Cover and tags" onClose={onClose}>
      {(close) => <Matching album={album} onDone={(now) => (onDone(now), close())} close={close} />}
    </Sheet>
  );
}
function Matching({ album, onDone, close }: { album: string; onDone: (now: string) => void; close: () => void }) {
  const toast = useToast();
  const open = useOpen();
  const { state } = useTagState();
  const [found, setFound] = React.useState<tags.TagChoices | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [names, setNames] = React.useState<{ title: string; artist: string } | null>(null);
  const [asking, setAsking] = React.useState(true);
  const [at, setAt] = React.useState<string | null>(null);
  const [parts, setParts] = React.useState<tags.Part[]>([]);
  const [busy, setBusy] = React.useState(false);
  const live = React.useRef(0);
  /** Someone chose for themselves: what comes later does not change it. */
  const touched = React.useRef(false);
  const [slow, setSlow] = React.useState(false);
  const on = state?.on;
  const ask = React.useCallback(
    async (by?: { title: string; artist: string }) => {
      const mine = ++live.current;
      setAsking(true);
      setError(null);
      setSlow(false);
      setFound((was) => was && { ...was, choices: [] });
      touched.current = false;
      const since = Date.now();
      try {
        for (let more = true; more; ) {
          const got = await choicesFor(album, by);
          if (mine !== live.current) return;
          setFound((was) => {
            if (!touched.current || !was) return got;
            // In the same order as before, so that nothing moves away under a finger.
            const place = new Map(was.choices.map((c, i) => [c.release, i]));
            return { ...got, choices: [...got.choices].sort((x, y) => (place.get(x.release) ?? 99) - (place.get(y.release) ?? 99)) };
          });
          setNames((was) => was ?? { title: got.asked?.title ?? got.title, artist: got.asked?.artist ?? got.artist ?? "" });
          if (!touched.current) {
            setAt(got.choices[0]?.release ?? null);
            setParts(got.choices[0]?.best ?? []);
          }
          setSlow(Date.now() - since > 7_000);
          if ((more = got.more)) await new Promise((r) => setTimeout(r, 300));
          if (mine !== live.current) return;
        }
      } catch (err) {
        if (mine === live.current) setError(errorMessage(err));
      }
      if (mine === live.current) setAsking(false);
    },
    [album],
  );
  React.useEffect(() => {
    if (on) void ask();
    return () => void live.current++;
  }, [on, ask]);
  const run = async (what: () => Promise<string>) => {
    setBusy(true);
    try {
      onDone(await what());
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };
  if (state && !on) {
    return (
      <>
        <h2>Cover and tags</h2>
        <p className="mu-say">Looking them up is switched off. Switch it on in the settings of Music first.</p>
        <button type="button" className="app-btn" data-wide="" data-go="" onClick={() => (close(), open("settings"))}>
          Open Music settings
        </button>
      </>
    );
  }
  return (
    <>
      <h2>Cover and tags</h2>
      {found?.find && (
        <button type="button" className="app-row" disabled={busy} onClick={() => void run(async () => (await answer(found.find!, "undo")) ?? album)}>
          <Undo2 size={22} strokeWidth={1.75} className="shrink-0" />
          <span>
            Take back what was looked up
            <small>As your files have it</small>
          </span>
        </button>
      )}
      {names && (
        <form
          className="mu-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (names.title.trim() && names.artist.trim()) void ask({ title: names.title.trim(), artist: names.artist.trim() });
          }}
        >
          <input aria-label="Album" placeholder="Album" value={names.title} maxLength={200} onChange={(e) => setNames({ ...names, title: e.target.value })} />
          <input aria-label="Artist" placeholder="Artist" value={names.artist} maxLength={200} onChange={(e) => setNames({ ...names, artist: e.target.value })} />
          <button type="submit" className="app-btn" disabled={asking || !names.title.trim() || !names.artist.trim()}>
            <Search size={18} /> Search
          </button>
        </form>
      )}
      {asking && !found?.choices.length ? (
        <p className="mu-none" role="status">
          Asking MusicBrainz…
          {found?.waits ? <small>It is busy. This goes on by itself in {music.many(found.waits, "second")}.</small> : slow && <small>It takes one question a second, so this can last a little.</small>}
        </p>
      ) : error ? (
        <p className="mu-none">{error}</p>
      ) : !found?.choices.length ? (
        <p className="mu-none">Nothing was found by that name. Try it with another spelling, or without what is in brackets.</p>
      ) : (
        <div className="mu-choices">
          {found.choices.map((c) => (
            <div key={c.release} className="mu-choice" data-on={at === c.release ? "" : undefined}>
              <button
                type="button"
                className="mu-hit"
                aria-expanded={at === c.release}
                onClick={() => {
                  touched.current = true;
                  setAt(c.release);
                  setParts(c.best);
                }}
              >
                {c.picture ? <Picture name={c.picture} /> : <Cover id={null} size="s" />}
                <span className="mu-t">
                  <b>{c.title}</b>
                  <small>{[c.artist, c.year, music.many(c.tracks, "song")].filter(Boolean).join(", ")}</small>
                  <small>{c.fits >= 0.995 ? "All your songs are on it" : c.fits > 0 ? `${Math.round(c.fits * 100)}% of your songs are on it` : "None of your songs are on it"}</small>
                </span>
              </button>
              {at === c.release &&
                (c.parts.length ? (
                  <>
                    <Parts parts={c.parts} chosen={parts} onChange={(next) => ((touched.current = true), setParts(next))} />
                    <button type="button" className="app-btn" data-go="" data-wide="" disabled={busy || !parts.length} onClick={() => void run(() => choose(album, c.release, parts))}>
                      {busy ? "Putting it in…" : "Use this"}
                    </button>
                  </>
                ) : (
                  <p className="mu-say">It is the same as what you have.</p>
                ))}
            </div>
          ))}
          {asking && (
            <p className="mu-none" role="status">
              {found?.waits ? `MusicBrainz is busy. Looking for more in ${music.many(found.waits, "second")}…` : "Looking for more…"}
            </p>
          )}
        </div>
      )}
    </>
  );
}
