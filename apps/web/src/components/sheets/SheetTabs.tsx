"use client";
import * as React from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button, Dialog, IconButton, MenuPopup, cn } from "@gleamsuite/ui";
import { SideScroll } from "@/components/SideScroll";
import type { SheetStore } from "@gleamsuite/core/sheets";
import { useTopic } from "./store";

/** Tab colours offered in the tab menu, as in Google Sheets' Change color; null removes the colour. */
const TAB_COLORS: [string, string | null][] = [
  ["No tab color", null],
  ["Red", "#e06666"],
  ["Orange", "#f6b26b"],
  ["Yellow", "#ffd966"],
  ["Green", "#93c47d"],
  ["Teal", "#76a5af"],
  ["Blue", "#6fa8dc"],
  ["Purple", "#8e7cc3"],
  ["Pink", "#c27ba0"],
  ["Gray", "#999999"],
];

export function SheetTabs({ store }: { store: SheetStore }) {
  useTopic(store, "layout");
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ id: string; x: number; y: number } | null>(null);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const tabs = store.sheets;

  const finishRename = (id: string, name: string | null) => {
    setRenaming(null);
    if (name !== null) store.renameSheet(id, name);
    store.focusGrid();
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-t border-border bg-surface-2 px-2">
      {!store.readOnly && (
        <IconButton label="Add sheet" className="h-7 w-7" onClick={() => store.addSheet()}>
          <Plus size={16} />
        </IconButton>
      )}
      <SideScroll role="tablist" aria-label="Sheets" what="sheets" selected={store.activeSheet} className="min-w-0 flex-1" rowClassName="items-center gap-1 overflow-x-auto overflow-y-hidden" arrowClassName="from-surface-2">
        {tabs.map((tab) => {
          const active = tab.id === store.activeSheet;
          if (renaming === tab.id) {
            return (
              <input
                key={tab.id}
                autoFocus
                aria-label="Sheet name"
                defaultValue={tab.name}
                maxLength={60}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => finishRename(tab.id, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape") finishRename(tab.id, null);
                }}
                className="h-7 w-32 shrink-0 rounded-md border border-accent bg-surface px-2 text-sm focus:outline-none"
              />
            );
          }
          return (
            <div
              key={tab.id}
              className={cn(
                "flex h-7 shrink-0 items-center rounded-md text-sm",
                active ? "bg-surface font-medium text-accent shadow-sm" : "text-muted hover:bg-surface hover:text-text",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                style={tab.color ? { boxShadow: `inset 0 -3px 0 ${tab.color}` } : undefined}
                className={cn("h-full max-w-48 truncate pl-3", active && !store.readOnly ? "pr-1" : "pr-3")}
                // Keeps the formula being typed open, so a cell on this tab can be picked for it.
                onMouseDown={(e) => store.editing?.text.startsWith("=") && e.preventDefault()}
                onClick={() => {
                  store.setActiveSheet(tab.id);
                  if (!store.editing) store.focusGrid();
                }}
                onDoubleClick={() => !store.readOnly && setRenaming(tab.id)}
                onContextMenu={(e) => {
                  if (store.readOnly) return;
                  e.preventDefault();
                  setMenu({ id: tab.id, x: e.clientX, y: e.clientY });
                }}
              >
                {tab.name}
              </button>
              {active && !store.readOnly && (
                <button
                  type="button"
                  aria-label={`Options for ${tab.name}`}
                  aria-haspopup="menu"
                  className="mr-1 flex h-5 w-5 items-center justify-center rounded hover:bg-surface-2"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: tab.id, x: rect.left, y: rect.top - 8 });
                  }}
                >
                  <ChevronDown size={13} />
                </button>
              )}
            </div>
          );
        })}
      </SideScroll>
      {menu && (
        <MenuPopup
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Rename", onSelect: () => setRenaming(menu.id) },
            { label: "Duplicate", onSelect: () => store.duplicateSheet(menu.id) },
            ...TAB_COLORS.map(([name, color], i) => ({
              label: name,
              separator: i === 0,
              checked: (tabs.find((t) => t.id === menu.id)?.color ?? null) === color,
              icon: <span className="block size-3 rounded-full border border-border" style={{ background: color ?? "transparent" }} />,
              onSelect: () => store.setSheetColor(menu.id, color),
            })),
            { label: "Delete", danger: true, separator: true, disabled: tabs.length <= 1, onSelect: () => setDeleting(menu.id) },
          ]}
        />
      )}
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting ? store.sheetName(deleting) : "sheet"}?`}
        width="max-w-sm"
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting) store.deleteSheet(deleting);
                setDeleting(null);
              }}
            >
              Delete sheet
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          The cells, charts and formatting rules on this sheet are removed for everyone. Undo does not bring a deleted sheet back, but
          version history does.
          {deleting && store.chartsReading(deleting).length > 0 && " Charts on other sheets that show its cells go with it."}
        </p>
      </Dialog>
    </div>
  );
}
