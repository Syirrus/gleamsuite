"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Ellipsis, FilePlus2, Library, Pencil, ScrollText, Trash2 } from "lucide-react";
import { formatBytes, type Research } from "@gleamsuite/core";
import { Menu, cn } from "@gleamsuite/ui";
import { KindIcon } from "@/components/drive/KindIcon";
import { PILL } from "@/components/editor/FactCheck";
import { MAKES, MakeDialog } from "./MakeDialog";
import { RenameDialog, useTrashResearch } from "./ResearchList";

/** What can be done with a topic, beside "Check the facts" over the box of its conversation. */
export function TopicTools({ data, onSources }: { data: Research; /** Shows the sources, where there is no room for them beside the conversation. */ onSources: () => void }) {
  const router = useRouter();
  const trash = useTrashResearch();
  const [making, setMaking] = React.useState<keyof typeof MAKES | null>(null);
  const [renaming, setRenaming] = React.useState(false);
  const { info } = data;
  return (
    <>
      <Menu
        trigger={
          <button type="button" className={PILL}>
            <FilePlus2 size={14} className="text-accent" /> Use it
          </button>
        }
        items={(Object.keys(MAKES) as (keyof typeof MAKES)[]).map((kind) => ({ label: MAKES[kind].label, icon: <KindIcon file={{ kind, mime: null }} size={15} />, onSelect: () => setMaking(kind) }))}
      />
      {info.sources > 0 && (
        <button type="button" title="Sources of this topic" onClick={onSources} className={cn(PILL, "@4xl:hidden")}>
          <Library size={14} className="text-accent" /> <span className="@max-[30rem]:sr-only">Sources</span> <span className="tabular-nums text-muted">{info.sources}</span>
        </button>
      )}
      <Menu
        align="end"
        trigger={
          <button type="button" aria-label="More for this topic" title="More" className={cn(PILL, "px-2")}>
            <Ellipsis size={14} />
          </button>
        }
        items={[
          { label: "All questions and answers", icon: <ScrollText size={15} />, onSelect: () => router.push(`/research/${info.id}`) },
          { label: "Download", icon: <Download size={15} />, hint: formatBytes(info.bytes), onSelect: () => (window.location.href = `/api/research/${info.id}/zip`) },
          { label: "Rename", icon: <Pencil size={15} />, onSelect: () => setRenaming(true) },
          { label: "Move to trash", icon: <Trash2 size={15} />, danger: true, separator: true, onSelect: () => void trash(info) },
        ]}
      />
      {making && <MakeDialog research={info} kind={making} onClose={() => setMaking(null)} />}
      {renaming && <RenameDialog research={info} onClose={() => setRenaming(false)} />}
    </>
  );
}
