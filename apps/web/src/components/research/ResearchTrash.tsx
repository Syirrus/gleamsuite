"use client";
import * as React from "react";
import Link from "next/link";
import { BookOpenText, RotateCcw, Trash2 } from "lucide-react";
import { formatBytes } from "@gleamsuite/core";
import { Button, useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { deleteResearch, trashResearch } from "@/lib/research";
import { useResearch } from "./RecentResearch";
import { plural } from "./ResearchList";

/** Research waiting in the trash, above the files there. Says how much there is, so the trash knows it is not empty. */
export function ResearchTrash({ onCount }: { onCount: (n: number) => void }) {
  const toast = useToast();
  const { list } = useResearch(true);
  const count = list?.length ?? 0;
  React.useEffect(() => onCount(count), [count, onCount]);
  if (!list?.length) return null;
  const fail = (err: unknown) => toast(errorMessage(err), "error");
  return (
    <section aria-label="Research in the trash" className="px-3 pb-4 @2xl:px-6">
      <h2 className="mb-1 px-1.5 text-xs font-medium text-muted">Research</h2>
      <ul className="divide-y divide-border border-y border-border">
        {list.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1.5 py-2 text-sm">
            <BookOpenText size={16} className="shrink-0 text-muted" />
            <Link href={`/research/${r.id}`} className="min-w-0 flex-1 basis-40 truncate font-medium hover:underline">
              {r.title}
            </Link>
            <span className="text-xs text-muted">
              {plural(r.questions, "question")} · {formatBytes(r.bytes)}
            </span>
            <Button size="sm" variant="ghost" onClick={() => trashResearch(r.id, false).then(() => toast("Restored"), fail)}>
              <RotateCcw size={14} /> Restore
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-danger"
              onClick={() => {
                if (window.confirm(`Delete “${r.title}” forever, with everything saved in it? This cannot be undone.`)) deleteResearch(r.id).then(() => window.dispatchEvent(new Event("gs:quota")), fail);
              }}
            >
              <Trash2 size={14} /> Delete forever
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
