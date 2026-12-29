"use client";
import * as React from "react";
import { VOICE_SHAPES } from "@gleamsuite/core";
import { choosePrefs, keptPrefs } from "./accountPrefs";
import { runAI } from "./ai";
import { api } from "./api";
import { LiveSpeech } from "./liveSpeech";
import { micIs } from "./mic";
import { Writer, type SpeakTarget } from "./speakInto";
import { VoiceInk } from "./voiceInk";

/** "starting" lasts until the microphone really listens: the browser may first ask for permission. "busy" is after it, until the
    last words are written, and "summing" while Ramble's summary is being made. */
export type DictationState = "off" | "starting" | "on" | "busy" | "summing";

/** How loud it is now, 0 to 1, and whether anything was heard since the start. Null where the browser cannot tell. */
export type Meter = () => { level: number; heard: boolean } | null;

/** A microphone that nobody speaks into any more is let go. */
const FORGOTTEN_MS = 3 * 60_000;
/** Below this is a quiet room, not a voice. */
const ROOM_DB = -50;
/** How far a voice falls between its syllables. The meter shows this much below the loudest of late, so a soft voice or a
    faint microphone beats as well as a loud one. */
const SWING_DB = 24;
const [SOFTEST_TOP_DB, FIRST_TOP_DB, TOP_FALLS_DB_PER_S] = [-34, -22, 3];

/** What this workspace can do with speech: at all, while it goes on, and tidying it up. Asked once per page load. */
export interface VoiceSetup {
  voice: boolean;
  live: boolean;
  ramble: boolean;
}
const NO_VOICE: VoiceSetup = { voice: false, live: false, ramble: false };
let asked: Promise<VoiceSetup> | null = null;
export function voiceSetup(): Promise<VoiceSetup> {
  asked ??= api<{ voice?: boolean; voiceLive?: boolean; configured?: boolean }>("/ai/config").then(
    (c) => ({ voice: !!c.voice, live: !!c.voiceLive, ramble: !!c.configured }),
    () => {
      asked = null; // Perhaps next time.
      return NO_VOICE;
    },
  );
  return asked;
}
export function useVoice(): VoiceSetup {
  const [setup, setSetup] = React.useState(NO_VOICE);
  React.useEffect(() => {
    let live = true;
    void voiceSetup().then((s) => live && setSetup(s));
    return () => {
      live = false;
    };
  }, []);
  return setup;
}

/** What went wrong with the microphone, in words that say what to do. */
function micProblem(err: unknown): string {
  // Browsers take the microphone away altogether on plain http, except on the computer itself.
  if (!navigator.mediaDevices?.getUserMedia) return "Browsers only allow the microphone on a secure address (https), or on localhost.";
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotFoundError") return "No microphone was found.";
  if (name === "NotReadableError") return "The microphone is in use by another app.";
  return "The microphone could not be used. Check the browser's permission for this site.";
}

function listenTo(stream: MediaStream, context: AudioContext | null): Meter {
  if (!context) return () => null;
  const ear = context.createAnalyser();
  ear.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(ear);
  const wave = new Float32Array(ear.fftSize);
  let heard = false;
  let [top, last] = [FIRST_TOP_DB, performance.now()];
  return () => {
    if (context.state !== "running") return null;
    ear.getFloatTimeDomainData(wave);
    let sum = 0;
    for (const v of wave) sum += v * v;
    const db = 10 * Math.log10(sum / wave.length + 1e-10);
    const now = performance.now();
    top = Math.max(db, SOFTEST_TOP_DB, top - (TOP_FALLS_DB_PER_S * (now - last)) / 1000);
    last = now;
    if (db > ROOM_DB + 4) heard = true;
    const floor = Math.max(ROOM_DB, top - SWING_DB);
    return { level: Math.min(1, Math.max(0, (db - floor) / (top - floor))) ** 1.4, heard };
  };
}

interface Session {
  target: SpeakTarget | null;
  writer: Writer | null;
  ink: VoiceInk | null;
  speech: LiveSpeech | null;
  stream: MediaStream | null;
  context: AudioContext | null;
  meter: Meter;
  forgotten: ReturnType<typeof setInterval> | undefined;
  dropped: boolean;
  /** Ends the wait for the summary. */
  summing: AbortController | null;
  /** Something was already said about why no words came. */
  told: boolean;
}

/** There is one microphone: speaking into one place ends speaking into another. */
let endOther: (() => void) | null = null;
/** The voice of the last time is still leaving its line. */
let clear: (() => void) | null = null;

export interface DictationOptions {
  /** Finds where the words go, or says why there is no such place. Called when the microphone is pressed. */
  target: () => SpeakTarget | string | Promise<SpeakTarget | string>;
  onProblem: (message: string) => void;
  /** All words stand in their place. */
  onDone?: () => void;
  /** Last touch on the whole text, such as taking the full stop off a search. */
  clean?: (text: string) => string;
}

