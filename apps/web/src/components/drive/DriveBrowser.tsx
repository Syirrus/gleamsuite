"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronRight, ClipboardPaste, Copy, Download, FolderInput, FolderOpen, Scissors, SquareCheck, FileText, FolderPlus, History, MoreVertical,
  Pencil, Plus, Presentation, RotateCcw, Share2, Sparkles, Table2, Trash2, Upload, Users, X, Star, LayoutTemplate,
  Info, LayoutGrid, List, Shield, ShieldCheck, ShieldOff,
} from "lucide-react";
import { fileHref, formatBytes, type FileKind, type FileMeta } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Input, Menu, MenuPopup, ProgressBar, Select, VirtualList, cn, useToast, type MenuItem } from "@gleamsuite/ui";
import { TEMPLATES } from "@/lib/templates";
import { api, errorMessage } from "@/lib/api";
import { editorFor, extOf } from "@/lib/importOnOpen";
import { ShareDialog } from "@/components/editor/ShareDialog";
import { VersionHistory } from "@/components/editor/VersionHistory";
import { useUser } from "@/components/shell/AppShell";
import { listingPath, type DriveQuery, type Listing } from "./query";
import { uploadFile } from "./upload";
import { DRIVE_CHANGED } from "@/components/assistant/AssistantHost";
import { useAssistant } from "@/components/assistant/context";
import { ResearchTrash } from "@/components/research/ResearchTrash";
import { RESEARCH_CHANGED } from "@/lib/research";
import { TranslationMark } from "./TranslationMark";
import { MoveDialog } from "./MoveDialog";
import { KIND_LABEL, KindIcon } from "./KindIcon";
import { FileShield } from "@/components/editor/Shielded";
import { TakeOff } from "@/components/editor/TakeOff";
import { lookThrough, useLooked } from "@/lib/review";
import { FileDetailsList } from "@/components/editor/fileActions";
import { setDriveViewPrefs, useDriveViewPrefs } from "./viewPrefs";
import { mac, mod } from "@/components/editor/Shortcuts";

/** Width of a card in the grid view at its smallest, and the space between cards. */
const CARD_W = 180;
const CARD_GAP = 12;
const CARD_ROW = 184;

/** The width of an element, kept up to date. */
function useWidth(): [(el: HTMLDivElement | null) => void, number] {
  const [width, setWidth] = React.useState(0);
  const observer = React.useRef<ResizeObserver | null>(null);
  const ref = React.useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    setWidth(el.clientWidth);
    observer.current = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.current.observe(el);
  }, []);
  return [ref, width];
}

const DRAG_TYPE = "application/x-gleamsuite-file";
/** Every id being dragged, as a JSON list; read by folders here and by the Trash in the sidebar. */
export const DRAG_MANY = "application/x-gleamsuite-files";
const CLIP_KEY = "gleamsuite.drive.clip";
/** Mac keyboards have no Delete key of their own; the Finder uses ⌘ + ⌫. */
const TRASH_KEY = mac ? mod("⌫") : "Del";

/** The ids a drop brings, or none when the data is not ours. */
function draggedIds(data: DataTransfer): string[] {
  try {
    return (JSON.parse(data.getData(DRAG_MANY)) as unknown[]).filter((v): v is string => typeof v === "string");
  } catch {
    return [];
  }
}

/** Under the pointer while several items are dragged: how many are coming along. */
function dragCount(e: React.DragEvent, n: number) {
  const el = document.createElement("div");
  el.textContent = `${n} items`;
  el.className = "fixed -top-20 left-0 rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-accent-fg shadow-lg";
  document.body.append(el);
  e.dataTransfer.setDragImage(el, -12, -8);
  // The browser takes its picture of it right after this event.
  setTimeout(() => el.remove(), 0);
}
// Columns follow the width of the list itself, not of the window: with the sidebar open a medium window is still
// a narrow list. Narrow lists show the name only, with the date and size beneath it.
const COLS =
  "grid-cols-[1.25rem_minmax(0,1fr)_2.5rem] @2xl:grid-cols-[1.25rem_minmax(0,1fr)_8rem_6rem_2.5rem] @4xl:grid-cols-[1.25rem_minmax(0,1fr)_9rem_8rem_6rem_2.5rem]";
const WIDE = "hidden @2xl:block";
const WIDEST = "hidden @4xl:block";

interface UploadItem {
  id: number;
  name: string;
  progress: number;
  status: "uploading" | "done" | "error";
  error?: string;
  abort: AbortController;
}

type SortKey = "name" | "updatedAt" | "size";

const TITLES = { shared: "Shared with me", recent: "Recent", starred: "Starred", trash: "Trash" } as const;

