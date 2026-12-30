"use client";
import * as React from "react";
import { AudioLines, BookOpen, Disc3, ListMusic, Mountain, Orbit, Piano, Sun, Waves } from "lucide-react";
import type { musicLight, musicLyrics } from "@gleamsuite/core";
import { errorMessage } from "@/lib/api";
import { coverUrl, usePlaying, type Item } from "@/lib/music/player";
import { rgb } from "@/lib/music/light/brush";
import { lights, sheets } from "@/lib/music/light/heard";
import { dress, Stage } from "@/lib/music/light/stage";
import { Sheet } from "@/components/app/Sheet";
import { Switch } from "@/components/app/PlusSheet";
import { useMusicState } from "@/lib/music/library";
import { isScore, LOOKS, SCORES, setBehind, setLook, useBehind, useLook, type Look } from "./open";

/* The moving picture on the whole screen, and the sheet where it is chosen. See docs/design/music.md. */

const NAMES: Record<Look | "off", { name: string; icon: typeof Disc3 }> = {
  off: { name: "Cover", icon: Disc3 },
  tunnel: { name: "Tunnel", icon: Orbit },
  aurora: { name: "Aurora", icon: Waves },
  ridges: { name: "Ridges", icon: Mountain },
  halo: { name: "Halo", icon: Sun },
  bars: { name: "Bars", icon: AudioLines },
  run: { name: "Running", icon: ListMusic },
  paper: { name: "On paper", icon: BookOpen },
  keys: { name: "Keys", icon: Piano },
};

/* How many pictures a second there are, for the sheet. */
let speed = 0;
const speeds = new Set<() => void>();
const told = (n: number) => {
  speed = n;
  speeds.forEach((fn) => fn());
};
const useSpeed = () => React.useSyncExternalStore((fn) => (speeds.add(fn), () => void speeds.delete(fn)), () => speed, () => 0);

/** Sleeping screens show no pictures: it stays awake while the picture is alone on it and the song runs. */
function useAwake(on: boolean) {
  React.useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let gone = false;
    let lock: WakeLockSentinel | null = null;
    // The browser takes it back whenever the page is not seen.
    const ask = () =>
      !document.hidden &&
      navigator.wakeLock.request("screen").then(
        (got) => (gone ? void got.release() : (lock = got)),
        () => {},
      );
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", ask);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}

/** `alone`: without the controls. `controls`: the box they are in, whose head and lower part leave the middle free. */
export function LightStage({ song, next, look, alone, words, controls }: { words: musicLyrics.Line[] | null; song: Item; next: Item | null; look: Look; alone: boolean; controls: React.RefObject<HTMLElement | null> }) {
  const host = React.useRef<HTMLDivElement>(null);
  const stage = React.useRef<Stage | null>(null);
  const behind = useBehind();
  const on = usePlaying((p) => p.on);
  const [wait, setWait] = React.useState<string | null>(null);
  useAwake(alone && on);

  React.useLayoutEffect(() => {
    const one = (stage.current = new Stage(host.current!, told));
    return () => {
      one.close();
      stage.current = null;
      told(0);
    };
  }, []);
  React.useLayoutEffect(() => stage.current!.show(look, behind), [look, behind]);
  React.useLayoutEffect(() => stage.current!.words(words), [words]);

  /* the middle that is free */
  const once = React.useRef(false);
  React.useLayoutEffect(() => {
    const measure = (smooth: boolean) => {
      const [box, room] = [host.current, controls.current];
      if (!box || !room) return;
      const all = box.getBoundingClientRect();
      const head = room.querySelector("header")!.getBoundingClientRect();
      const foot = room.querySelector(".mu-title-row")!.getBoundingClientRect();
      const safe = parseFloat(getComputedStyle(room).paddingTop) || 0;
      controls.current?.style.setProperty("--head", `${head.bottom - all.top}px`);
      controls.current?.style.setProperty("--foot", `${all.bottom - foot.top}px`);
      stage.current?.room(alone ? { top: Math.max(8, safe - all.top + 6), bottom: all.height - 18 } : { top: head.bottom - all.top + 6, bottom: foot.top - all.top - 14 }, smooth);
    };
    measure(once.current);
    once.current = true;
    const again = () => measure(false);
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [alone, controls]);

  /* the sound of the song and its colours; those of the next one are fetched already */
  const { id, cover } = song;
  const after = next?.id;
  React.useEffect(() => {
    const gone = new AbortController();
    const { signal } = gone;
    const light = (l: musicLight.Light | null) => stage.current?.song({ light: l });
    const has = lights.has(id);
    light(has ?? null);
    setWait(null);
    const late = has === undefined ? setTimeout(() => setWait("Listening to this song for the first time"), 900) : undefined;
    lights
      .get(id, signal)
      .then((l) => {
        clearTimeout(late);
        if (signal.aborted) return;
        light(l);
        setWait(l ? null : "This song could not be listened to, so the picture does not follow it");
        if (after) return lights.get(after, signal).then(() => {});
      })
      .catch(() => {});
    return () => {
      clearTimeout(late);
      gone.abort();
    };
  }, [id, after]);
  /* its notes, only when they are to be seen */
  const score = isScore(look);
  const [writes, setWrites] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!score) return;
    const gone = new AbortController();
    const { signal } = gone;
    const has = sheets.has(id);
    stage.current?.notes(has ?? null);
    setWrites(null);
    const say = (done: number) => setWrites(`Writing down the notes${done > 0.02 ? `: ${Math.round(done * 100)}%` : ""}`);
    const late = has === undefined ? setTimeout(() => say(0), 900) : undefined;
    sheets
      .get(id, signal, (done) => !signal.aborted && say(done))
      .then((s) => {
        clearTimeout(late);
        if (signal.aborted) return;
        stage.current?.notes(s);
        setWrites(s ? null : "No notes could be written down for this song");
        // The next one is written down while this one plays.
        if (after) return sheets.get(after, signal).then(() => {});
      })
      .catch((err: unknown) => {
        clearTimeout(late);
        if (!signal.aborted) setWrites(errorMessage(err));
      });
    return () => {
      clearTimeout(late);
      gone.abort();
    };
  }, [id, after, score]);
  const says = (score && writes) || wait;

  React.useEffect(() => {
    let live = true;
    const wear = (o: Awaited<ReturnType<typeof dress>>) => {
      if (!live) return;
      stage.current?.song({ light: lights.has(id) ?? null, ...o });
      controls.current?.closest<HTMLElement>("dialog")?.style.setProperty("--g", rgb(o.paint.g));
    };
    dress(cover ? coverUrl(cover, "l") : null).then(wear, () => dress(null).then(wear));
    return () => {
      live = false;
    };
  }, [id, cover, controls]);

  return (
    <>
      <div ref={host} className="mu-light" aria-hidden />
      {says && !alone && (
        <p className="mu-wait" role="status">
          {says}
        </p>
      )}
    </>
  );
}

