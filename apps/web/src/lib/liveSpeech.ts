"use client";
import { joinSpoken, sureWords } from "@gleamsuite/core";
import type { Meter } from "./dictation";

/** Speech needs no more, and this stays small on a slow connection. */
const BITS_PER_SECOND = 48_000;
const LOOK_MS = 60;
/** A silence this long ends a sentence. */
const PAUSE_MS = 700;
/** Someone who does not pause gets a cut at the next short dip, and at the latest just before the model's limit of 30 seconds. */
const [LONG_MS, DIP_MS, LONGEST_MS] = [13_000, 160, 26_000];
/** Less than this is a cough or a click. */
const SPOKEN_MS = 180;
const VOICE = 0.22;
/** An unfinished sentence is read again this often, as long as the service keeps up. */
const [AGAIN_MS, FIRST_MS, TOO_SLOW_MS] = [300, 900, 2500];
/** Silence is thrown away now and then rather than recorded without end. */
const RENEW_MS = 5000;

const now = () => performance.now();

/** The recording of one sentence. */
class Take {
  readonly began = now();
  /** How long a voice was heard in it, and when last. */
  voiced = 0;
  lastVoice = now();
  /** When it was over. */
  endedAt = 0;
  /** How much of it was sent to be read already. */
  readSize = 0;
  private parts: Blob[] = [];
  private recorder: MediaRecorder;
  private asked: ((sound: Blob) => void) | null = null;
  private ended: Promise<Blob>;

  constructor(stream: MediaStream) {
    this.recorder = new MediaRecorder(stream, { audioBitsPerSecond: BITS_PER_SECOND });
    this.recorder.ondataavailable = (e) => {
      if (e.data.size) this.parts.push(e.data);
      this.asked?.(this.sound());
      this.asked = null;
    };
    this.ended = new Promise((resolve) => (this.recorder.onstop = () => resolve(this.sound())));
    this.recorder.start();
  }

  private sound(): Blob {
    return new Blob(this.parts, { type: (this.recorder.mimeType || "audio/webm").split(";")[0]! });
  }

  /** What was recorded up to now, while it goes on. */
  soFar(): Promise<Blob> {
    if (this.recorder.state !== "recording") return this.ended;
    return new Promise((resolve) => {
      this.asked = resolve;
      this.recorder.requestData();
    });
  }

  stop(): Promise<Blob> {
    if (this.recorder.state !== "inactive") this.recorder.stop();
    return this.ended;
  }
}

async function read(sound: Blob, given?: AbortSignal): Promise<string> {
  const late = AbortSignal.timeout(90_000);
  const res = await fetch("/api/ai/transcribe", { method: "POST", credentials: "same-origin", headers: { "content-type": sound.type }, body: sound, signal: given ? AbortSignal.any([given, late]) : late });
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!res.ok) throw new Error(data.error ?? `Voice input failed (${res.status})`);
  return (data.text ?? "").trim();
}

/**
 * Turns a microphone's sound into text while someone speaks. The sound is cut into sentences at the pauses, and each is
 * read by the workspace's speech service when it ends. With `live`, the one being spoken is also read as it grows, and
 * the words that are sure by then are told right away.
 */
export class LiveSpeech {
  private take: Take;
  private ended: Take[] = [];
  private settled = "";
  private reading = "";
  private shown = "";
  private busy = false;
  /** Reading the unfinished sentence again. Of no use any more once the sentence ends. */
  private early: AbortController | null = null;
  private readAt = 0;
  private misses = 0;
  private closed = false;
  private last = now();
  private timer = setInterval(() => this.look(), LOOK_MS);
  private drained: (() => void) | null = null;
  /** When a voice was last heard, for noticing a dictation that was forgotten. */
  heardAt = now();

  constructor(
    private stream: MediaStream,
    private meter: Meter,
    private live: boolean,
    private on: { words: (all: string, settled: number, until: number) => void; failed: (err: unknown) => void },
  ) {
    this.take = new Take(stream);
  }

