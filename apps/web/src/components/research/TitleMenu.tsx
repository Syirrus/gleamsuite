"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { BookOpenText, ChevronDown, Download, Pencil, ScrollText, SearchCheck, Trash2 } from "lucide-react";
import { formatBytes, type Research } from "@gleamsuite/core";
import { Menu, type MenuItem } from "@gleamsuite/ui";
import { KindIcon } from "@/components/drive/KindIcon";
import { MAKES, MakeDialog } from "./MakeDialog";
import { RenameDialog, useTrashResearch } from "./ResearchList";

/** The name of what is in front, in the bar. For a topic it opens what can be done with it. */
export function TitleMenu({ title, about, data, onCheck, onKeep }: {
  title: string;
  /** The line under it. */
  about: string;
  /** The topic as it is saved; null for what is none. */
  data: Research | null;
  /** Checks the facts of the whole topic. */
  onCheck: (() => void) | null;
  /** Makes a quick question a topic. */
  onKeep: (() => void) | null;
}) {
  const router = useRouter();
  const trash = useTrashResearch();
  const [making, setMaking] = React.useState<keyof typeof MAKES | null>(null);
  const [renaming, setRenaming] = React.useState(false);
  const info = data?.info;
  const items: MenuItem[] = info
    ? [
        ...(onCheck ? [{ label: "Check the facts", icon: <SearchCheck size={15} />, onSelect: onCheck }] : []),
        ...(Object.keys(MAKES) as (keyof typeof MAKES)[]).map((kind, i) => ({ label: `Make a ${MAKES[kind].label.toLowerCase()}`, icon: <KindIcon file={{ kind, mime: null }} size={15} />, separator: i === 0 && !!onCheck, onSelect: () => setMaking(kind) })),
        { label: "All questions and answers", icon: <ScrollText size={15} />, separator: true, onSelect: () => router.push(`/research/${info.id}`) },
        { label: "Download", icon: <Download size={15} />, shortcut: formatBytes(info.bytes), onSelect: () => (window.location.href = `/api/research/${info.id}/zip`) },
        { label: "Rename", icon: <Pencil size={15} />, onSelect: () => setRenaming(true) },
        { label: "Move to trash", icon: <Trash2 size={15} />, danger: true, separator: true, onSelect: () => void trash(info) },
      ]
    : onKeep
      ? [{ label: "Keep it in your topics", icon: <BookOpenText size={15} />, onSelect: onKeep }]
      : [];
  const inside = (
    <>
      <span>
        <span>{title}</span> {items.length > 0 && <ChevronDown size={14} className="shrink-0 text-muted" />}
      </span>
      <small>{about}</small>
    </>
  );
  return (
    <>
      {items.length ? (
        <Menu
          trigger={
            <button type="button" className="rs-title" title={title}>
              {inside}
            </button>
          }
          items={items}
        />
      ) : (
        <p className="rs-title" title={title}>
          {inside}
        </p>
      )}
      {making && info && <MakeDialog research={info} kind={making} onClose={() => setMaking(null)} />}
      {renaming && info && <RenameDialog research={info} onClose={() => setRenaming(false)} />}
    </>
  );
}
