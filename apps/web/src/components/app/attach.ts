"use client";
import * as React from "react";
import { MAX_ATTACHED, MAX_BROUGHT, type AIReferences, type FileMeta, type ResearchInfo } from "@gleamsuite/core";
import { uploadFile } from "@/components/drive/upload";
import { readsHere } from "@/lib/anonymizer";
import { api, errorMessage } from "@/lib/api";
import { readScans } from "@/lib/scans";
import type { ToLook } from "@/lib/review";
import { isTopic, type Attached, type Chat } from "./chat";

/** Where photos and files from the phone go in My Drive: in plain sight, to be moved or deleted like anything else. */
export const PHONE_FOLDER = "From my phone";

let folder: Promise<string> | null = null;
const phoneFolder = () =>
  (folder ??= api<{ files: FileMeta[] }>("/files?parent=root")
    .then(({ files }) => files.find((f) => f.kind === "folder" && f.name === PHONE_FOLDER) ?? api<{ file: FileMeta }>("/files", { body: { name: PHONE_FOLDER, kind: "folder" } }).then((r) => r.file))
    .then((f) => f.id)
    .finally(() => (folder = null)));

/** Two photos taken after each other have the same name on an iPhone. */
export const named = (file: File, i: number) => {
  if (!/^image\.\w+$/i.test(file.name)) return file;
  const at = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return new File([file], `Photo ${stamp}${i ? ` ${i + 1}` : ""}.${file.name.split(".").pop()}`, { type: file.type });
};

/** What goes along with the next message. It belongs to the chat, so it is still there after a look elsewhere. */
export function useAttach(chat: Pick<Chat, "attached">, onProblem: (text: string) => void) {
  const [list, setList] = React.useState(chat.attached);
  const stops = React.useRef(new Map<string, AbortController>());
  const change = React.useCallback(
    (fn: (now: Attached[]) => Attached[]) => {
      chat.attached = fn(chat.attached);
      setList(chat.attached);
    },
    [chat],
  );
  const add = async (files: File[]) => {
    const room = MAX_ATTACHED - chat.attached.length;
    if (files.length > room) onProblem(`Up to ${MAX_ATTACHED} files can go along with a message.`);
    await Promise.all(
      files.slice(0, room).map(async (given, i) => {
        const file = named(given, i);
        const id = `up:${Date.now()}:${i}`;
        const stop = new AbortController();
        stops.current.set(id, stop);
        change((l) => [...l, { id, name: file.name, mime: file.type, progress: 0 }]);
        try {
          const done = await uploadFile(file, await phoneFolder(), (progress) => change((l) => l.map((a) => (a.id === id ? { ...a, progress } : a))), stop.signal);
          change((l) => l.map((a) => (a.id === id ? { id: done.file.id, name: done.file.name, mime: done.file.mime, kind: done.file.kind } : a)));
        } catch (err) {
          change((l) => l.filter((a) => a.id !== id));
          if (!stop.signal.aborted) onProblem(`“${file.name}” could not be added: ${errorMessage(err)}`);
        } finally {
          stops.current.delete(id);
        }
      }),
    );
  };
  return {
    list,
    uploading: list.some((a) => a.progress !== undefined),
    add,
    addDrive: (file: FileMeta) => change((l) => (l.some((a) => a.id === file.id) || l.length >= MAX_ATTACHED ? l : [...l, { id: file.id, name: file.name, mime: file.mime, kind: file.kind }])),
    addTopic: (r: Pick<ResearchInfo, "id" | "title" | "sources">) => {
      if (chat.attached.some((a) => a.id === r.id)) return;
      if (chat.attached.filter(isTopic).length >= MAX_BROUGHT) return onProblem(`Up to ${MAX_BROUGHT} topics can go along with a message.`);
      change((l) => [...l, { id: r.id, name: r.title, kind: "research", sources: r.sources }]);
    },
    remove: (id: string) => {
      stops.current.get(id)?.abort();
      // A scan or photo that was taken off need not be read any further.
      if (readsHere() && !stops.current.has(id) && !chat.attached.some((a) => a.id === id && isTopic(a))) readScans([id], { stop: true }).catch(() => {});
      change((l) => l.filter((a) => a.id !== id));
    },
    clear: () => change(() => []),
  };
}
export type Attach = ReturnType<typeof useAttach>;

/** A file to look through; `folder` is the one that was added, when it came with that. */
export type Within = ToLook & { folder?: string };
/** The files among what is attached, those right inside an added folder included. Null until that is known. `on`: somebody wants to know. */
export function useWithin(list: Attached[], on: boolean): Within[] | null {
  const [inside, setInside] = React.useState<Record<string, Within[]>>({});
  const open = on ? list.filter((f) => f.kind === "folder" && !inside[f.id]).map((f) => f.id).join(" ") : "";
  React.useEffect(() => {
    if (!open) return;
    let live = true;
    const ids = open.split(" ");
    api<AIReferences>("/ai/references", { body: { ids } }).then(
      ({ files }) => live && setInside((now) => ({ ...now, ...Object.fromEntries(ids.map((id) => [id, files.filter((f) => f.folderId === id).map((f) => ({ id: f.id, name: f.name, folder: id }))])) })),
      // The server holds back what nobody looked through, so nothing is lost by going on.
      () => live && setInside((now) => ({ ...now, ...Object.fromEntries(ids.map((id) => [id, []])) })),
    );
    return () => {
      live = false;
    };
  }, [open]);
  return React.useMemo(() => (open ? null : list.flatMap((f): Within[] => (f.kind === "folder" ? (inside[f.id] ?? []) : [f]))), [open, list, inside]);
}
