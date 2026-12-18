/** Browser-side API client. Requests go to `/api/*`, which Next proxies to the API service. */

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
}

export async function api<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const raw = opts.body instanceof Blob || opts.body instanceof ArrayBuffer || opts.body instanceof Uint8Array;
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    credentials: "same-origin",
    signal: opts.signal,
    headers: {
      ...(opts.body !== undefined && !raw ? { "content-type": "application/json" } : {}),
      ...(raw ? { "content-type": "application/octet-stream" } : {}),
      ...opts.headers,
    },
    body: opts.body === undefined ? undefined : raw ? (opts.body as BodyInit) : JSON.stringify(opts.body),
  });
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

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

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
