"use client";
import * as React from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button, IconButton, Input } from "@gleamsuite/ui";
import { findKey, replaceMatches, setFind, showMatch } from "./find";

/** Find, and for editors replace, in the document. Sits at the top right of the page area. */
export function FindBar({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const found = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = findKey.getState(e.state);
      return { count: s?.matches.length ?? 0, current: s?.current ?? 0, matchCase: s?.matchCase ?? false };
    },
  });
  const [query, setQuery] = React.useState(() => {
    const { from, to, $from, $to } = editor.state.selection;
    // A match never spans paragraphs, so a selection that does is not offered as the text to find.
    if (!$from.sameParent($to)) return "";
    const picked = editor.state.doc.textBetween(from, to, " ");
    return picked.length <= 80 && !picked.includes("\n") ? picked : "";
  });
  const [replacement, setReplacement] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);
  const canEdit = editor.isEditable;

  React.useEffect(() => {
    input.current?.select();
  }, []);

  React.useEffect(() => {
    if (editor.isDestroyed) return;
    setFind(editor, { query });
    showMatch(editor);
  }, [editor, query]);

  // Closing the bar clears the highlights.
  React.useEffect(
    () => () => {
      if (!editor.isDestroyed) setFind(editor, { query: "" });
    },
    [editor],
  );

  const step = (by: number) => {
    setFind(editor, { current: found.current + by });
    showMatch(editor);
  };
  const close = () => {
    onClose();
    editor.commands.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter" && e.currentTarget === input.current) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  };

  return (
    <div role="search" aria-label="Find in document" className="docs-find" onKeyDown={onKey}>
      <div className="flex items-center gap-1">
        <Input
          ref={input}
          aria-label="Find"
          placeholder="Find"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 min-w-0 flex-1"
          spellCheck={false}
        />
        <span className="w-16 shrink-0 text-center text-xs text-muted" aria-live="polite">
          {query ? (found.count ? `${found.current + 1} of ${found.count}` : "None") : ""}
        </span>
        <IconButton label="Previous match" disabled={!found.count} onClick={() => step(-1)}>
          <ChevronUp size={15} />
        </IconButton>
        <IconButton label="Next match" disabled={!found.count} onClick={() => step(1)}>
          <ChevronDown size={15} />
        </IconButton>
        <IconButton label="Close find" onClick={close}>
          <X size={15} />
        </IconButton>
      </div>
      {canEdit && (
        <div className="mt-1.5 flex items-center gap-1">
          <Input
            aria-label="Replace with"
            placeholder="Replace with"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            className="h-8 min-w-0 flex-1"
            spellCheck={false}
          />
          <Button
            size="sm"
            disabled={!found.count}
            onClick={() => {
              replaceMatches(editor, replacement, false);
              showMatch(editor);
            }}
          >
            Replace
          </Button>
          <Button size="sm" disabled={!found.count} onClick={() => replaceMatches(editor, replacement, true)}>
            All
          </Button>
        </div>
      )}
      <label className="mt-1.5 flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={found.matchCase} onChange={(e) => setFind(editor, { matchCase: e.target.checked })} />
        Match case
      </label>
    </div>
  );
}