function relativeDate(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

export function DriveBrowser({ query, initial }: { query: DriveQuery; initial: Listing }) {
  const router = useRouter();
  const toast = useToast();
  const me = useUser();
  const [listing, setListing] = React.useState(initial);
  const [selected, setSelected] = React.useState<string | null>(null);
  /** Items ticked for an action on several at once. */
  const [checked, setChecked] = React.useState<Set<string>>(() => new Set());
  /** Items cut or copied, waiting to be pasted; kept for the browser tab so it survives opening another folder. */
  const [clip, setClipState] = React.useState<{ mode: "cut" | "copy"; ids: string[] } | null>(null);
  const [moving, setMoving] = React.useState(false);
  /** The menu that is open: an item's own or its full one, one for all ticked items, or the empty space's. */
  const [menu, setMenu] = React.useState<{ on: FileMeta | "ticked" | "space"; full?: boolean; shield?: boolean; align?: "end"; x: number; y: number } | null>(null);
  /** Where a Shift + click counts from. */
  const anchor = React.useRef<string | null>(null);
  /** What is being dragged from here, so a folder does not offer to take itself in. */
  const dragging = React.useRef<string[]>([]);
  const root = React.useRef<HTMLDivElement>(null);
  const [creating, setCreating] = React.useState<Exclude<FileKind, "blob"> | null>(null);
  const [templates, setTemplates] = React.useState(false);
  const [renaming, setRenaming] = React.useState<FileMeta | null>(null);
  /** The file whose anonymizer is about to go. */
  const [takingOff, setTakingOff] = React.useState<FileMeta | null>(null);
  const [sharing, setSharing] = React.useState<FileMeta | null>(null);
  const [history, setHistory] = React.useState<FileMeta | null>(null);
  const [uploads, setUploads] = React.useState<UploadItem[]>([]);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = React.useState(false);
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const prefs = useDriveViewPrefs();
  const [gridRef, gridWidth] = useWidth();

  const inTrash = query.view === "trash";
  /** How much research waits in the trash beside the files. */
  const [trashedResearch, setTrashedResearch] = React.useState(0);
  const folderId = query.folderId ?? null;
  const isPlainFolder = !query.view && !query.q;
  // New items can be added at the top level or in folders the user can edit.
  const canAdd = isPlainFolder && (!listing.folder || listing.folder.role === "owner" || listing.folder.role === "editor");

  React.useEffect(() => {
    setListing(initial);
    setChecked(new Set());
  }, [initial]);
  React.useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CLIP_KEY) ?? "null");
      if (saved && Array.isArray(saved.ids) && saved.ids.length) setClipState(saved);
    } catch {
      /* nothing saved */
    }
  }, []);
  const setClip = (next: { mode: "cut" | "copy"; ids: string[] } | null) => {
    setClipState(next);
    try {
      if (next) sessionStorage.setItem(CLIP_KEY, JSON.stringify(next));
      else sessionStorage.removeItem(CLIP_KEY);
    } catch {
      /* private mode: the clipboard then lasts until the page is left */
    }
  };

  const reload = React.useCallback(async () => {
    try {
      const next = await api<Listing>(listingPath(query));
      setListing(next);
      // Items that left the list, for example dropped on the Trash in the sidebar, are no longer selected either.
      setChecked((set) => (set.size ? new Set(next.files.filter((f) => set.has(f.id)).map((f) => f.id)) : set));
      window.dispatchEvent(new Event("gs:quota"));
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }, [query, toast]);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) toast(done);
      await reload();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const count = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;
  /** Runs one action on several items, one after another, and says how many worked. */
  const bulk = async (ids: string[], fn: (id: string) => Promise<unknown>, done: (n: number) => string, undo?: (changed: string[]) => void) => {
    const changed: string[] = [];
    let firstError: unknown;
    for (const id of ids) {
      try {
        await fn(id);
        changed.push(id);
      } catch (err) {
        firstError ??= err;
      }
    }
    const ok = changed.length;
    if (ok) toast(done(ok), "info", undo && { label: "Undo", onClick: () => undo(changed) });
    if (firstError) toast(`${count(ids.length - ok)} could not be changed: ${errorMessage(firstError)}`, "error");
    setChecked(new Set());
    await reload();
  };
  const patchParent = (id: string, parentId: string | null) => api(`/files/${id}`, { method: "PATCH", body: { parentId } });
  /** Moves dropped items into a folder. A drop is easily made one row off, so the message offers to take it back. */
  const moveInto = (ids: string[], target: { id: string | null; name: string }) => {
    const going = ids.filter((id) => id !== target.id);
    if (!going.length) return;
    const from = new Map(listing.files.map((f) => [f.id, f.parentId ?? null]));
    void bulk(
      going,
      (id) => patchParent(id, target.id),
      (n) => `Moved ${count(n)} to “${target.name}”`,
      (moved) => void bulk(moved.filter((id) => from.has(id)), (id) => patchParent(id, from.get(id)!), (n) => `Moved ${count(n)} back`),
    );
  };
  const restore = (ids: string[]) => bulk(ids, (id) => api(`/files/${id}`, { method: "PATCH", body: { trashed: false } }), (n) => `Restored ${count(n)}`);
  const trash = (ids: string[]) =>
    bulk(ids, (id) => api(`/files/${id}`, { method: "PATCH", body: { trashed: true } }), (n) => `Moved ${count(n)} to trash`, (gone) => void restore(gone));
  const take = (mode: "cut" | "copy", ids: string[]) => {
    setClip({ mode, ids });
    setChecked(new Set());
    toast(`${count(ids.length)} ${mode === "cut" ? "cut" : "copied"}. Open the folder ${mode === "cut" ? "they should go to" : "the copies should go to"}, then choose Paste here.`);
  };
  const paste = async (into: string | null = folderId, place = "here") => {
    if (!clip) return;
    const { mode, ids } = clip;
    if (mode === "cut") {
      setClip(null);
      await bulk(ids, (id) => api(`/files/${id}`, { method: "PATCH", body: { parentId: into } }), (n) => `Moved ${count(n)} ${place}`);
    } else {
      await bulk(
        ids,
        async (id) => {
          const { file: made } = await api<{ file: FileMeta }>(`/files/${id}/copy`, { method: "POST" });
          if ((made.parentId ?? null) !== into) await api(`/files/${made.id}`, { method: "PATCH", body: { parentId: into } });
        },
        (n) => `Copied ${count(n)} ${place}`,
      );
    }
  };

  const files = React.useMemo(() => {
    if (!sort) return listing.files;
    const sorted = listing.files.slice().sort((a, b) => {
      const folders = Number(b.kind === "folder") - Number(a.kind === "folder");
      if (folders) return folders;
      if (sort.key === "name") return a.name.localeCompare(b.name) * sort.dir;
      if (sort.key === "size") return (a.size - b.size) * sort.dir;
      return (Date.parse(a.updatedAt) - Date.parse(b.updatedAt)) * sort.dir;
    });
    return sorted;
  }, [listing.files, sort]);

  const open = (file: FileMeta) => {
    if (inTrash) return toast("Restore this item to open it");
    if (file.kind === "blob" && ["md", "markdown"].includes(extOf(file.name))) return router.push(`/md/${file.id}`);
    if (file.kind === "blob" && ["html", "htm"].includes(extOf(file.name))) return router.push(`/page/${file.id}`);
    if (file.kind === "blob") {
      const previewable = /^(image\/(png|jpeg|gif|webp|avif)|application\/pdf|video\/|audio\/|text\/plain)/.test(file.mime ?? "");
      window.open(`/api/files/${file.id}/download${previewable ? "?inline=1" : ""}`, "_blank", "noopener");
    } else router.push(fileHref(file));
  };

  const startUploads = (list: FileList | File[]) => {
    for (const file of Array.from(list)) {
      const item: UploadItem = { id: Date.now() + Math.random(), name: file.name, progress: 0, status: "uploading", abort: new AbortController() };
      const patch = (p: Partial<UploadItem>) => setUploads((u) => u.map((x) => (x.id === item.id ? { ...x, ...p } : x)));
      setUploads((u) => [...u, item]);
      uploadFile(file, folderId, (fraction) => patch({ progress: fraction * 100 }), item.abort.signal)
        .then((res) => {
          patch({ status: "done", progress: 100 });
          if (res.newVersion) toast(`Saved as a new version of "${file.name}"`);
          reload();
        })
        .catch((err) => {
          if (item.abort.signal.aborted) setUploads((u) => u.filter((x) => x.id !== item.id));
          else patch({ status: "error", error: errorMessage(err) });
        });
    }
  };

  /** Makes a Document, Spreadsheet or Presentation from an uploaded file and opens it. The upload stays as it is. */
  const openAs = async (file: FileMeta, kind: "doc" | "sheet" | "slides") => {
    try {
      const { file: made } = await api<{ file: FileMeta }>("/files", {
        body: { name: file.name.replace(/\.[a-z0-9]+$/i, "") || file.name, kind, parentId: file.ownerId === me.id ? file.parentId : null },
      });
      router.push(`${fileHref(made)}?import=${file.id}`);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  const newMarkdown = async () => {
    try {
      const { file } = await uploadFile(new File(["# Untitled\n"], `Untitled ${new Date().toISOString().slice(0, 16).replace("T", " ").replace(":", ".")}.md`, { type: "text/markdown" }), folderId, () => {}, new AbortController().signal);
      router.push(`/md/${file.id}`);
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  /** The assistant lives at the root of the app, so it keeps working when this screen is left. */
  const assistant = useAssistant();
  React.useEffect(() => {
    const changed = () => void reload();
    window.addEventListener(DRIVE_CHANGED, changed);
    return () => window.removeEventListener(DRIVE_CHANGED, changed);
  }, [reload]);
  /** Progress text while a full download is being prepared. */
  const [zipping, setZipping] = React.useState<string | null>(null);

  /** Whether an AI service may read a file, and what of it stays here: while the anonymizer is on. */
  const anonymizerItems = (file: FileMeta): MenuItem[] => {
    if (!looked || file.kind === "folder") return [];
    const is = looked[file.id];
    const look = () => void lookThrough([{ id: file.id, name: file.name, mime: file.mime }]);
    if (!is) return [{ label: "Add the anonymizer", icon: <Shield size={15} />, onSelect: look }];
    return [
      { label: is === "changed" ? "Look at what is new" : "Change what is hidden", icon: <ShieldCheck size={15} />, onSelect: look },
      { label: "Remove the anonymizer", icon: <ShieldOff size={15} />, onSelect: () => setTakingOff(file) },
    ];
  };
  const menuItems = (file: FileMeta): MenuItem[] => {
    const owner = file.role === "owner" || file.ownerId === me.id;
    const editable = owner || file.role === "editor";
    if (inTrash) {
      return [
        {
          label: "Details",
          icon: <Info size={15} />,
          onSelect: () => {
            setSelected(file.id);
            setDriveViewPrefs({ details: true });
          },
        },
        { label: "Restore", icon: <RotateCcw size={15} />, onSelect: () => act(() => api(`/files/${file.id}`, { method: "PATCH", body: { trashed: false } }), "Restored") },
        {
          label: "Delete forever",
          icon: <Trash2 size={15} />,
          danger: true,
          onSelect: () => {
            if (window.confirm(`Delete "${file.name}" forever? This cannot be undone.`)) act(() => api(`/files/${file.id}`, { method: "DELETE" }), "Deleted");
          },
        },
      ];
    }
    return [
      { label: "Open", onSelect: () => open(file) },
      ...(file.kind === "blob" && editorFor(file.name)
        ? [
            {
              label: { doc: "Open as document", sheet: "Open as spreadsheet", slides: "Open as presentation" }[editorFor(file.name)!],
              icon: <FileText size={15} />,
              onSelect: () => void openAs(file, editorFor(file.name)!),
            },
          ]
        : []),
      ...(file.kind === "blob" ? [{ label: "Download", icon: <Download size={15} />, onSelect: () => window.open(`/api/files/${file.id}/download`) }] : []),
      {
        label: file.starred ? "Remove star" : "Add star",
        icon: <Star size={15} />,
        separator: true,
        onSelect: () => act(() => api(`/files/${file.id}/star`, { method: "PUT", body: { starred: !file.starred } })),
      },
      { label: "Share", icon: <Share2 size={15} />, onSelect: () => setSharing(file) },
      ...anonymizerItems(file),
      {
        label: "Details",
        icon: <Info size={15} />,
        onSelect: () => {
          setSelected(file.id);
          setDriveViewPrefs({ details: true });
        },
      },
      { label: "Rename", icon: <Pencil size={15} />, onSelect: () => setRenaming(file), disabled: !editable },
      ...(file.kind !== "folder"
        ? [
            { label: "Make a copy", icon: <Copy size={15} />, onSelect: () => act(() => api(`/files/${file.id}/copy`, { method: "POST" }), "Copy created") },
            { label: "Version history", icon: <History size={15} />, onSelect: () => setHistory(file) },
          ]
        : []),
      {
        label: "Move to trash",
        icon: <Trash2 size={15} />,
        danger: true,
        separator: true,
        disabled: !owner,
        onSelect: () => act(() => api(`/files/${file.id}`, { method: "PATCH", body: { trashed: true } }), "Moved to trash"),
      },
    ];
  };

  /** What ticked items, or else the selected one, a shortcut works on. */
  const targets = () => (checked.size ? [...checked] : selected && files.some((f) => f.id === selected) ? [selected] : []);
  const owns = (f: FileMeta) => f.role === "owner" || f.ownerId === me.id;
  const selectAll = () => setChecked(new Set(files.map((f) => f.id)));
  const pasteItem = (into?: FileMeta): MenuItem[] =>
    clip && (into || canAdd)
      ? [{ label: into ? "Paste into folder" : "Paste", icon: <ClipboardPaste size={15} />, shortcut: into ? undefined : mod("V"), onSelect: () => void (into ? paste(into.id, `to “${into.name}”`) : paste()) }]
      : [];

  /** The right-click menu: the few things done all the time. Everything else is one step away, under More. */
  const shortMenu = (m: NonNullable<typeof menu>): MenuItem[] => {
    const all: MenuItem = { label: "Select all", icon: <SquareCheck size={15} />, shortcut: mod("A"), disabled: !files.length, onSelect: selectAll };
    if (m.on === "space") {
      return [
        ...(canAdd ? [{ label: "New folder", icon: <FolderPlus size={15} />, onSelect: () => setCreating("folder") }, { label: "Upload files", icon: <Upload size={15} />, onSelect: () => fileInput.current?.click() }] : []),
        ...pasteItem(),
        { ...all, separator: canAdd },
      ];
    }
    if (m.on === "ticked") {
      const ids = [...checked];
      if (inTrash) return [{ label: `Restore ${count(ids.length)}`, icon: <RotateCcw size={15} />, onSelect: () => void restore([...checked]) }, { label: "Delete forever", icon: <Trash2 size={15} />, danger: true, separator: true, onSelect: deleteTicked }];
      const some = files.filter((f) => checked.has(f.id));
      const mine = some.some(owns);
      return [
        { label: "Cut", icon: <Scissors size={15} />, shortcut: mod("X"), disabled: !mine, onSelect: () => take("cut", ids) },
        { label: "Copy", icon: <Copy size={15} />, shortcut: mod("C"), disabled: some.every((f) => f.kind === "folder"), onSelect: () => take("copy", ids) },
        { label: "Move to…", icon: <FolderInput size={15} />, disabled: !mine, onSelect: () => setMoving(true) },
        { ...all, separator: true },
        { label: `Move ${count(ids.length)} to trash`, icon: <Trash2 size={15} />, shortcut: TRASH_KEY, danger: true, separator: true, disabled: !mine, onSelect: () => void trash(ids) },
      ];
    }
    const file = m.on;
    if (inTrash) return menuItems(file);
    return [
      { label: "Open", icon: <FolderOpen size={15} />, onSelect: () => open(file) },
      { label: "Cut", icon: <Scissors size={15} />, shortcut: mod("X"), separator: true, disabled: !owns(file), onSelect: () => take("cut", [file.id]) },
      { label: "Copy", icon: <Copy size={15} />, shortcut: mod("C"), disabled: file.kind === "folder", onSelect: () => take("copy", [file.id]) },
      ...pasteItem(file.kind === "folder" ? file : undefined),
      { ...all, separator: true },
      { label: "Rename", icon: <Pencil size={15} />, shortcut: "F2", disabled: !owns(file) && file.role !== "editor", onSelect: () => setRenaming(file) },
      ...anonymizerItems(file).slice(0, 1),
      { label: "More…", icon: <MoreVertical size={15} />, onSelect: () => setMenu({ ...m, full: true }) },
      { label: "Move to trash", icon: <Trash2 size={15} />, shortcut: TRASH_KEY, danger: true, separator: true, disabled: !owns(file), onSelect: () => void trash([file.id]) },
    ];
  };
  const deleteTicked = () => {
    if (window.confirm(`Delete ${count(checked.size)} forever? This cannot be undone.`)) void bulk([...checked], (id) => api(`/files/${id}`, { method: "DELETE" }), (n) => `Deleted ${count(n)}`);
  };

  /** Keys as in a file manager, while neither a field, a dialog nor a menu has them. */
  const onKeys = React.useRef<(e: KeyboardEvent) => void>(() => {});
  onKeys.current = (e) => {
    const at = e.target as HTMLElement;
    if (at !== document.body && !root.current?.contains(at)) return;
    if (at.closest("input:not([type=checkbox]), textarea, select, [contenteditable=true], dialog, [role=menu]") || document.querySelector("dialog[open], [role=menu]")) return;
    const ids = targets();
    const one = ids.length === 1 ? files.find((f) => f.id === ids[0]) : undefined;
    const key = e.key.toLowerCase();
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
      if (key === "a" && files.length) return run(selectAll);
      // Text the person marked on the page is copied by the browser as usual.
      if (inTrash || !window.getSelection()?.isCollapsed) return;
      if (key === "x" && ids.length) return run(() => take("cut", ids));
      if (key === "c" && ids.length) return run(() => (one?.kind === "folder" ? toast("Folders cannot be copied yet") : take("copy", ids)));
      if (key === "v" && clip && canAdd) return run(() => void paste());
      if (mac && e.metaKey && e.key === "Backspace" && ids.length) return run(() => void trash(ids));
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && checked.size) return run(() => setChecked(new Set()));
    if (inTrash) return;
    if (e.key === "Delete" && ids.length) return run(() => void trash(ids));
    if (e.key === "F2" && one && (owns(one) || one.role === "editor")) return run(() => setRenaming(one));
  };
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => onKeys.current(e);
    // Before an open menu hears the key: the Escape that closes it must not also let go of the ticked items.
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  /** The items from the last one clicked or ticked up to this one. */
  const rangeTo = (id: string): string[] => {
    const to = files.findIndex((f) => f.id === id);
    const from = files.findIndex((f) => f.id === anchor.current);
    return files.slice(Math.min(from < 0 ? to : from, to), Math.max(from, to) + 1).map((f) => f.id);
  };
  /** A folder takes a drop unless it is one of the items being dragged. */
  const takes = (e: React.DragEvent, id: string | null) => e.dataTransfer.types.includes(DRAG_TYPE) && !(id && dragging.current.includes(id));

  /** What a row in the list and a card in the grid both do: select, open, drag into folders and show the menu. */
  const itemProps = (file: FileMeta) => ({
    role: "listitem",
    tabIndex: 0,
    draggable: !inTrash && (file.role === "owner" || file.ownerId === me.id),
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, file.id);
      // Dragging one of several ticked items takes them all along.
      const ids = checked.has(file.id) ? [...checked] : [file.id];
      dragging.current = ids;
      e.dataTransfer.setData(DRAG_MANY, JSON.stringify(ids));
      e.dataTransfer.effectAllowed = "move";
      if (ids.length > 1) dragCount(e, ids.length);
    },
    onDragEnd: () => {
      dragging.current = [];
    },
    onDragOver: (e: React.DragEvent) => {
      if (file.kind === "folder" && takes(e, file.id)) {
        e.preventDefault();
        setDropTarget(file.id);
      }
    },
    onDragLeave: () => setDropTarget((t) => (t === file.id ? null : t)),
    onDrop: (e: React.DragEvent) => {
      if (file.kind !== "folder" || !takes(e, file.id)) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      moveInto(draggedIds(e.dataTransfer), file);
    },
    // Shift + click would otherwise mark the text in between.
    onMouseDown: (e: React.MouseEvent) => e.shiftKey && e.preventDefault(),
    onClick: (e: React.MouseEvent) => {
      if (e.shiftKey && anchor.current) return setChecked(new Set(rangeTo(file.id)));
      if (e.ctrlKey || e.metaKey) {
        // The item selected by a plain click before counts as the first of several.
        const next = new Set(checked.size || !selected ? checked : [selected]);
        if (checked.has(file.id)) next.delete(file.id);
        else next.add(file.id);
        setChecked(next);
      } else if (checked.size) {
        // A plain click starts over, so a key pressed next never reaches items ticked earlier.
        setChecked(new Set());
      }
      anchor.current = file.id;
      setSelected(file.id);
    },
    onDoubleClick: () => open(file),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter") open(file);
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      const at = { x: e.clientX, y: e.clientY };
      if (checked.has(file.id) && checked.size > 1) return setMenu({ on: "ticked", ...at });
      // As in a file manager, the menu of an item outside the ticked ones is about that item alone.
      if (!checked.has(file.id)) setChecked(new Set());
      setSelected(file.id);
      setMenu({ on: file, ...at });
    },
  });
  const tick = (file: FileMeta, className?: string) => (
    <input
      type="checkbox"
      aria-label={`Select ${file.name}`}
      className={cn("size-4 accent-[var(--accent)]", className)}
      checked={checked.has(file.id)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        const on = e.target.checked;
        const ids = (e.nativeEvent as MouseEvent).shiftKey && anchor.current ? rangeTo(file.id) : [file.id];
        anchor.current = file.id;
        setChecked((set) => {
          const next = new Set(set);
          for (const id of ids) if (on) next.add(id);
          else next.delete(id);
          return next;
        });
      }}
    />
  );
  const actionsButton = (file: FileMeta) => (
    <IconButton
      label={`Actions for ${file.name}`}
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        setMenu({ on: file, full: true, align: "end", x: r.right, y: r.bottom + 4 });
      }}
    >
      <MoreVertical size={16} />
    </IconButton>
  );
  const marks = (file: FileMeta) => (
    <>
      {file.starred && <Star size={14} className="shrink-0 fill-current text-amber-500" aria-label="Starred" />}
      {file.shared && <Users size={14} className="shrink-0 text-muted" aria-label="Shared" />}
      <TranslationMark file={file} />
      {looked && !inTrash && file.kind !== "folder" && (
        <button
          type="button" className={cn("gs-shield-button", !looked[file.id] && "gs-shield-later")} aria-label={`Anonymizer of ${file.name}`}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            if (looked[file.id]) setMenu({ on: file, shield: true, x: r.left, y: r.bottom + 4 });
            else void lookThrough([{ id: file.id, name: file.name, mime: file.mime }]);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <FileShield id={file.id} looked={looked} size={14} />
        </button>
      )}
    </>
  );
  const looked = useLooked(React.useMemo(() => files.filter((f) => f.kind !== "folder").map((f) => f.id), [files]));
  const itemClass = (file: FileMeta) =>
    cn(
      (selected === file.id || checked.has(file.id)) && "bg-accent/10 hover:bg-accent/10",
      clip?.mode === "cut" && clip.ids.includes(file.id) && "opacity-50",
      dropTarget === file.id && "bg-accent/15 ring-2 ring-inset ring-accent",
    );

  // The grid view: as many cards in a row as fit.
  const perRow = Math.max(1, Math.floor((gridWidth + CARD_GAP) / (CARD_W + CARD_GAP)));
  const gridRows = React.useMemo(() => {
    const rows: FileMeta[][] = [];
    for (let i = 0; i < files.length; i += perRow) rows.push(files.slice(i, i + perRow));
    return rows;
  }, [files, perRow]);

  /** What the details panel describes: the selected item, or else the open folder. */
  const described = files.find((f) => f.id === selected) ?? (checked.size === 0 ? listing.folder : null) ?? null;

  const setFilter = (key: "kind" | "owner" | "modifiedAfter", value: string) => {
    const params = new URLSearchParams();
    const next = { ...query, [key]: value || undefined };
    for (const k of ["view", "q", "kind", "owner", "modifiedAfter"] as const) if (next[k]) params.set(k, next[k]!);
    router.push(`/drive${params.size ? `?${params}` : ""}`);
  };

  const title = query.q ? `Results for "${query.q}"` : query.view ? TITLES[query.view] : null;
  const sortHeader = (key: SortKey, label: string, className: string) => (
    <button
      type="button"
      className={cn("text-left text-xs font-semibold uppercase tracking-wide text-muted hover:text-text", className)}
      onClick={() => setSort((s) => (s?.key === key ? (s.dir === 1 ? { key, dir: -1 } : null) : { key, dir: 1 }))}
      aria-sort={sort?.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
    >
      {label}
      {sort?.key === key && (sort.dir === 1 ? " ↑" : " ↓")}
    </button>
  );

  /** The head of the list holds actions instead of column names. */
  const busyHead = checked.size > 0 || (!!clip && canAdd);

  return (
    <div
      ref={root}
      className="@container relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (canAdd && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDraggingFiles(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDraggingFiles(false);
      }}
      onDrop={(e) => {
        setDraggingFiles(false);
        if (canAdd && e.dataTransfer.files.length) {
          e.preventDefault();
          startUploads(e.dataTransfer.files);
        }
      }}
    >
      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-4 @2xl:gap-3 @2xl:px-6 @2xl:pt-5">
        <nav aria-label="Breadcrumb" className="flex w-full min-w-0 items-center gap-1 text-lg font-semibold @4xl:w-auto @4xl:flex-1">
          {title ? (
            <h1 className="truncate">{title}</h1>
          ) : (
            <>
              <Link
                href="/drive"
                className={cn("rounded-md px-1.5 py-0.5 hover:bg-surface-2", dropTarget === "root" && "bg-accent/15 ring-2 ring-accent")}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(DRAG_TYPE) && folderId) {
                    e.preventDefault();
                    setDropTarget("root");
                  }
                }}
                onDragLeave={() => setDropTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropTarget(null);
                  moveInto(draggedIds(e.dataTransfer), { id: null, name: "My Drive" });
                }}
              >
                My Drive
              </Link>
              {listing.breadcrumbs.map((b, i) => (
                <React.Fragment key={b.id}>
                  <ChevronRight size={16} className="shrink-0 text-muted" />
                  {i === listing.breadcrumbs.length - 1 ? (
                    <h1 className="truncate px-1.5">{b.name}</h1>
                  ) : (
                    <Link
                      href={`/drive/folders/${b.id}`}
                      className={cn("truncate rounded-md px-1.5 py-0.5 hover:bg-surface-2", dropTarget === b.id && "bg-accent/15 ring-2 ring-accent")}
                      onDragOver={(e) => {
                        if (e.dataTransfer.types.includes(DRAG_TYPE)) {
                          e.preventDefault();
                          setDropTarget(b.id);
                        }
                      }}
                      onDragLeave={() => setDropTarget(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDropTarget(null);
                        moveInto(draggedIds(e.dataTransfer), b);
                      }}
                    >
                      {b.name}
                    </Link>
                  )}
                </React.Fragment>
              ))}
            </>
          )}
        </nav>

        {inTrash && listing.files.length + trashedResearch > 0 && (
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm("Delete everything in the trash forever? This cannot be undone.")) act(() => api("/trash", { method: "DELETE" }).then(() => window.dispatchEvent(new Event(RESEARCH_CHANGED))), "Trash emptied");
            }}
          >
            Empty trash
          </Button>
        )}
        {canAdd && (
          <>
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => {
              if (e.target.files?.length) startUploads(e.target.files);
              e.target.value = "";
            }} />
            {!query.view && !query.q && (
              <Button
                title="Say what you need: open, find, read, check details, look at pictures, move, copy, rename or remove files, write a new document or add to one. Changes wait for your approval."
                onClick={() => assistant.open(folderId)}
              >
                <Sparkles size={15} /> Assistant
              </Button>
            )}
            {query.view !== "shared" && (
              <Button
                title="One zip with everything: uploads as they are, and documents, spreadsheets and presentations as Word, Excel and PowerPoint files."
                disabled={zipping !== null}
                onClick={async () => {
                  setZipping("Preparing…");
                  try {
                    const { prepareDriveZip } = await import("@/lib/exportAll");
                    const { url, failed } = await prepareDriveZip(folderId, (done, total) => setZipping(`Preparing ${done} of ${total}…`));
                    if (failed) toast(`${failed} ${failed === 1 ? "file" : "files"} could not be exported and ${failed === 1 ? "is" : "are"} listed in a note inside the zip`, "error");
                    window.location.href = url;
                  } catch (err) {
                    toast(errorMessage(err), "error");
                  } finally {
                    setZipping(null);
                  }
                }}
              >
                <Download size={15} />{" "}
                {zipping ?? (
                  <>
                    <span className="hidden @6xl:inline">{folderId ? "Download folder" : "Download all"}</span>
                    <span className="@6xl:hidden">Download</span>
                  </>
                )}
              </Button>
            )}
            <Button onClick={() => fileInput.current?.click()}>
              <Upload size={15} /> Upload
            </Button>
            <Menu
              align="end"
              trigger={
                <Button variant="primary">
                  <Plus size={16} /> New
                </Button>
              }
              items={[
                { label: "Document", icon: <FileText size={15} />, onSelect: () => setCreating("doc") },
                { label: "Spreadsheet", icon: <Table2 size={15} />, onSelect: () => setCreating("sheet") },
                { label: "Presentation", icon: <Presentation size={15} />, onSelect: () => setCreating("slides") },
                { label: "From a template", icon: <LayoutTemplate size={15} />, onSelect: () => setTemplates(true) },
                { label: "Markdown file", icon: <FileText size={15} />, onSelect: () => void newMarkdown() },
                { label: "Folder", icon: <FolderPlus size={15} />, onSelect: () => setCreating("folder"), separator: true },
              ]}
            />
          </>
        )}
        <div className="flex items-center gap-0.5" role="group" aria-label="View">
          <IconButton label="List view" active={prefs.layout === "list"} onClick={() => setDriveViewPrefs({ layout: "list" })}>
            <List size={16} />
          </IconButton>
          <IconButton label="Grid view" active={prefs.layout === "grid"} onClick={() => setDriveViewPrefs({ layout: "grid" })}>
            <LayoutGrid size={16} />
          </IconButton>
          <IconButton label={prefs.details ? "Hide details" : "View details"} active={prefs.details} onClick={() => setDriveViewPrefs({ details: !prefs.details })}>
            <Info size={16} />
          </IconButton>
        </div>
      </div>

      {!folderId && !inTrash && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3 @2xl:px-6">
          <Select aria-label="Filter by type" value={query.kind ?? ""} onChange={(e) => setFilter("kind", e.target.value)}>
            <option value="">Any type</option>
            <option value="folder">Folders</option>
            <option value="doc">Documents</option>
            <option value="sheet">Spreadsheets</option>
            <option value="slides">Presentations</option>
            <option value="blob">Uploaded files</option>
          </Select>
          <Select aria-label="Filter by owner" value={query.owner ?? ""} onChange={(e) => setFilter("owner", e.target.value)}>
            <option value="">Any owner</option>
            <option value="me">Owned by me</option>
            <option value="others">Not owned by me</option>
          </Select>
          <Select
            aria-label="Filter by modified date"
            value={query.modifiedAfter ? "custom" : ""}
            onChange={(e) => setFilter("modifiedAfter", e.target.value && e.target.value !== "custom" ? new Date(Date.now() - Number(e.target.value) * 86_400_000).toISOString() : "")}
          >
            <option value="">Any time</option>
            <option value="1">Last 24 hours</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            {query.modifiedAfter && <option value="custom">Since {new Date(query.modifiedAfter).toLocaleDateString()}</option>}
          </Select>
        </div>
      )}

      {inTrash && <ResearchTrash onCount={setTrashedResearch} />}

      <div className="relative flex min-h-0 flex-1">
      <div
        className="relative flex min-h-0 min-w-0 flex-1 flex-col"
        onClick={(e) => {
          // A click beside the items lets go of them.
          if ((e.target as HTMLElement).closest("[role=listitem], button, input")) return;
          setChecked(new Set());
          setSelected(null);
        }}
        onContextMenu={(e) => {
          if (e.defaultPrevented) return;
          e.preventDefault();
          setMenu({ on: "space", x: e.clientX, y: e.clientY });
        }}
      >
      {/* With items ticked or on the clipboard, what can be done with them takes the place of the column names: the list
          underneath stays where it is, so the next click lands on the row it was meant for. */}
      <div className={cn("gs-sheet-head mx-3 grid h-9 shrink-0 items-center gap-3 border-b border-border px-3 @2xl:mx-6", busyHead ? "grid-cols-[1.25rem_minmax(0,1fr)]" : COLS)}>
        <input
          type="checkbox"
          aria-label="Select all"
          className="size-4 accent-[var(--accent)]"
          checked={files.length > 0 && checked.size === files.length}
          ref={(el) => {
            if (el) el.indeterminate = checked.size > 0 && checked.size < files.length;
          }}
          onChange={(e) => setChecked(e.target.checked ? new Set(files.map((f) => f.id)) : new Set())}
        />
        {busyHead ? (
          <div className="flex min-w-0 items-center gap-1 text-sm">
          {checked.size > 0 ? (
            <>
              <span className="mr-2 shrink-0 font-medium">{checked.size} selected</span>
              {inTrash ? (
                <>
                  <Button size="sm" variant="ghost" title="Restore" onClick={() => void restore([...checked])}>
                    <RotateCcw size={15} /> <span className="hidden @2xl:inline">Restore</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost" title="Delete forever"
                    className="text-danger"
                    onClick={deleteTicked}
                  >
                    <Trash2 size={15} /> <span className="hidden @2xl:inline">Delete forever</span>
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="ghost" title="Move to" onClick={() => setMoving(true)}>
                    <FolderInput size={15} /> <span className="hidden @2xl:inline">Move to</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost" title="Cut"
                    onClick={() => take("cut", [...checked])}
                  >
                    <Scissors size={15} /> <span className="hidden @2xl:inline">Cut</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost" title="Copy"
                    onClick={() => take("copy", [...checked])}
                  >
                    <Copy size={15} /> <span className="hidden @2xl:inline">Copy</span>
                  </Button>
                  <Button size="sm" variant="ghost" title="Move to trash" className="text-danger" onClick={() => void trash([...checked])}>
                    <Trash2 size={15} /> <span className="hidden @2xl:inline">Move to trash</span>
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setChecked(new Set())}>
                Clear
              </Button>
            </>
          ) : (
            clip && (
              <>
                <span className="mr-2 shrink-0">
                  {count(clip.ids.length)} {clip.mode === "cut" ? "cut" : "copied"}
                </span>
                <Button size="sm" variant="primary" onClick={() => void paste()}>
                  <ClipboardPaste size={15} /> Paste here
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setClip(null)}>
                  Cancel
                </Button>
              </>
            )
          )}
          </div>
        ) : (
          <>
        {sortHeader("name", "Name", "")}
        <span className={cn("text-xs font-semibold uppercase tracking-wide text-muted", WIDEST)}>Owner</span>
        {sortHeader("updatedAt", "Modified", WIDE)}
        {sortHeader("size", "Size", cn("text-right", WIDE))}
        <span />
          </>
        )}
      </div>

      {files.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-base font-medium">
            {query.q ? "No files match your search" : inTrash ? (trashedResearch ? "No files in the trash" : "Trash is empty") : query.view === "shared" ? "Nothing has been shared with you yet" : "Nothing here yet"}
          </p>
          {canAdd && <p className="text-sm text-muted">Drop files here to upload them, or use New to create a document, spreadsheet or presentation.</p>}
        </div>
      ) : prefs.layout === "grid" ? (
        <div ref={gridRef} className="mx-3 flex min-h-0 flex-1 flex-col pt-3 @2xl:mx-6">
          <VirtualList
            role="list"
            className="min-h-0 flex-1"
            items={gridRows}
            rowHeight={CARD_ROW}
            getKey={(row) => row[0]!.id}
            renderRow={(row) => (
              <div className="grid h-full pb-3" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))`, gap: CARD_GAP }}>
                {row.map((file) => (
                  <div
                    key={file.id}
                    {...itemProps(file)}
                    className={cn(
                      "gs-tile group relative flex min-w-0 cursor-default flex-col overflow-hidden rounded-lg border border-border bg-surface text-sm outline-none transition-colors",
                      "hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent",
                      itemClass(file),
                    )}
                  >
                    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden border-b border-border bg-surface-2/60">
                      {file.kind === "blob" && /^image\/(png|jpeg|gif|webp|avif)$/.test(file.mime ?? "") ? (
                        <img src={`/api/files/${file.id}/download?inline=1`} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
                      ) : (
                        <KindIcon file={file} size={44} />
                      )}
                    </div>
                    <div className="flex items-center gap-2 py-1.5 pr-1 pl-2.5">
                      <KindIcon file={file} size={16} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" title={file.name}>
                          {file.name}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {relativeDate(file.updatedAt)}
                          {file.ownerId === me.id ? "" : ` · ${file.ownerName}`}
                        </span>
                      </span>
                      {marks(file)}
                      {actionsButton(file)}
                    </div>
                    {tick(file, cn("absolute top-2 left-2", !checked.has(file.id) && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100"))}
                  </div>
                ))}
              </div>
            )}
          />
        </div>
      ) : (
        <VirtualList
          role="list"
          className="gs-sheet mx-3 min-h-0 @2xl:mx-6 flex-1"
          items={files}
          rowHeight={46}
          getKey={(f) => f.id}
          renderRow={(file) => (
            <div
              {...itemProps(file)}
              className={cn(
                "group grid h-full cursor-default items-center gap-3 border-b border-border px-3 text-sm outline-none",
                COLS,
                "hover:bg-surface-2 focus-visible:bg-surface-2",
                itemClass(file),
              )}
            >
              {tick(file)}
              <span className="flex min-w-0 items-center gap-3">
                <KindIcon file={file} />
                <span className="min-w-0">
                  <span className="block truncate font-medium" title={file.name}>
                    {file.name}
                  </span>
                  <span className="block truncate text-xs text-muted @2xl:hidden">
                    {relativeDate(file.updatedAt)}
                    {file.kind === "folder" ? "" : ` · ${formatBytes(file.size)}`}
                    {file.ownerId === me.id ? "" : ` · ${file.ownerName}`}
                  </span>
                </span>
                {marks(file)}
              </span>
              <span className={cn("truncate text-muted", WIDEST)}>{file.ownerId === me.id ? "me" : file.ownerName}</span>
              <span className={cn("truncate text-muted", WIDE)}>{relativeDate(file.updatedAt)}</span>
              <span className={cn("text-right tabular-nums text-muted", WIDE)}>{file.kind === "folder" ? "" : formatBytes(file.size)}</span>
              {actionsButton(file)}
            </div>
          )}
        />
      )}
      </div>

      {prefs.details && (
        <aside
          aria-label="Details"
          className="gs-glass absolute inset-y-0 right-0 z-20 flex w-80 max-w-full flex-col border-l border-border bg-surface shadow-xl @3xl:static @3xl:z-auto @3xl:w-72 @3xl:shadow-none @5xl:w-80"
        >
          <header className="flex items-center gap-2 border-b border-border py-2 pr-2 pl-4">
            {described && <KindIcon file={described} />}
            <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={described?.name}>
              {described ? described.name : "Details"}
            </h2>
            <IconButton label="Close details" onClick={() => setDriveViewPrefs({ details: false })}>
              <X size={15} />
            </IconButton>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {described ? (
              <FileDetailsList fileId={described.id} refresh={listing} />
            ) : (
              <p className="text-sm text-muted">
                {checked.size > 1 ? `${checked.size} items are ticked. Select one to see its details.` : "Select a file or folder to see its details."}
              </p>
            )}
          </div>
        </aside>
      )}
      </div>

      {moving && (
        <MoveDialog
          ids={[...checked]}
          onClose={() => setMoving(false)}
          onMove={(target) => {
            setMoving(false);
            void bulk([...checked], (id) => api(`/files/${id}`, { method: "PATCH", body: { parentId: target } }), (n) => `Moved ${count(n)}`);
          }}
        />
      )}

      {draggingFiles && (
        <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent/10 text-base font-medium text-accent">
          Drop files to upload
        </div>
      )}

      {uploads.length > 0 && (
        <section aria-label="Uploads" className="gs-glass gs-above-pill absolute bottom-4 right-4 z-20 w-80 rounded-xl border border-border bg-surface shadow-xl">
          <header className="flex items-center justify-between border-b border-border px-4 py-2">
            <h2 className="text-sm font-semibold">
              {uploads.some((u) => u.status === "uploading") ? `Uploading ${uploads.filter((u) => u.status === "uploading").length}` : "Uploads finished"}
            </h2>
            <IconButton
              label="Dismiss uploads"
              onClick={() => {
                uploads.forEach((u) => u.status === "uploading" && u.abort.abort());
                setUploads([]);
              }}
            >
              <X size={15} />
            </IconButton>
          </header>
          <ul className="max-h-60 space-y-3 overflow-y-auto p-4">
            {uploads.map((u) => (
              <li key={u.id}>
                <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                  <span className="truncate">{u.name}</span>
                  <span className={cn("shrink-0 text-xs tabular-nums", u.status === "error" ? "text-danger" : "text-muted")}>
                    {u.status === "error" ? "Failed" : u.status === "done" ? "Done" : `${Math.round(u.progress)}%`}
                  </span>
                </div>
                {u.status === "error" ? <p className="text-xs text-danger">{u.error}</p> : <ProgressBar value={u.progress} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      {menu && <MenuPopup key={menu.full ? "full" : "short"} x={menu.x} y={menu.y} align={menu.align} items={typeof menu.on !== "object" ? shortMenu(menu) : menu.shield ? anonymizerItems(menu.on) : menu.full ? menuItems(menu.on) : shortMenu(menu)} onClose={() => setMenu(null)} />}

      {takingOff && (
        <Dialog open onClose={() => setTakingOff(null)} title="Remove the anonymizer">
          <TakeOff file={takingOff} onClose={() => setTakingOff(null)}>
            {(go, busy) => (
              <>
                <Button onClick={() => setTakingOff(null)}>Cancel</Button>
                <Button variant="primary" disabled={busy} onClick={go}>
                  Remove
                </Button>
              </>
            )}
          </TakeOff>
        </Dialog>
      )}

      {templates && (
        <Dialog open onClose={() => setTemplates(false)} title="New from a template">
          <div className="space-y-4">
            {(["doc", "sheet", "slides"] as const).map((kind) => (
              <section key={kind}>
                <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted">{KIND_LABEL[kind]}s</h3>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {TEMPLATES.filter((t) => t.kind === kind).map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        className="block h-full w-full rounded-md border border-border px-3 py-2 text-left hover:border-accent hover:bg-surface-2"
                        onClick={() =>
                          act(async () => {
                            const { file } = await api<{ file: FileMeta }>("/files", { body: { name: t.name, kind: t.kind, parentId: folderId } });
                            setTemplates(false);
                            router.push(`${fileHref(file)}?template=${t.id}`);
                          })
                        }
                      >
                        <span className="block text-sm font-medium">{t.name}</span>
                        <span className="block text-xs text-muted">{t.description}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Dialog>
      )}
      {creating && (
        <NameDialog
          title={`New ${KIND_LABEL[creating].toLowerCase()}`}
          initial={creating === "folder" ? "Untitled folder" : `Untitled ${KIND_LABEL[creating].toLowerCase()}`}
          submitLabel="Create"
          onClose={() => setCreating(null)}
          onSubmit={async (name) => {
            const { file } = await api<{ file: FileMeta }>("/files", { body: { name, kind: creating, parentId: folderId } });
            if (file.kind === "folder") await reload();
            else router.push(fileHref(file));
          }}
        />
      )}
      {renaming && (
        <NameDialog
          title="Rename"
          initial={renaming.name}
          submitLabel="Rename"
          onClose={() => setRenaming(null)}
          onSubmit={async (name) => {
            await api(`/files/${renaming.id}`, { method: "PATCH", body: { name } });
            await reload();
          }}
        />
      )}
      {sharing && (
        <ShareDialog
          fileId={sharing.id}
          fileName={sharing.name}
          onClose={() => {
            setSharing(null);
            reload();
          }}
        />
      )}
      {history && (
        <VersionHistory
          fileId={history.id}
          kind={history.kind}
          canEdit={history.role === "owner" || history.role === "editor" || history.ownerId === me.id}
          onClose={() => setHistory(null)}
          onRestored={reload}
        />
      )}
    </div>
  );
}

function NameDialog({
  title, initial, submitLabel, onSubmit, onClose,
}: { title: string; initial: string; submitLabel: string; onSubmit: (name: string) => Promise<void>; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={title} width="max-w-sm">
      <form onSubmit={submit} className="space-y-4">
        <Input autoFocus aria-label="Name" value={name} maxLength={255} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
