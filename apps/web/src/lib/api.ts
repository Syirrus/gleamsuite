/** Browser-side API client. Requests go to `/api/*`, which Next proxies to the API service. */
import type { HeldFile } from "@gleamsuite/core";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** JSON-serialisable body, or a Blob/ArrayBuffer sent as-is. */
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /**
   * Something that is there at once when the server answers at all, and that a screen waits for. It is asked for again
   * when no answer comes: a phone that slept may go on using a connection that is long dead, and would wait for minutes.
   */
  prompt?: boolean;
}

/** How long to wait for an answer to begin, for each try, and then for the rest of it. */
const TRIES_MS = [5_000, 8_000, 20_000];
const REST_MS = 90_000;
/** A request that the lock holds back waits for the person, however long that takes. The lock says so here. */
export const patience = {
  held: (_line: AbortSignal) => false,
  /** Files that have to be looked through before the assistant may have them. True once the person did that. See lib/review.ts. */
  look: (_files: HeldFile[]): Promise<boolean> => Promise.resolve(false),
};

/** Sends a request, and once more each time the person has looked through a file that it needs. */
export async function sent(ask: () => Promise<Response>): Promise<Response> {
  for (;;) {
    const res = await ask();
    if (res.status !== 409) return res;
    const look = ((await res.clone().json().catch(() => null)) as { look?: HeldFile[] } | null)?.look;
    if (!look?.length || !(await patience.look(look))) return res;
  }
}

/** Asks again when no answer comes. Only for reading, which can be asked for twice. */
async function promptly(url: string, init: RequestInit & { signal?: AbortSignal }): Promise<Response> {
  const { signal } = init;
  for (const ms of TRIES_MS) {
    const line = new AbortController();
    let late = false;
    let timer: ReturnType<typeof setTimeout>;
    const cut = () => line.abort(signal?.reason);
    const stop = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cut);
    };
    const wait = (time: number) => {
      timer = setTimeout(() => {
        if (patience.held(line.signal)) return wait(time);
        late = true;
        stop();
        line.abort();
      }, time);
    };
    if (signal?.aborted) cut();
    signal?.addEventListener("abort", cut);
    wait(ms);
    try {
      const res = await fetch(url, { ...init, signal: line.signal });
      clearTimeout(timer!);
      wait(REST_MS);
      return res;
    } catch (err) {
      stop();
      if (!late) throw err;
    }
  }
  throw new Error("Your GleamSuite did not answer. Check the connection, and that you can reach it from here.");
}

export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const raw = opts.body instanceof Blob || opts.body instanceof ArrayBuffer || opts.body instanceof Uint8Array;
  const init: RequestInit & { signal?: AbortSignal } = {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    signal: opts.signal,
    headers: {
      ...(opts.body !== undefined && !raw ? { "content-type": "application/json" } : {}),
      ...(raw ? { "content-type": "application/octet-stream" } : {}),
      ...opts.headers,
    },
    body: opts.body === undefined ? undefined : raw ? (opts.body as BodyInit) : JSON.stringify(opts.body),
  };
  const res = await sent(() => (opts.prompt ? promptly : fetch)(`/api${path}`, init));
  if (!res.ok) {
    let message = res.statusText;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {}
    throw new ApiError(message, res.status);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** How each browser says that a request got no answer. */
const NO_LINE = /^(load failed|failed to fetch|networkerror|network error|the (network connection|internet connection)|fetch failed)/i;
/** What to tell the person. The browser's own words for a mistake in GleamSuite help nobody but us, so they go to the console. */
export function errorMessage(err: unknown): string {
  if (!(err instanceof Error)) return "Something went wrong";
  if (!(err instanceof TypeError || err instanceof ReferenceError || err instanceof RangeError)) return err.message;
  if (NO_LINE.test(err.message)) return "Your GleamSuite does not answer. Check the connection and try again.";
  console.error(err);
  return "Something went wrong in GleamSuite. Try it again.";
}

/** Uploads an image, video or audio file attached to a document and returns its URL. */
export async function uploadMedia(fileId: string, file: File): Promise<string> {
  const res = await api<{ url: string }>(`/files/${fileId}/media?name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    body: file,
    headers: { "content-type": file.type || "application/octet-stream" },
  });
  return res.url;
}

/** Saves a Blob to the user's disk. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
