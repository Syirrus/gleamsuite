"use client";
import * as React from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { ListTree, X } from "lucide-react";
import { IconButton, cn } from "@gleamsuite/ui";

const KEY = "gleamsuite:docs-outline";

/**
 * The document outline: the headings, indented by level, in a column left of the page, which then centres in the
 * room that is left. Choosing a heading moves there. Open or closed is remembered in this browser, as Google Docs does.
 */
export function DocOutline({ editor }: { editor: Editor | null }) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setOpen(window.localStorage.getItem(KEY) === "1"), []);
  const toggle = (next: boolean) => {
    setOpen(next);
    window.localStorage.setItem(KEY, next ? "1" : "0");
  };

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return { headings: [] as { level: number; text: string; pos: number }[], at: -1 };
      const headings: { level: number; text: string; pos: number }[] = [];
      e.state.doc.descendants((node, pos) => {
        if (node.type.name === "heading") {
          const text = node.textContent.trim();
          if (text) headings.push({ level: Number(node.attrs.level) || 1, text, pos });
          return false;
        }
        // Headings sit at the top level or inside quotes and tables; nothing deeper needs a look.
        return node.isBlock && !node.isTextblock;
      });
      const from = e.state.selection.from;
      let at = -1;
      for (const [i, h] of headings.entries()) if (h.pos <= from) at = i;
      return { headings, at };
    },
  }) ?? { headings: [], at: -1 };

  const go = (pos: number) => {
    if (!editor || editor.isDestroyed) return;
    editor.chain().focus().setTextSelection(pos + 1).run();
    const dom = editor.view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  if (!open) {
    return (
      <div className="no-print absolute left-3 top-3 z-10 max-md:hidden">
        <IconButton label="Show document outline" onClick={() => toggle(true)}>
          <ListTree size={17} />
        </IconButton>
      </div>
    );
  }
  return (
    <nav
      aria-label="Document outline"
      className="no-print flex w-60 shrink-0 flex-col border-r border-border bg-surface max-md:hidden"
    >
      <div className="flex items-center justify-between border-b border-border py-1 pl-3 pr-1">
        <span className="text-sm font-medium">Outline</span>
        <IconButton label="Hide document outline" onClick={() => toggle(false)}>
          <X size={15} />
        </IconButton>
      </div>
      <div className="min-h-0 overflow-y-auto p-1.5">
        {state.headings.length === 0 ? (
          <p className="px-2 py-1.5 text-xs text-muted">Headings you add to the document appear here.</p>
        ) : (
          <ul>
            {state.headings.map((h, i) => (
              <li key={`${h.pos}-${i}`}>
                <button
                  type="button"
                  onClick={() => go(h.pos)}
                  style={{ paddingLeft: 8 + (Math.min(h.level, 4) - 1) * 12 }}
                  className={cn(
                    "block w-full truncate rounded-md py-1 pr-2 text-left text-sm hover:bg-surface-2",
                    h.level === 1 && "font-medium",
                    i === state.at && "bg-accent/10 text-accent",
                  )}
                  title={h.text}
                >
                  {h.text}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </nav>
  );
}
