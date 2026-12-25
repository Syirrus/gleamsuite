"use client";
import * as React from "react";
import { SEARCH_DEPTHS, searchAllowance, type SearchDepth } from "@gleamsuite/core";
import { Menu, cn } from "@gleamsuite/ui";

const levelOf = (depth: SearchDepth) => SEARCH_DEPTHS.findIndex((d) => d.id === depth) + 1;

/** Three bars, filled up to the depth: one for a quick look, all three for a deep search. */
function Meter({ level }: { level: number }) {
  return (
    <svg viewBox="0 0 13 12" width={13} height={12} aria-hidden className="shrink-0">
      {[5, 8.5, 12].map((h, i) => (
        <rect key={h} x={i * 4.5} y={12 - h} width={3.5} height={h} rx={1} fill="currentColor" opacity={i < level ? 1 : 0.28} />
      ))}
    </svg>
  );
}

/** The deeper the search, the stronger the colour, from a light tint to solid. */
const SHADE = ["border-accent/30 bg-accent/10 text-accent hover:border-accent/60", "border-accent/60 bg-accent/30 text-text hover:border-accent", "border-accent bg-accent text-accent-fg hover:opacity-90"];

/** How much the assistant reads on the web before it answers. The button always shows the depth in use. */
export function SearchDepthButton({
  depth, contextTokens, disabled, page, onChange,
}: {
  depth: SearchDepth;
  /** What the model can hold: a small one gets fewer pages than the depth allows. */
  contextTokens?: number | null;
  disabled: boolean;
  /** On Re:Search there is room for its name; in a side panel the bars and the colour say it. */
  page: boolean;
  onChange: (depth: SearchDepth) => void;
}) {
  const level = levelOf(depth);
  const label = SEARCH_DEPTHS[level - 1]!.label;
  const pages = (d: SearchDepth) => {
    const a = searchAllowance(d, contextTokens);
    return a.searches * a.pages;
  };
  const upTo = (n: number) => `up to ${n} page${n === 1 ? "" : "s"}`;
  return (
    <Menu
      heading="How much should it read before it answers?"
      items={SEARCH_DEPTHS.map((d, i) => ({
        label: d.label,
        hint: `${d.hint}. Reads ${upTo(pages(d.id))}.`,
        checked: d.id === depth,
        onSelect: () => onChange(d.id),
        // The same colours as the button, so what each choice will look like is clear beforehand.
        shortcut: (
          <span className={cn("inline-flex rounded-full border px-2 py-1", SHADE[i])}>
            <Meter level={i + 1} />
          </span>
        ),
      }))}
      trigger={
        <button
          type="button"
          disabled={disabled}
          aria-label={`Search depth: ${label}`}
          title={`${label} search: reads ${upTo(pages(depth))} before it answers. Click to change how deep it searches.`}
          className={cn("gs-aside inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-300", SHADE[level - 1])}
        >
          <Meter level={level} />
          {page && (
            <span>
              {label}
              <span className="@max-[30rem]:hidden"> search</span>
            </span>
          )}
        </button>
      }
    />
  );
}