export function LookSheet({ onClose }: { onClose: () => void }) {
  const look = useLook();
  const behind = useBehind();
  const n = useSpeed();
  const { state } = useMusicState();
  const one = (k: Look | "off") => {
    const { name, icon: Icon } = NAMES[k];
    return (
      <button key={k} type="button" role="radio" aria-checked={look === k} onClick={() => setLook(k)}>
        <Icon size={24} strokeWidth={1.75} />
        {name}
      </button>
    );
  };
  return (
    <Sheet mid label="What you see" onClose={onClose}>
      <h2>What you see</h2>
      <div role="radiogroup" aria-label="Picture">
        <div className="mu-looks">{(["off", ...LOOKS] as const).map(one)}</div>
        {(state?.notes || isScore(look)) && (
          <>
            <h3 className="mu-looks-sect">Sheet music</h3>
            <div className="mu-looks">{SCORES.map(one)}</div>
          </>
        )}
      </div>
      {isScore(look) && <p className="app-hint mu-looks-say">Written down by software from the sound alone, so some of it is wrong. Faint notes are those it was unsure of. A solo instrument comes out best, a loud band worst.</p>}
      {state && !state.notes && <p className="app-hint mu-looks-say">There is sheet music too, when an admin switches it on in Music’s settings.</p>}
      {look !== "off" && look !== "tunnel" && (
        <div className="app-group mu-looks-more">
          <Switch on={behind} onChange={setBehind} icon={<Orbit size={22} strokeWidth={1.75} className="shrink-0" />} label="Tunnel behind it" about="Dimmed, so that the picture in front stays clear" />
        </div>
      )}
      <p className="app-hint">
        {look === "off" ? "Moving pictures follow the song. They take more battery, so they are off until you choose one, on each device by itself." : `Tap the picture to see it alone. It is only drawn while the song plays and you look at it.${n ? ` Now: ${n} pictures a second.` : ""}`}
      </p>
    </Sheet>
  );
}
