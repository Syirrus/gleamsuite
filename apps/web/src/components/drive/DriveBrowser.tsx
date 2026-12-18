"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronRight, Copy, Download, File as FileIcon, FileText, Folder, FolderPlus, History, Image as ImageIcon, MoreVertical,
  Pencil, Plus, Presentation, RotateCcw, Share2, Sparkles, Table2, Trash2, Undo2, Upload, Users, X,
} from "lucide-react";
import { fileHref, formatBytes, type FileKind, type FileMeta } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Input, Menu, MenuPopup, ProgressBar, Select, VirtualList, cn, useToast, type MenuItem } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";
import { editorFor, extOf } from "@/lib/importOnOpen";
import { ShareDialog } from "@/components/editor/ShareDialog";
import { VersionHistory } from "@/components/editor/VersionHistory";
import { useUser } from "@/components/shell/AppShell";
import { listingPath, type DriveQuery, type Listing } from "./query";
import { uploadFile } from "./upload";
import { AIPanel } from "@/components/editor/AIPanel";
import { createDriveAgent, runDriveOps, type DriveOp, type TreeItem } from "./agent";

const DRAG_TYPE = "application/x-gleamsuite-file";

const KIND_LABEL: Record<FileKind, string> = { folder: "Folder", doc: "Document", sheet: "Spreadsheet", slides: "Presentation", blob: "File" };

function KindIcon({ file, size = 18 }: { file: Pick<FileMeta, "kind" | "mime">; size?: number }) {
  switch (file.kind) {
    case "folder":
      return <Folder size={size} className="text-muted" fill="currentColor" fillOpacity={0.18} />;
    case "doc":
      return <FileText size={size} className="text-[#2b6cb0] dark:text-[#7fb2e5]" />;
    case "sheet":
      return <Table2 size={size} className="text-[#2f8f4e] dark:text-[#7fd09a]" />;
    case "slides":
      return <Presentation size={size} className="text-[#c0621a] dark:text-[#eda66b]" />;
    default:
      return file.mime?.startsWith("image/") ? <ImageIcon size={size} className="text-muted" /> : <FileIcon size={size} className="text-muted" />;
  }
}

interface UploadItem {
  id: number;
  name: string;
  progress: number;
  status: "uploading" | "done" | "error";
  error?: string;
  abort: AbortController;
}

type SortKey = "name" | "updatedAt" | "size";

