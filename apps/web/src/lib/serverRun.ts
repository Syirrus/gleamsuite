import { patched, type FileRun, type Handoff, type RunEffect, type RunEvent, type RunRequest, type RunState, type RunWord } from "@gleamsuite/core/agent";
import { ApiError, api } from "./api";
import { sawRun } from "./presence";

/*
 * Requests that the server works on, from the browser: asking, and following along. Following goes on through lost
 * connections, a phone that slept and a server that restarts; whoever comes back gets what happened in the meantime.
 */

/** The server says at least this often that the connection stands. */
const SILENT_MS = 45_000;
const PAUSES_MS = [300, 1_000, 2_000, 4_000, 8_000];
/** How often a run is looked at that is not on screen: at work, and when it waits for the person. */
const ASIDE_MS = { working: 3_000, waiting: 12_000 };
/** Sent on the window when another conversation comes to the front. */
export const RUN_LOOK = "gs:run-look";

/** Waits; without a time, until there is a reason to look again. */
const wait = (ms: number | null, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const end = () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener(RUN_LOOK, end);
      signal.removeEventListener("abort", end);
      window.removeEventListener("online", end);
      document.removeEventListener("visibilitychange", seen);
      resolve();
    };
    // Back on the network or on the screen, there is no reason to wait any longer.
    const seen = () => !document.hidden && end();
    const timer = ms === null ? null : setTimeout(end, ms);
    window.addEventListener(RUN_LOOK, end);
    signal.addEventListener("abort", end);
    window.addEventListener("online", end);
    document.addEventListener("visibilitychange", seen);
  });

/** Not the server's answer to the request, but something on the way there: worth trying again. */
const onTheWay = (err: unknown) => !(err instanceof ApiError) || [502, 503, 504].includes(err.status);

async function insist<T>(send: () => Promise<T>, tries: number, signal: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await send();
    } catch (err) {
      if (!onTheWay(err) || i >= tries || signal.aborted) throw err;
      await wait(PAUSES_MS[Math.min(i, PAUSES_MS.length - 1)]!, signal);
    }
  }
}

const never = new AbortController().signal;

/** Asks. Sent again after a dropped connection, the request is still asked once: its key says that it is the same. */
export const askServer = (q: RunRequest) => insist(() => api<{ id: string; job: string }>("/ai/runs", { body: q }), 5, never);
export const stopRun = (id: string) => insist(() => api(`/ai/runs/${id}/stop`, { body: {} }), 5, never);
export const tellRun = (id: string, word: RunWord) => insist(() => api(`/ai/runs/${id}/say`, { body: word }), 3, never);
export const decideRun = (id: string, apply: boolean) => insist(() => api(`/ai/runs/${id}/decide`, { body: { apply } }), 3, never);
/** Work for new files' own assistants, given to one browser only. */
export const takeHandoffs = (id: string) => api<{ handoffs: Handoff[] }>(`/ai/runs/${id}/handoffs`, { body: {} }).then((r) => r.handoffs);
/** What is still worked on or waits for the person in a conversation: its newest request, and work it handed to files, each with the number of its question. */
export const openRunsOf = (research: string) =>
  api<{ run: string | null; handed: { at: number; run: FileRun }[] }>(`/ai/runs?research=${encodeURIComponent(research)}`, { prompt: true }).catch(() => ({ run: null, handed: [] }));
export const openRunOf = (research: string) => openRunsOf(research).then((r) => r.run);
export const aboutRun = (id: string) => api<Pick<RunState, "job" | "research" | "folderId" | "page" | "quick" | "file" | "from">>(`/ai/runs/${id}`, { prompt: true });
/** The request in a file that is still worked on, waits for the person or was not looked at yet. */
export const openRunIn = (file: string) => api<{ run: string | null }>(`/ai/runs?file=${encodeURIComponent(file)}`, { prompt: true }).then((r) => r.run, () => null);
/** The file as it was when the request began. */
export async function fileOfRun(id: string): Promise<Uint8Array> {
  const res = await fetch(`/api/ai/runs/${id}/file`, { credentials: "same-origin" });
  if (!res.ok) throw new ApiError((await res.json().catch(() => ({}) as { error?: string })).error || res.statusText, res.status);
  return new Uint8Array(await res.arrayBuffer());
}
/** Answers the question that a run ended with. The next run takes over from there. */
export const answerTo = (id: string, text: string) => insist(() => api(`/ai/runs/${id}/answer`, { body: { text } }), 3, never);

/**
 * Follows a run until `signal` ends it. Each state comes with what it asks of the screen, which is done once. On screen
 * it is told of everything at once; out of sight it asks now and then, because a browser has only six connections for a
 * site without HTTP/2 and several conversations may be open. A run that is done is looked at again when it comes back on
 * screen: it may have been gone on with on another device. Rejects when the run is gone, or the person signed out.
 */
export async function followRun(id: string, signal: AbortSignal, onScreen: () => boolean, take: (state: RunState, effects: RunEffect[]) => void): Promise<void> {
  let state: RunState | null = null;
  let last = 0;
  let missed = 0;
  const front = () => onScreen() && !document.hidden;
  while (!signal.aborted) {
    const live = front();
    let over = false;
    let failed = false;
    const line = new AbortController();
    const cut = () => line.abort();
    let heard = Date.now();
    const watch = setInterval(() => Date.now() - heard > SILENT_MS && cut(), 5_000);
    // A phone that slept may take a dead connection for a live one.
    const woke = () => (live && !front() ? cut() : !document.hidden && Date.now() - heard > SILENT_MS / 2 && cut());
    signal.addEventListener("abort", cut);
    document.addEventListener("visibilitychange", woke);
    window.addEventListener(RUN_LOOK, woke);
    try {
      const res = await fetch(`/api/ai/runs/${id}/events?after=${state ? last : 0}${live ? "" : "&once=1"}`, { credentials: "same-origin", signal: line.signal });
      if (!res.ok || !res.body) {
        const words = await res.json().then((d: { error?: string }) => d.error, () => undefined);
        throw new ApiError(words || res.statusText, res.status);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        heard = Date.now();
        rest += value;
        const parts = rest.split("\n\n");
        rest = parts.pop()!;
        let effects: RunEffect[] = [];
        let changed = false;
        for (const part of parts) {
          if (!part.startsWith("data: ")) continue;
          const event = JSON.parse(part.slice(6)) as RunEvent;
          missed = 0;
          if ("end" in event) {
            over = true;
            continue;
          }
          state = "state" in event ? event.state : patched(state!, event.patch);
          last = event.n;
          changed = true;
          if (state.effects.length) {
            effects = [...effects, ...state.effects];
            state = { ...state, effects: [] };
          }
        }
        // What came in together is drawn once.
        if (changed && state && !signal.aborted) take(state, effects);
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof ApiError && err.status < 500 && err.status !== 429) throw err;
      failed = !line.signal.aborted;
    } finally {
      clearInterval(watch);
      signal.removeEventListener("abort", cut);
      document.removeEventListener("visibilitychange", woke);
      window.removeEventListener(RUN_LOOK, woke);
      cut();
    }
    if (signal.aborted) return;
    if (over && front()) sawRun(id);
    if (over) {
      do await wait(null, signal);
      while (!front() && !signal.aborted);
    } else if (failed || live) {
      // Put out of sight, it goes on asking from there; anything else was a lost connection.
      if (!live || front()) await wait(PAUSES_MS[Math.min(missed++, PAUSES_MS.length - 1)]!, signal);
    } else if (!front()) await wait(state?.status === "running" || state?.status === "queued" ? ASIDE_MS.working : ASIDE_MS.waiting, signal);
  }
}
