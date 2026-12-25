"use client";
import * as React from "react";
import { BookOpenText, Zap } from "lucide-react";
import { SEARCH_DEPTHS, searchAllowance, type SearchDepth } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";

/** How far each way of asking looks on the web. */
export const depthOf = (quick: boolean, depth: SearchDepth): SearchDepth => (quick ? "quick" : depth === "deep" ? "deep" : "standard");

const MODES = [
  { quick: true, label: "Quick", icon: Zap, title: "A short answer, for a recipe, a place or a simple fact" },
  { quick: false, label: "Research", icon: BookOpenText, title: "Reads more pages, keeps every source and lets you check the facts" },
];

/** Before the first question: a quick answer, or research. */
export function SearchModeSwitch({ quick, disabled, onChange }: { quick: boolean; disabled: boolean; onChange: (quick: boolean) => void }) {
  return (
    <div role="group" aria-label="What kind of answer" className="inline-flex shrink-0 gap-0.5 rounded-full border border-border bg-surface-2 p-0.5">
      {MODES.map((m) => {
        const on = m.quick === quick;
        return (
          <button
            key={m.label}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            title={m.title}
            onClick={() => onChange(m.quick)}
            className={cn("gs-mode inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors duration-200", on ? "bg-accent text-accent-fg shadow-sm" : "text-muted hover:text-text")}
          >
            <m.icon size={13} className="shrink-0" /> <span>{m.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** In research: read as much as the model can hold before answering. */
export function DeepButton({ depth, contextTokens, disabled, className, onChange }: { depth: SearchDepth; contextTokens?: number | null; disabled: boolean; className: string; onChange: (depth: SearchDepth) => void }) {
  const on = depth === "deep";
  const pages = (d: SearchDepth) => {
    const a = searchAllowance(d, contextTokens);
    return a.searches * a.pages;
  };
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={() => onChange(on ? "standard" : "deep")}
      title={`Deep: ${SEARCH_DEPTHS.find((d) => d.id === "deep")!.hint.toLowerCase()}. Reads up to ${pages("deep")} pages for each answer instead of ${pages("standard")}.`}
      className={className}
    >
      <svg viewBox="0 0 13 12" width={13} height={12} aria-hidden className="shrink-0">
        {[5, 8.5, 12].map((h, i) => (
          <rect key={h} x={i * 4.5} y={12 - h} width={3.5} height={h} rx={1} fill="currentColor" opacity={on || i < 2 ? 1 : 0.28} />
        ))}
      </svg>
      Deep
    </button>
  );
}