const TITLES = { shared: "Shared with me", recent: "Recent", trash: "Trash" } as const;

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
  const [menu, setMenu] = React.useState<{ file: FileMeta; x: number; y: number } | null>(null);
  const [creating, setCreating] = React.useState<Exclude<FileKind, "blob"> | null>(null);
  const [renaming, setRenaming] = React.useState<FileMeta | null>(null);
  const [sharing, setSharing] = React.useState<FileMeta | null>(null);
  const [history, setHistory] = React.useState<FileMeta | null>(null);
  const [uploads, setUploads] = React.useState<UploadItem[]>([]);
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  const [draggingFiles, setDraggingFiles] = React.useState(false);
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const inTrash = query.view === "trash";
  const folderId = query.folderId ?? null;
  const isPlainFolder = !query.view && !query.q;
  // New items can be added at the top level or in folders the user can edit.
  const canAdd = isPlainFolder && (!listing.folder || listing.folder.role === "owner" || listing.folder.role === "editor");

  React.useEffect(() => setListing(initial), [initial]);

  const reload = React.useCallback(async () => {
    try {
      setListing(await api<Listing>(listingPath(query)));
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

  const move = (fileId: string, targetId: string | null) => {
    if (fileId === targetId) return;
    act(() => api(`/files/${fileId}`, { method: "PATCH", body: { parentId: targetId } }), "Moved");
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

  /** The organising assistant: the folder tree it works on, and the steps that take back what it last did. */
  const [tree, setTree] = React.useState<{ name: string; truncated: boolean; items: TreeItem[] } | null>(null);
  const [undo, setUndo] = React.useState<DriveOp[] | null>(null);
  /** Progress text while a full download is being prepared. */
  const [zipping, setZipping] = React.useState<string | null>(null);
  const loadTree = React.useCallback(async () => {
    setTree(await api(`/drive/tree${folderId ? `?folder=${encodeURIComponent(folderId)}` : ""}`));
  }, [folderId]);
  const assistant = React.useMemo(
    () =>
      tree
        ? createDriveAgent({
            rootId: folderId,
            rootName: tree.name,
            items: tree.items,
            truncated: tree.truncated,
            onApplied: async (steps) => {
              setUndo(steps);
              await Promise.all([reload(), loadTree()]);
            },
          })
        : null,
    [tree, folderId, reload, loadTree],
  );
  const undoAssistant = async () => {
    if (!undo) return;
    try {
      await runDriveOps(undo);
      setUndo(null);
      toast("The assistant's changes were undone");
    } catch (err) {
      toast(`Could not undo everything: ${errorMessage(err)}`, "error");
    }
    await Promise.all([reload(), tree ? loadTree() : Promise.resolve()]);
  };

  const menuItems = (file: FileMeta): MenuItem[] => {
    const owner = file.role === "owner" || file.ownerId === me.id;
    const editable = owner || file.role === "editor";
    if (inTrash) {
      return [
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
      { label: "Share", icon: <Share2 size={15} />, onSelect: () => setSharing(file), separator: true },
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

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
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
      <div className="flex flex-wrap items-center gap-3 px-6 pb-3 pt-5">
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-1 text-lg font-semibold">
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
                  move(e.dataTransfer.getData(DRAG_TYPE), null);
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
                        move(e.dataTransfer.getData(DRAG_TYPE), b.id);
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

        {inTrash && listing.files.length > 0 && (
          <Button
            variant="danger"
            onClick={() => {
              if (window.confirm("Delete everything in the trash forever? This cannot be undone.")) act(() => api("/trash", { method: "DELETE" }), "Trash emptied");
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
            {undo && (
              <Button onClick={() => void undoAssistant()} title="Takes back everything the assistant last changed here">
                <Undo2 size={15} /> Undo assistant changes
              </Button>
            )}
            {!query.view && !query.q && (
              <Button
                title="Describe how you want this folder organised. Nothing changes until you approve it."
                onClick={() => (tree ? setTree(null) : void loadTree().catch((err) => toast(errorMessage(err), "error")))}
              >
                <Sparkles size={15} /> Organise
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
                <Download size={15} /> {zipping ?? (folderId ? "Download folder" : "Download all")}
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
                { label: "Markdown file", icon: <FileText size={15} />, onSelect: () => void newMarkdown() },
                { label: "Folder", icon: <FolderPlus size={15} />, onSelect: () => setCreating("folder"), separator: true },
              ]}
            />
          </>
        )}
      </div>

      {!folderId && !inTrash && (
        <div className="flex flex-wrap items-center gap-2 px-6 pb-3">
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

      <div className="mx-6 grid grid-cols-[minmax(0,1fr)_9rem_8rem_6rem_2.5rem] items-center gap-3 border-b border-border px-3 pb-2">
        {sortHeader("name", "Name", "")}
        <span className="hidden text-xs font-semibold uppercase tracking-wide text-muted sm:block">Owner</span>
        {sortHeader("updatedAt", "Modified", "hidden sm:block")}
        {sortHeader("size", "Size", "hidden text-right sm:block")}
        <span />
      </div>

      {files.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <p className="text-base font-medium">
            {query.q ? "No files match your search" : inTrash ? "Trash is empty" : query.view === "shared" ? "Nothing has been shared with you yet" : "Nothing here yet"}
          </p>
          {canAdd && <p className="text-sm text-muted">Drop files here to upload them, or use New to create a document, spreadsheet or presentation.</p>}
        </div>
      ) : (
        <VirtualList
          role="list"
          className="mx-6 min-h-0 flex-1"
          items={files}
          rowHeight={46}
          getKey={(f) => f.id}
          renderRow={(file) => (
            <div
              role="listitem"
              tabIndex={0}
              draggable={!inTrash && (file.role === "owner" || file.ownerId === me.id)}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, file.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (file.kind === "folder" && e.dataTransfer.types.includes(DRAG_TYPE)) {
                  e.preventDefault();
                  setDropTarget(file.id);
                }
              }}
              onDragLeave={() => setDropTarget((t) => (t === file.id ? null : t))}
              onDrop={(e) => {
                if (file.kind !== "folder" || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                e.stopPropagation();
                setDropTarget(null);
                move(e.dataTransfer.getData(DRAG_TYPE), file.id);
              }}
              onClick={() => setSelected(file.id)}
              onDoubleClick={() => open(file)}
              onKeyDown={(e) => {
                if (e.key === "Enter") open(file);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelected(file.id);
                setMenu({ file, x: e.clientX, y: e.clientY });
              }}
              className={cn(
                "grid h-full cursor-default grid-cols-[minmax(0,1fr)_9rem_8rem_6rem_2.5rem] items-center gap-3 border-b border-border px-3 text-sm outline-none",
                "hover:bg-surface-2 focus-visible:bg-surface-2",
                selected === file.id && "bg-accent/10 hover:bg-accent/10",
                dropTarget === file.id && "bg-accent/15 ring-2 ring-inset ring-accent",
              )}
            >
              <span className="flex min-w-0 items-center gap-3">
                <KindIcon file={file} />
                <span className="truncate font-medium" title={file.name}>
                  {file.name}
                </span>
                {file.shared && <Users size={14} className="shrink-0 text-muted" aria-label="Shared" />}
              </span>
              <span className="hidden truncate text-muted sm:block">{file.ownerId === me.id ? "me" : file.ownerName}</span>
              <span className="hidden truncate text-muted sm:block">{relativeDate(file.updatedAt)}</span>
              <span className="hidden text-right tabular-nums text-muted sm:block">{file.kind === "folder" ? "" : formatBytes(file.size)}</span>
              <IconButton
                label={`Actions for ${file.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ file, x: r.right, y: r.bottom + 4 });
                }}
              >
                <MoreVertical size={16} />
              </IconButton>
            </div>
          )}
        />
      )}

      {draggingFiles && (
        <div className="pointer-events-none absolute inset-3 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-accent bg-accent/10 text-base font-medium text-accent">
          Drop files to upload
        </div>
      )}

      {uploads.length > 0 && (
        <section aria-label="Uploads" className="absolute bottom-4 right-4 z-20 w-80 rounded-xl border border-border bg-surface shadow-xl">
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

      {menu && <MenuPopup x={menu.x} y={menu.y} align="end" items={menuItems(menu.file)} onClose={() => setMenu(null)} />}

      {assistant && (
        <div className="fixed inset-y-0 right-0 z-30 flex shadow-2xl">
          <AIPanel
            collab={{ fileId: "", readOnly: false }}
            config={{ module: "drive", agent: assistant, getInput: () => assistant.getInput() }}
            onClose={() => setTree(null)}
          />
        </div>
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
          canManage={sharing.role === "owner" || sharing.ownerId === me.id}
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
