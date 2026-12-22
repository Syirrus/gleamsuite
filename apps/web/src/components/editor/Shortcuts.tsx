"use client";
import * as React from "react";
import { Keyboard } from "lucide-react";
import { Dialog, type MenuItem } from "@gleamsuite/ui";

export const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** A shortcut with the platform's modifier key, for example `mod("B")` is ⌘ + B on a Mac. */
export const mod = (key: string) => `${mac ? "⌘" : "Ctrl"} + ${key}`;
export const alt = mac ? "⌥" : "Alt";

export type ShortcutRows = [string, string][];

/**
 * The editor's list of keyboard shortcuts, opened from its menu or with Ctrl + / (⌘ + / on a Mac), as in Google's
 * editors.
 */
export function useShortcuts(rows: ShortcutRows): { item: MenuItem; dialog: React.ReactNode } {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key === "/") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return {
    item: { label: "Keyboard shortcuts", icon: <Keyboard size={14} />, shortcut: mod("/"), separator: true, onSelect: () => setOpen(true) },
    dialog: (
      <Dialog open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts" width="max-w-lg">
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
          {rows.map(([name, value]) => (
            <React.Fragment key={name}>
              <dt className="text-muted">{name}</dt>
              <dd className="text-right tabular-nums text-text">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </Dialog>
    ),
  };
}
