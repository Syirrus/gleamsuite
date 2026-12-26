"use client";
import * as React from "react";
import type { MasterSlide } from "@gleamsuite/core";
import { ScaledSlide } from "./SlideView";
import type { SlideChange } from "@gleamsuite/core/slides";

/** Slides the proposed edits would add, change or delete, shown before and after. */
export function SlideAgentPreview({ changes, master, masterAfter, moved }: { changes: SlideChange[]; master: MasterSlide; masterAfter: MasterSlide; moved: boolean }) {
  const width = 300;
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted">
        {changes.length ? "Only slides that would change are shown. Nothing has been applied yet." : "The proposed edits leave every slide as it is."}
        {JSON.stringify(master) !== JSON.stringify(masterAfter) ? " The look of every slide would change; a few are shown." : ""}
        {moved ? " The order of the slides would also change." : ""}
      </p>
      {changes.map((c, i) => (
        <div key={i}>
          <p className="mb-1 text-sm font-medium">
            {c.after && c.before ? `Slide ${c.number}` : c.after ? `Slide ${c.number} (new)` : "Slide that would be deleted"}
          </p>
          <div className="flex flex-wrap gap-3">
            {c.before && (
              <figure className="m-0">
                <figcaption className="mb-1 text-xs text-muted">Now</figcaption>
                <ScaledSlide width={width} className="rounded border border-border" slide={c.before} master={master} number={c.number ?? 0} media="static" />
              </figure>
            )}
            {c.after && (
              <figure className="m-0">
                <figcaption className="mb-1 text-xs text-muted">After</figcaption>
                <ScaledSlide width={width} className="rounded border border-border" slide={c.after} master={masterAfter} number={c.number ?? 0} media="static" />
              </figure>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
