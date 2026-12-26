"use client";
import * as React from "react";
import { api, errorMessage } from "@/lib/api";
import { uploadFile } from "@/components/drive/upload";
import type { FileMeta } from "@gleamsuite/core";
import { named } from "./attach";

/*
 * Files on their way from this phone into a folder of Drive. They go on when another screen is opened, and are shown
 * in the folder they go to.
 */

export interface Upload {
  id: string;
  folder: string | null;
  name: string;
  mime: string;
  progress: number;
  problem?: string;
  stop: () => void;
}
let list: Upload[] = [];
const waiting = new Set<() => void>();
const change = (fn: (now: Upload[]) => Upload[]) => {
  list = fn(list);
  waiting.forEach((go) => go());
};
export const dropUpload = (id: string) => {
  list.find((u) => u.id === id)?.stop();
  change((l) => l.filter((u) => u.id !== id));
};
const NONE: Upload[] = [];
export function useUploads(folder: string | null): Upload[] {
  const all = React.useSyncExternalStore(
    (fn) => {
      waiting.add(fn);
      return () => void waiting.delete(fn);
    },
    () => list,
    () => NONE,
  );
  return React.useMemo(() => all.filter((u) => u.folder === folder), [all, folder]);
}

/** Puts them into the folder, a few at a time so that a phone keeps up. Null is My Drive itself. */
export async function uploadTo(folder: string | null, files: File[]): Promise<void> {
  const queue = files.map((given, i) => {
    const file = named(given, i);
    const stop = new AbortController();
    return { file, stop, at: { id: `${Date.now()}:${i}:${file.name}`, folder, name: file.name, mime: file.type, progress: 0, stop: () => stop.abort() } };
  });
  change((l) => [...queue.map((q) => q.at), ...l]);
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { file, stop, at } = next;
      const set = (more: Partial<Upload>) => change((l) => l.map((u) => (u.id === at.id ? { ...u, ...more } : u)));
      if (stop.signal.aborted) continue;
      try {
        await uploadFile(file, folder, (progress) => set({ progress }), stop.signal);
        // The list with the file in it comes first, so that its line does not go and come back.
        window.dispatchEvent(new Event("gs:drive-changed"));
        setTimeout(() => change((l) => l.filter((u) => u.id !== at.id)), 500);
      } catch (err) {
        if (!stop.signal.aborted) set({ problem: errorMessage(err) });
      }
    }
  };
  await Promise.all([worker(), worker()]);
}

export const newFolder = async (parent: string | null, name: string): Promise<FileMeta> => {
  const { file } = await api<{ file: FileMeta }>("/files", { body: { name, kind: "folder", ...(parent ? { parentId: parent } : {}) } });
  window.dispatchEvent(new Event("gs:drive-changed"));
  return file;
};
