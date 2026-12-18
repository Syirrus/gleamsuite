"use client";
import * as React from "react";
import { cn } from "./cn";

export interface VirtualListProps<T> {
  items: T[];
  /** Fixed row height in pixels. */
  rowHeight: number;
  renderRow: (item: T, index: number) => React.ReactNode;
  getKey: (item: T, index: number) => string;
  /** Extra rows rendered above and below the viewport. */
  overscan?: number;
  className?: string;
  role?: string;
}

/**
 * Windowed list: only the rows inside the scroll viewport are mounted, so a
 * folder with 100k entries costs the same to render as one with 30.
 */
export function VirtualList<T>({
  items, rowHeight, renderRow, getKey, overscan = 8, className, role,
}: VirtualListProps<T>) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = React.useState(0);
  const [height, setHeight] = React.useState(600);

  React.useLayoutEffect(() => {
    const el = ref.current!;
    setHeight(el.clientHeight);
    const observer = new ResizeObserver(() => setHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const last = Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + overscan);

  const rows: React.ReactNode[] = [];
  for (let i = first; i < last; i++) {
    rows.push(
      <div
        key={getKey(items[i]!, i)}
        style={{ position: "absolute", top: i * rowHeight, left: 0, right: 0, height: rowHeight }}
      >
        {renderRow(items[i]!, i)}
      </div>,
    );
  }

  return (
    <div
      ref={ref}
      role={role}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className={cn("relative overflow-y-auto", className)}
    >
      <div style={{ height: items.length * rowHeight, position: "relative" }}>{rows}</div>
    </div>
  );
}
