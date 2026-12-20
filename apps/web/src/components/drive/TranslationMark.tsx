"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import type { FileMeta } from "@gleamsuite/core";
import { MenuPopup, useToast, type MenuItem } from "@gleamsuite/ui";
import { api, errorMessage } from "@/lib/api";

interface Versions {
  versions: { id: string; name: string; language: string | null; behind: boolean }[];
}

/**
 * Marks a document that has linked translations, or is one. Clicking it lists the original and every language,
 * wherever in Drive each one is kept, and opens the one chosen.
 */
export function TranslationMark({ file }: { file: FileMeta }) {
  const router = useRouter();
  const toast = useToast();
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const t = file.translation;
  if (!t) return null;
  const label = "language" in t ? `${t.language} translation, linked to its original` : `Translated into ${t.languages.join(", ")}`;

  const open = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    try {
      const { versions } = await api<Versions>(`/files/${file.id}/translation`);
      const items: MenuItem[] = versions.length
        ? versions.map((v) => ({
            label: `${v.language ?? "Original"}${v.behind ? " (behind)" : ""}: ${v.name}`,
            checked: v.id === file.id,
            onSelect: () => router.push(`/docs/${v.id}`),
          }))
        : [{ label: "The original is no longer available", disabled: true }];
      setMenu({ x: r.left, y: r.bottom + 4, items });
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  };

  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-xs text-muted hover:bg-surface-2 hover:text-text"
        onClick={(e) => void open(e)}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Languages size={14} />
        {"language" in t ? <span className="max-w-24 truncate">{t.language}</span> : t.languages.length > 1 && <span>{t.languages.length}</span>}
      </button>
      {menu && <MenuPopup x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}
