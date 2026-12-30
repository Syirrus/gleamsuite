import { musicLight, musicNotes } from "@gleamsuite/core";
import { MUSIC_API } from "../player";

/* What the server found out about a song by listening to it. The first time that takes some seconds. */

const MOST = 8;
const AGAIN_MS = 1_200;

/** Kept for the last few songs. `null`: it cannot be had for this one. */
function store<T>(what: string, read: (file: ArrayBuffer) => T | null) {
  const kept = new Map<string, T | null>();
  const keep = (id: string, got: T | null) => {
    kept.delete(id);
    kept.set(id, got);
    if (kept.size > MOST) kept.delete(kept.keys().next().value!);
    return got;
  };
  return {
    has: (id: string): T | null | undefined => kept.get(id),
    /** `waits` hears how far the server is, from 0 to 1. */
    async get(id: string, gone: AbortSignal, waits?: (done: number) => void): Promise<T | null> {
      for (let misses = 0; ; ) {
        const had = kept.get(id);
        if (had !== undefined) return had;
        gone.throwIfAborted();
        const res = await fetch(`/api${MUSIC_API}/songs/${id}/${what}`, { signal: gone, credentials: "same-origin" }).catch((err: unknown) => {
          if (gone.aborted) throw err;
          return null;
        });
        if (res?.status === 200) return keep(id, read(await res.arrayBuffer()));
        if (res?.status === 202) waits?.(((await res.json()) as { done: number }).done);
        else if (res?.status === 409) throw new Error(((await res.json()) as { error?: string }).error);
        else if (res?.status === 422 || res?.status === 404) return keep(id, null);
        else if (++misses > 4) return null;
        await new Promise((go) => setTimeout(go, AGAIN_MS * (1 + misses)));
      }
    },
  };
}
export const lights = store("light", musicLight.readLight);
export const sheets = store("notes", (file) => {
  try {
    return musicNotes.readSheet(JSON.parse(new TextDecoder().decode(file)));
  } catch {
    return null;
  }
});
