"use client";
import * as React from "react";
import { drawChartsIn } from "./drawCharts";

export interface PreviewBlock {
  /** The block as HTML, serialized from the document itself. */
  html: string;
  change: "same" | "added" | "removed";
}

/** The document as it would read with the proposed edits applied; new blocks are marked, removed ones struck out. */
export function DocAgentPreview({ blocks }: { blocks: PreviewBlock[] }) {
  const changed = blocks.filter((b) => b.change !== "same").length;
  const text = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => drawChartsIn(text.current!), [blocks]);
  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        {changed
          ? "Green marks what is new or changed; red, struck through, is what would be removed. Nothing has been applied yet."
          : "The proposed edits leave the document as it is."}
      </p>
      <div ref={text} className="docs-content rounded-md border border-border bg-surface p-4">
        {blocks.map((b, i) => (
          <div
            key={i}
            className={b.change === "same" ? undefined : "my-1 rounded-sm pl-2"}
            style={
              b.change === "added"
                ? { borderLeft: "3px solid #2e9e6b", background: "color-mix(in srgb, #2e9e6b 12%, transparent)" }
                : b.change === "removed"
                  ? { borderLeft: "3px solid #c8553d", background: "color-mix(in srgb, #c8553d 10%, transparent)", textDecoration: "line-through", opacity: 0.65 }
                  : undefined
            }
            // The HTML comes from the editor's own serializer for nodes that passed its schema.
            dangerouslySetInnerHTML={{ __html: b.html }}
          />
        ))}
      </div>
    </div>
  );
}
