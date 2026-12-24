"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpenText, Download, Ellipsis, Pencil, ScrollText, Search, SearchCheck, Trash2 } from "lucide-react";
import { formatBytes, type ResearchInfo } from "@gleamsuite/core";
import { Button, Dialog, IconButton, Input, Menu, useToast } from "@gleamsuite/ui";
import { useAssistant } from "@/components/assistant/context";
import { ago } from "@/components/assistant/recentSearches";
import { errorMessage } from "@/lib/api";
import { renameResearch, trashResearch } from "@/lib/research";
import { CheckResearch } from "./CheckResearch";
import { FromThisBrowser, useResearch } from "./RecentResearch";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What it takes to move research to the trash, wherever that is done from. */
export function useTrashResearch(): (r: Pick<ResearchInfo, "id" | "title" | "questions" | "sources">) => Promise<boolean> {
  const toast = useToast();
  const { dropResearch } = useAssistant();
  return async (r) => {
    try {
      await trashResearch(r.id, true);
      dropResearch(r.id);
      toast(`Moved to the trash: “${r.title}”, ${plural(r.questions, "question")}${r.sources ? ` and ${plural(r.sources, "source")}` : ""}`, "info", {
        label: "Undo",
        onClick: () => void trashResearch(r.id, false).catch((err) => toast(errorMessage(err), "error")),
      });
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    }
  };
}

export function RenameDialog({ research, onClose, onDone }: { research: { id: string; title: string }; onClose: () => void; onDone?: (title: string) => void }) {
  const toast = useToast();
  const [title, setTitle] = React.useState(research.title);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = title.replace(/\s+/g, " ").trim();
    if (!name) return;
    try {
      await renameResearch(research.id, name);
      onDone?.(name);
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };
  return (
    <Dialog open onClose={onClose} title="Rename research">
      <form onSubmit={save} className="space-y-4">
        <Input value={title} maxLength={160} aria-label="Name" onChange={(e) => setTitle(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!title.trim()}>
            Rename
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** So many topics show at once; the rest are a click away. */
const FEW = 8;

/** Every topic there is, under the search box: a click goes on where it was left. */
export function Topics() {
  const { list, on, failed, reload } = useResearch();
  const { openResearch } = useAssistant();
  const router = useRouter();
  const trash = useTrashResearch();
  const [renaming, setRenaming] = React.useState<ResearchInfo | null>(null);
  const [checking, setChecking] = React.useState<string | null>(null);
  const [all, setAll] = React.useState(false);
  const [find, setFind] = React.useState("");

  if (!list)
    return failed ? (
      <div className="mt-10 text-center text-sm text-muted">
        <p>{failed}</p>
        <Button className="mt-3" onClick={reload}>
          Try again
        </Button>
      </div>
    ) : null;
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? list.filter((r) => words.every((w) => r.title.toLowerCase().includes(w))) : list;
  const rows = all || words.length ? found : found.slice(0, FEW);
  const bytes = list.reduce((n, r) => n + r.bytes, 0);

  return (
    <section aria-label="Your topics" className="@container mt-10">
      {list.length > 0 ? (
        <div className="gs-rise">
          <div className="mb-2 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2 px-1">
            <h2 className="flex items-center gap-2 text-sm font-medium">
              Your topics <span className="font-normal tabular-nums text-muted">{list.length}</span>
            </h2>
            {list.length > FEW && (
              <div className="relative order-last min-w-0 flex-1 basis-full @md:order-none @md:basis-40">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a topic" aria-label="Find a topic" className="h-8 pl-8 text-xs" />
              </div>
            )}
            <Button size="sm" variant="ghost" className="ml-auto text-muted hover:text-text" title={`One zip with everything, ${formatBytes(bytes)}. It opens without GleamSuite.`} onClick={() => (window.location.href = "/api/research/zip")}>
              <Download size={14} /> Download all
            </Button>
          </div>
          {!on && <p className="mb-2 px-1 text-xs text-muted">An admin switched saving research off. What was saved before stays until you delete it.</p>}
          {rows.length === 0 && <p className="px-1 py-4 text-sm text-muted">No topic is called that.</p>}
          <ul className="gs-glass divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface/70 backdrop-blur-sm empty:hidden">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-1 transition-colors hover:bg-surface-2">
                <button type="button" onClick={() => openResearch(r.id, r.title)} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pl-3.5 pr-1 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                    <BookOpenText size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{r.title}</span>
                    <span className="block truncate text-xs text-muted">
                      {plural(r.questions, "question")}
                      {r.sources > 0 && ` · ${plural(r.sources, "source")}`} · {ago(Date.parse(r.updatedAt))}
                    </span>
                  </span>
                </button>
                {r.sources > 0 && (
                  <IconButton label={`Check the facts of "${r.title}"`} className="text-accent" onClick={() => setChecking(r.id)}>
                    <SearchCheck size={17} />
                  </IconButton>
                )}
                <Menu
                  align="end"
                  trigger={
                    <IconButton label={`More for "${r.title}"`} className="mr-1.5 text-muted hover:text-text">
                      <Ellipsis size={16} />
                    </IconButton>
                  }
                  items={[
                    { label: "Continue", icon: <ArrowRight size={15} />, onSelect: () => openResearch(r.id, r.title) },
                    { label: "All questions and answers", icon: <ScrollText size={15} />, onSelect: () => router.push(`/research/${r.id}`) },
                    ...(r.sources > 0 ? [{ label: "Check the facts", icon: <SearchCheck size={15} />, onSelect: () => setChecking(r.id) }] : []),
                    { label: "Download", icon: <Download size={15} />, hint: formatBytes(r.bytes), onSelect: () => (window.location.href = `/api/research/${r.id}/zip`) },
                    { label: "Rename", icon: <Pencil size={15} />, onSelect: () => setRenaming(r) },
                    { label: "Move to trash", icon: <Trash2 size={15} />, danger: true, separator: true, onSelect: () => void trash(r) },
                  ]}
                />
              </li>
            ))}
          </ul>
          {!all && !words.length && list.length > FEW && (
            <button type="button" onClick={() => setAll(true)} className="mt-2 px-1 text-xs font-medium text-muted transition-colors hover:text-text">
              Show all {list.length} topics
            </button>
          )}
        </div>
      ) : (
        on && <p className="text-center text-xs text-muted">Topics you research are listed here, with their sources.</p>
      )}
      {on && <FromThisBrowser onDone={reload} />}
      {checking && <CheckResearch id={checking} onClose={() => setChecking(null)} />}
      {renaming && <RenameDialog research={renaming} onClose={() => setRenaming(null)} />}
    </section>
  );
}
