"use client";
import * as React from "react";
import type { FileMeta } from "@gleamsuite/core";
import { api, errorMessage } from "./api";

/** Old Office and OpenDocument formats, and the modern format each is converted to before it is imported. */
export const LEGACY_TARGET: Record<string, string> = {
  doc: "docx", odt: "docx", rtf: "docx",
  xls: "xlsx", ods: "xlsx",
  ppt: "pptx", odp: "pptx",
};

export const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();

/** Which editor can open an uploaded file, going by its extension. */
export function editorFor(name: string): "doc" | "sheet" | "slides" | null {
  const ext = extOf(name);
  if (["docx", "pdf", "md", "markdown", "txt", "doc", "odt", "rtf"].includes(ext)) return "doc";
  if (["xlsx", "csv", "xls", "ods"].includes(ext)) return "sheet";
  if (["pptx", "ppt", "odp"].includes(ext)) return "slides";
  return null;
}

/** Fetches an uploaded file from Drive, converted to a modern format first when it is an old one. */
export async function fetchSource(id: string): Promise<File> {
  const { file } = await api<{ file: FileMeta }>(`/files/${id}`);
  const target = LEGACY_TARGET[extOf(file.name)];
  const res = await fetch(target ? `/api/files/${id}/converted` : `/api/files/${id}/download`, { credentials: "same-origin" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `The file could not be read (${res.status})`);
  }
  const name = target ? file.name.replace(/\.[a-z0-9]+$/i, `.${target}`) : file.name;
  return new File([await res.blob()], name, { type: target ? "" : (file.mime ?? "") });
}

const started = new Set<string>();

/**
 * When the editor was opened with ?import=<file id>, loads that upload into the new, empty file once the editor is ready.
 * The upload itself is left as it is.
 */
export function useImportOnOpen(ready: boolean, run: (file: File) => Promise<void>, onError: (message: string) => void) {
  const latest = React.useRef({ run, onError });
  latest.current = { run, onError };
  React.useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href);
    const id = url.searchParams.get("import");
    if (!id) return;
    // The address is cleaned first, so a reload never imports a second time.
    url.searchParams.delete("import");
    window.history.replaceState(null, "", url.pathname + url.search);
    if (started.has(id + url.pathname)) return;
    started.add(id + url.pathname);
    fetchSource(id)
      .then((file) => latest.current.run(file))
      .catch((err) => latest.current.onError(`Could not import the file: ${errorMessage(err)}`));
  }, [ready]);
}
