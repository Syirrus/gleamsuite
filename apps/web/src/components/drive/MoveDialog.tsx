"use client";
import * as React from "react";
import { Folder } from "lucide-react";
import { Button, Dialog, cn } from "@gleamsuite/ui";
import { api } from "@/lib/api";
import type { TreeItem } from "./agent";

/** Picks the folder to move items to; `onMove` gets null for the top of My Drive. */
export function MoveDialog({ ids, onClose, onMove }: { ids: string[]; onClose: () => void; onMove: (target: string | null) => void }) {
  const [items, setItems] = React.useState<TreeItem[] | null>(null);
  const [target, setTarget] = React.useState<string | null>(null);
  React.useEffect(() => {
    api<{ items: TreeItem[] }>("/drive/tree")
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, []);
  const rows = React.useMemo(() => {
    const out: { id: string; name: string; depth: number }[] = [];
    const folders = (items ?? []).filter((i) => i.kind === "folder" && !ids.includes(i.id));
    const walk = (parent: string | null, depth: number) => {
      for (const f of folders.filter((x) => (x.parentId ?? null) === parent).sort((a, b) => a.name.localeCompare(b.name))) {
        out.push({ id: f.id, name: f.name, depth });
        if (depth < 20) walk(f.id, depth + 1);
      }
    };
    walk(null, 1);
    return out;
  }, [items, ids]);
  const row = (id: string | null, name: string, depth: number) => (
    <li key={id ?? "root"}>
      <button
        type="button"
        onClick={() => setTarget(id)}
        aria-pressed={target === id}
        style={{ paddingLeft: 12 + depth * 18 }}
        className={cn("flex w-full items-center gap-2 rounded-md py-1.5 pr-3 text-left text-sm hover:bg-surface-2", target === id && "bg-accent/15 font-medium text-accent hover:bg-accent/15")}
      >
        <Folder size={16} className="shrink-0" fill="currentColor" fillOpacity={0.18} />
        <span className="truncate">{name}</span>
      </button>
    </li>
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Move ${ids.length} ${ids.length === 1 ? "item" : "items"} to`}
      width="max-w-md"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onMove(target)}>
            Move here
          </Button>
        </>
      }
    >
      {items === null ? <p className="text-sm text-muted">Loading folders…</p> : <ul className="max-h-80 overflow-y-auto">{[row(null, "My Drive", 0), ...rows.map((r) => row(r.id, r.name, r.depth))]}</ul>}
    </Dialog>
  );
}