/** Writes down what someone says, where they want it, while they say it. */
export function useDictation(options: DictationOptions) {
  const [state, setState] = React.useState<DictationState>("off");
  const [target, setTarget] = React.useState<SpeakTarget | null>(null);
  /** The voice as it is drawn into the line. It is there a moment longer than the recording. */
  const [ink, setInk] = React.useState<VoiceInk | null>(null);
  /** How many recordings came to their end with words. */
  const [done, setDone] = React.useState(0);
  const [ramble, setRambleState] = React.useState(false);
  const rambling = React.useRef(false);
  const session = React.useRef<Session | null>(null);
  const told = React.useRef(options);
  React.useLayoutEffect(() => {
    told.current = options;
  });

  /** Ramble sums up what was said once it is finished. The choice is kept for the next time. */
  const setRamble = React.useCallback((on: boolean) => {
    rambling.current = on;
    setRambleState(on);
    if (session.current?.writer) session.current.writer.stay = on;
    choosePrefs({ ramble: on });
  }, []);

  /** Lets go of the microphone, so the browser's own recording sign goes out at once. */
  const release = (s: Session) => {
    clearInterval(s.forgotten);
    s.stream?.getTracks().forEach((t) => t.stop());
    micIs(false);
    void s.context?.close().catch(() => {});
    s.context = null;
  };
  const close = React.useCallback((s: Session) => {
    release(s);
    s.writer?.stop();
    const { ink, target } = s;
    s.ink = s.target = null;
    const gone = () => {
      if (clear === gone) clear = null;
      ink?.destroy();
      target?.end();
      setInk((now) => (now === ink ? null : now));
    };
    if (ink && target?.alive()) {
      clear = gone;
      void ink.leave().then(gone);
    } else gone();
    if (session.current !== s) return;
    session.current = null;
    setTarget(null);
    setState("off");
  }, []);

  const finish = React.useCallback(async () => {
    const s = session.current;
    if (!s?.speech || !s.writer || !s.target || s.dropped) return;
    const { speech, writer, target } = s;
    s.speech = null;
    s.ink?.hush();
    setState("busy");
    const heard = s.meter()?.heard;
    const all = speech.finish();
    release(s);
    const said = await all;
    if (s.dropped) return;
    await writer.done(told.current.clean);
    if (s.dropped) return;
    if (!said) {
      if (!s.told) told.current.onProblem(heard === false ? "Nothing was heard in the recording" : "No words were heard in the recording");
      return close(s);
    }
    // A search starts while its last words still rise.
    if (target.kind === "text") told.current.onDone?.();
    await s.ink?.settled();
    if (s.dropped) return;
    if (rambling.current && target.kind !== "text" && target.alive()) {
      target.working(true);
      setState("summing");
      s.summing = new AbortController();
      try {
        const short = (await runAI("speech.ramble", { instruction: said, meta: { place: target.kind } }, { signal: s.summing.signal })).trim();
        if (s.dropped) return;
        if (!short) throw new Error("The assistant sent nothing back");
        if (target.alive()) await writer.swap(short);
      } catch (err) {
        if (!s.dropped && !s.summing.signal.aborted) told.current.onProblem(`${err instanceof Error ? err.message : "The assistant did not answer"}. Your words are kept as you said them.`);
      }
      if (target.alive()) target.working(false);
    }
    if (s.dropped) return;
    setDone((n) => n + 1);
    close(s);
    if (target.kind !== "text") told.current.onDone?.();
  }, [close]);

  /** Does without the summary. */
  const keepWords = React.useCallback(() => session.current?.summing?.abort(), []);

  /** Stops at once. What was written stays, unless `takeBack` is asked for. */
  const cancel = React.useCallback(
    (takeBack = false) => {
      const s = session.current;
      if (!s) return;
      s.dropped = true;
      s.speech?.drop();
      s.summing?.abort();
      if (takeBack) s.writer?.takeBack();
      close(s);
    },
    [close],
  );
  React.useEffect(() => () => cancel(), [cancel]);

  const start = React.useCallback(async () => {
    if (session.current) return;
    endOther?.();
    clear?.();
    const s: Session = { target: null, writer: null, ink: null, speech: null, stream: null, context: null, meter: () => null, forgotten: undefined, dropped: false, summing: null, told: false };
    session.current = s;
    endOther = () => (s.speech ? void finish() : s === session.current && s.stream === null && cancel());
    const problem = (message: string) => {
      s.told = true;
      told.current.onProblem(message);
    };
    setState("starting");
    try {
      // Made during the click itself: Safari keeps one silent that is made later.
      s.context = new AudioContext();
      void s.context.resume().catch(() => {});
    } catch {
      /* no meter, then: the recording works all the same */
    }
    try {
      const [found, setup] = await Promise.all([told.current.target(), voiceSetup()]);
      if (typeof found === "string") {
        problem(found);
        return close(s);
      }
      s.target = found;
      if (s.dropped) return found.end();
      micIs(true);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      s.stream = stream;
      if (s.dropped) return release(s);
      s.meter = listenTo(stream, s.context);
      const kept = setup.ramble && found.kind !== "text" && !!keptPrefs().ramble;
      rambling.current = kept;
      // In a document the microphone stands in the text. In a cell or on a slide there is no room for it: it is in a bar below.
      const seat = found.kind !== "cell" && found.kind !== "slide";
      const ink = (s.ink = new VoiceInk(found.paper(), { meter: () => s.meter(), shape: keptPrefs().voice ?? VOICE_SHAPES[0], twist: () => rambling.current, seat }));
      const writer = (s.writer = new Writer(found, ink, (words) => problem(`The place you spoke into is gone. This was left over: “${words}”`)));
      writer.stay = kept;
      setRambleState(kept);
      const speech = (s.speech = new LiveSpeech(stream, s.meter, setup.live, {
        words: (all, settled, until) => !s.dropped && writer.say(all, settled, until),
        failed: (err) => {
          if (s.dropped || s.told) return;
          problem(err instanceof Error ? err.message : "Voice input failed");
          void finish();
        },
      }));
      s.forgotten = setInterval(() => {
        if (!found.alive() || performance.now() - speech.heardAt > FORGOTTEN_MS) void finish();
      }, 400);
      stream.getAudioTracks()[0]?.addEventListener("ended", () => void finish());
      setTarget(found);
      setInk(ink);
      setState("on");
    } catch (err) {
      if (!s.dropped) problem(micProblem(err));
      close(s);
    }
  }, [finish, cancel, close]);

  return { state, target, ink, done, start, finish, cancel, ramble, setRamble, keepWords };
}
