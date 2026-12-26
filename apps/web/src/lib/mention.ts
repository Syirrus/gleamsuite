"use client";
import * as React from "react";
import type { FileMeta } from "@gleamsuite/core";
import { api } from "./api";

/* Typing @ in a message box offers files and folders to add. */

/** The "@name" being typed just before the caret, if any: an @ at the start or after a space, then up to 40 characters on one line. */
export function mentionAt(text: string, caret: number): { at: number; q: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]!))) return null;
  const q = before.slice(at + 1);
  if (q.length > 40 || /[\n@]/.test(q) || /^\s/.test(q)) return null;
  return { at, q };
}

/** Those whose name holds what was typed come before those that only mention it inside. */
export function namedFirst(files: FileMeta[], q: string): FileMeta[] {
  const typed = q.toLowerCase();
  const named = (f: FileMeta) => (typed && f.name.toLowerCase().includes(typed) ? 0 : 1);
  return files.map((f, i) => ({ f, i })).sort((a, b) => named(a.f) - named(b.f) || a.i - b.i).map((x) => x.f);
}

/** What fits what is typed after the @: at first what was changed lately. Null while there is no @, or nothing is known yet. */
export function useMentioned(q: string | null, most: number): FileMeta[] | null {
  const [files, setFiles] = React.useState<FileMeta[] | null>(null);
  React.useEffect(() => {
    if (q === null) return setFiles(null);
    let live = true;
    const timer = setTimeout(
      () =>
        void api<{ files: FileMeta[] }>(q ? `/files?q=${encodeURIComponent(q)}` : "/files?view=recent").then(
          (r) => live && setFiles(namedFirst(r.files, q).slice(0, most)),
          () => live && setFiles([]),
        ),
      q ? 150 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, most]);
  return files;
}
