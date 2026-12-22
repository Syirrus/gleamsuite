"use client";
import * as React from "react";

export interface CellChange {
  cell: string;
  before: string;
  after: string;
  /** What a formula that is there now shows. */
  showed?: string;
  /** What the new formula would show. */
  shows?: string;
}

const Shown = ({ value, error }: { value?: string; error?: boolean }) =>
  value ? <span className={error ? "block text-xs text-danger" : "block text-xs text-muted"}>shows {value}</span> : null;

/** Cell values the proposed edits would write, next to what is there now, plus edits that cannot be shown as values. */
export function SheetAgentPreview({ cells, more, other, drawings = [] }: { cells: CellChange[]; more: number; other: string[]; drawings?: { src: string; alt: string }[] }) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted">Nothing has been applied yet. Formulas are shown as written, with what they show underneath.</p>
      {drawings.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {drawings.map((d, i) => (
            <img key={i} src={d.src} alt={d.alt} className="max-h-48 max-w-full rounded-md border border-border bg-white p-2" />
          ))}
        </div>
      )}
      {cells.length > 0 && (
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="text-xs text-muted">
              <th className="border-b border-border py-1 pr-3 font-medium">Cell</th>
              <th className="border-b border-border py-1 pr-3 font-medium">Now</th>
              <th className="border-b border-border py-1 font-medium">After</th>
            </tr>
          </thead>
          <tbody>
            {cells.map((c) => (
              <tr key={c.cell}>
                <td className="border-b border-border py-1 pr-3 font-medium">{c.cell}</td>
                <td className="break-all border-b border-border py-1 pr-3 text-muted">{c.before || "(empty)"}
                  <Shown value={c.showed} error={c.showed?.startsWith("#")} />
                </td>
                <td className="break-all border-b border-border py-1">{c.after || "(empty)"}
                  <Shown value={c.shows} error={c.shows?.startsWith("#")} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more > 0 && <p className="text-xs text-muted">…and {more} more cells.</p>}
      {other.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted">Also proposed (shown after Apply)</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {other.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
