"use client";
import * as React from "react";
import { MicVocal, Piano } from "lucide-react";
import { musicLyrics } from "@gleamsuite/core";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { calm } from "@/lib/motion";
import { onPlace, place, seek } from "@/lib/music/player";
import { switchNotes, useMusicState } from "@/lib/music/library";
import { lyricsLookup, switchLookup, type Told } from "@/lib/music/lyrics";
import { Switch } from "@/components/app/PlusSheet";

/* The words in place of the cover: the line that is sung stands out, and a tap on another one goes there. */

const EARLY = 0.25;
/** Someone who scrolled wants to read there for a while. */
const READS_MS = 4_500;

/** Why there is nothing to follow, if so. `over`: a moving picture is on, which only shows words that have times. */
export function whyNot(told: Told | null, over: boolean): string | null {
  if (!told) return null;
  if (told.error) return told.error;
  if (!told.words) return null;
  const { lyrics, from } = told.words;
  if (!lyrics) return from === "off" ? "This file has no words in it. An admin can switch on looking them up in Music’s settings." : "No words were found for this song";
  if (lyrics.kind === "none") return "Nobody sings in this song";
  return over && lyrics.kind === "plain" ? "These words have no times. They show with the cover instead of a picture." : null;
}

export function WordList({ lyrics }: { lyrics: Exclude<musicLyrics.Lyrics, { kind: "none" }> }) {
  const box = React.useRef<HTMLDivElement>(null);
  const lines = lyrics.kind === "timed" ? lyrics.lines : null;
  React.useLayoutEffect(() => {
    const el = box.current!;
    if (!lines) return void (el.scrollTop = 0);
    let now = -2;
    let hands = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const all = [...el.querySelectorAll<HTMLElement>("[data-line]")];
    const follow = (smooth: boolean) => {
      const one = all[Math.max(0, now)];
      if (one) el.scrollTo({ top: one.offsetTop - el.clientHeight * 0.36 + one.offsetHeight / 2, behavior: smooth && !calm() ? "smooth" : "instant" });
    };
    const draw = () => {
      clearTimeout(timer);
      const { seconds, runs } = place();
      const at = musicLyrics.lineAt(lines, seconds + EARLY);
      if (at !== now) {
        all[now]?.removeAttribute("data-on");
        all[at]?.setAttribute("data-on", "");
        const first = now === -2;
        now = at;
        if (performance.now() - hands > READS_MS) follow(!first);
      }
      const words = lines[at]?.words;
      if (words) [...all[at]!.querySelectorAll("i")].forEach((w, i) => w.toggleAttribute("data-sung", words[i]!.at <= seconds + 0.05));
      if (!runs) return;
      // Told a few times a second only, so it looks again right when the next one begins.
      const next = [...(words ?? []).map((w) => w.at - 0.05), (lines[at + 1]?.at ?? Infinity) - EARLY].filter((s) => s > seconds + 0.005);
      const wait = Math.min(...next) - seconds;
      if (wait < 1) timer = setTimeout(draw, wait * 1_000 + 8);
    };
    const hand = () => (hands = performance.now());
    draw();
    const off = onPlace(draw);
    for (const what of ["touchmove", "wheel"]) el.addEventListener(what, hand, { passive: true });
    const size = new ResizeObserver(() => follow(false));
    size.observe(el);
    return () => {
      off();
      clearTimeout(timer);
      size.disconnect();
      for (const what of ["touchmove", "wheel"]) el.removeEventListener(what, hand);
    };
  }, [lines]);
  return (
    <div ref={box} className="mu-words" data-timed={!!lines || undefined} tabIndex={0} role="region" aria-label="Words of the song">
      {lines
        ? lines.map((l, i) => (
            <button key={i} type="button" data-line data-rest={!l.text || undefined} aria-label={l.text ? undefined : "A pause"} onClick={() => seek(l.at)}>
              {l.words ? l.words.map((w, n) => <i key={n}>{w.text} </i>) : l.text || "···"}
            </button>
          ))
        : (lyrics.lines as string[]).map((l, i) => <p key={i}>{l || "\u00a0"}</p>)}
    </div>
  );
}

/** In the settings of Music, for admins. */
export function WordSettings() {
  const toast = useToast();
  const [on, setOn] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => void lyricsLookup().then(setOn, () => {}), []);
  if (on === null) return null;
  return (
    <>
      <h2 className="mu-sect">Words</h2>
      <div className="app-group mu-set">
        <Switch
          on={on}
          disabled={busy}
          onChange={(next) => {
            setBusy(true);
            switchLookup(next).then(setOn, (err) => toast(errorMessage(err), "error")).finally(() => setBusy(false));
          }}
          icon={<MicVocal size={22} strokeWidth={1.75} className="shrink-0" />}
          label="Look up the words of songs"
          about="For songs whose files have none, from LRCLIB, which is free. When someone opens the words of a song, it sees the title, artist, album and length, and the address of this server. Never your music, or who listens."
        />
      </div>
      <p className="app-hint mu-hint">Words in your files, and in .lrc files beside them, always show without this. What was found is kept, so each song is asked about once.</p>
    </>
  );
}

export function NoteSettings() {
  const toast = useToast();
  const { state } = useMusicState();
  const [busy, setBusy] = React.useState(false);
  if (!state) return null;
  return (
    <>
      <h2 className="mu-sect">Sheet music</h2>
      <div className="app-group mu-set">
        <Switch
          on={state.notes === true}
          disabled={busy}
          onChange={(next) => {
            setBusy(true);
            switchNotes(next).catch((err) => toast(errorMessage(err), "error")).finally(() => setBusy(false));
          }}
          icon={<Piano size={22} strokeWidth={1.75} className="shrink-0" />}
          label="Write down the notes of songs"
          about="When someone opens the sheet music of a song, this server listens to it and writes down what it hears. That takes about ten seconds or more of work, once for each song. Nothing leaves the server."
        />
      </div>
    </>
  );
}