  private look(): void {
    const at = now();
    const passed = Math.min(at - this.last, 1000);
    this.last = at;
    const { take } = this;
    const sound = this.meter();
    // Without a meter nobody knows where the pauses are: then only the longest time cuts.
    if (!sound || sound.level > VOICE) {
      take.voiced += passed;
      take.lastVoice = this.heardAt = at;
    }
    const [age, quiet] = [at - take.began, at - take.lastVoice];
    if (take.voiced < SPOKEN_MS) {
      if (age > RENEW_MS && quiet > PAUSE_MS) this.next(false);
    } else if (quiet > PAUSE_MS || (age > LONG_MS && quiet > DIP_MS) || age > LONGEST_MS) this.next(true);
    void this.work();
  }

  /** Goes on to the next sentence. Its recording starts before the last one stops, so nothing falls between them. */
  private next(keep: boolean): void {
    const done = this.take;
    this.take = new Take(this.stream);
    if (keep) this.ended.push(done);
    this.early?.abort();
    done.endedAt = now();
    void done.stop();
    // A cough: no words will come for it.
    if (!keep && !this.ended.length) this.on.words(this.settled, this.settled.length, done.endedAt);
  }

  /** Reads one piece at a time, finished sentences first, so words never come in the wrong order. */
  private async work(): Promise<void> {
    if (this.busy) return;
    const done = this.ended[0];
    const { take } = this;
    const again = !this.closed && this.live && this.misses < 3 && take.voiced >= SPOKEN_MS && now() - take.began > FIRST_MS && now() - this.readAt > AGAIN_MS;
    if (!done && !again) {
      if (this.closed) this.drained?.();
      return;
    }
    this.busy = true;
    const began = now();
    try {
      if (done) {
        const sound = await done.stop();
        // One retry: a sentence is worth more than a moment.
        const text = await read(sound).catch(() => new Promise((r) => setTimeout(r, 500)).then(() => read(sound)));
        this.settled = joinSpoken(this.settled, text);
        this.reading = this.shown = "";
        this.on.words(this.settled, this.settled.length, done.endedAt);
      } else {
        const asked = now();
        const sound = await take.soFar();
        // The sentence ended meanwhile: it is read as a whole next.
        if (this.closed || take !== this.take) return;
        // Safari hands its sound over in lumps. Reading the same again would only seem to confirm it.
        if (sound.size <= take.readSize) return;
        take.readSize = sound.size;
        this.early = new AbortController();
        const text = await read(sound, this.early.signal);
        this.shown = sureWords(this.reading, text, this.shown ? this.shown.split(" ").length : 0);
        this.reading = text;
        if (now() - began <= TOO_SLOW_MS) this.misses = 0;
        // The words that are not sure yet leave their part of the voice for later.
        if (this.shown) this.on.words(joinSpoken(this.settled, this.shown), this.settled.length, take.began + (asked - take.began) * Math.min(1, this.shown.length / Math.max(1, text.length)));
      }
    } catch (err) {
      if (done) this.on.failed(err);
      else if (!this.early?.signal.aborted) this.misses++;
    } finally {
      // Slower than speech: leave the service to the finished sentences.
      if (!done && now() - began > TOO_SLOW_MS) this.misses++;
      this.early = null;
      if (done) this.ended.shift();
      this.readAt = now();
      this.busy = false;
      // However this reading ended: `finish` waits for the rest.
      if (this.closed) void this.work();
    }
  }

  /** Stops listening and resolves with everything that was said, once the last sentence is read. */
  async finish(): Promise<string> {
    clearInterval(this.timer);
    this.closed = true;
    this.take.endedAt = now();
    if (this.take.voiced > 0) this.ended.push(this.take);
    this.early?.abort();
    void this.take.stop();
    await new Promise<void>((resolve) => {
      this.drained = resolve;
      void this.work();
    });
    return this.settled;
  }

  drop(): void {
    clearInterval(this.timer);
    this.closed = true;
    this.live = false;
    this.ended = [];
    this.early?.abort();
    void this.take.stop();
  }
}
