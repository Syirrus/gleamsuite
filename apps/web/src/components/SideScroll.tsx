"use client";
import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@gleamsuite/ui";

/** How much of an edge an arrow covers. */
const ARROW = 40;

/**
 * A row that scrolls sideways when it has too little room. It shows no scrollbar, which Firefox would draw on top of
 * what is in it: where something is out of view, that edge fades and shows an arrow, which also scrolls the row.
 */
export function SideScroll({ children, what, selected, className, rowClassName, arrowClassName, ...rest }: Omit<React.ComponentPropsWithoutRef<"div">, "onScroll"> & {
  /** What the arrows bring into view, for example "tabs". */
  what: string;
  /** Changes with the selected item, which has `aria-current` or `aria-selected`: it is then brought into view. */
  selected?: string;
  rowClassName?: string;
  /** The arrows, and the colour the edge fades into, as `from-…`. */
  arrowClassName: string;
}) {
  const row = React.useRef<HTMLDivElement>(null);
  const [more, setMore] = React.useState({ left: false, right: false });
  const measure = React.useCallback(() => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore((m) => (m.left === left && m.right === right ? m : { left, right }));
  }, []);
  React.useEffect(() => {
    const el = row.current;
    if (!el) return;
    measure();
    // The row's width changes with the window; its contents change as items appear (a table's tools, for one).
    const sizes = new ResizeObserver(measure);
    sizes.observe(el);
    const contents = new MutationObserver(measure);
    contents.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      sizes.disconnect();
      contents.disconnect();
    };
  }, [measure]);
  const shown = React.useRef(false);
  React.useEffect(() => {
    const el = row.current;
    const item = selected === undefined ? null : el?.querySelector<HTMLElement>('[aria-current="page"], [aria-selected="true"]');
    if (!el || !item) return;
    const [box, at] = [el.getBoundingClientRect(), item.getBoundingClientRect()];
    // Only this row moves: scrollIntoView would move the page as well.
    const by = at.left < box.left + ARROW ? at.left - box.left - ARROW : at.right > box.right - ARROW ? at.right - box.right + ARROW : 0;
    const calm = !shown.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (by) el.scrollBy({ left: by, behavior: calm ? "instant" : "smooth" });
    shown.current = true;
  }, [selected]);
  const step = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.75, behavior: "smooth" });
  const arrow = cn("absolute inset-y-0 flex w-10 items-center text-text from-55% to-transparent", arrowClassName);
  return (
    <div className={cn("relative", className)}>
      <div {...rest} ref={row} onScroll={measure} className={cn("gs-no-scrollbar flex", rowClassName)}>
        {children}
      </div>
      {more.left && (
        <button type="button" aria-label={`Show earlier ${what}`} onClick={() => step(-1)} className={cn(arrow, "left-0 justify-start bg-linear-to-r pl-1.5")}>
          <ChevronLeft size={18} />
        </button>
      )}
      {more.right && (
        <button type="button" aria-label={`Show more ${what}`} onClick={() => step(1)} className={cn(arrow, "right-0 justify-end bg-linear-to-l pr-1.5")}>
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}
