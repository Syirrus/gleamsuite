"use client";
import type { FileMeta } from "@gleamsuite/core";
import { ApiError, api } from "@/lib/api";
import { opened } from "@/lib/lock";

function putChunk(url: string, chunk: Blob, onProgress: (loaded: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `Upload failed (${xhr.status})`;
      try {
        message = JSON.parse(xhr.responseText).error ?? message;
      } catch {}
      reject(new ApiError(message, xhr.status));
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(chunk);
  });
}

/**
 * Uploads a file in chunks so large files survive proxies with body limits and
 * a failed chunk is retried on its own instead of restarting the whole file.
 */
export async function uploadFile(
  file: File,
  parentId: string | null,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<{ file: FileMeta; newVersion: boolean }> {
  const { uploadId, chunkSize, chunks } = await api<{ uploadId: string; chunkSize: number; chunks: number }>("/uploads", {
    body: { name: file.name, size: file.size, mime: file.type || undefined, parentId },
    signal,
  });
  let done = 0;
  for (let i = 0; i < chunks; i++) {
    const chunk = file.slice(i * chunkSize, (i + 1) * chunkSize);
    for (let attempt = 0; ; attempt++) {
      try {
        await putChunk(`/api/uploads/${uploadId}/chunks/${i}`, chunk, (loaded) => onProgress(file.size ? (done + loaded) / file.size : 1), signal);
        break;
      } catch (err) {
        if (err instanceof ApiError && err.status === 423) {
          await opened(signal);
          attempt = -1;
          continue;
        }
        if (signal.aborted || attempt >= 2) throw err;
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    done += chunk.size;
    onProgress(file.size ? done / file.size : 1);
  }
  return api("/uploads/" + uploadId + "/complete", { method: "POST", signal });
}
