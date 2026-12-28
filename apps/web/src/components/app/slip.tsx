"use client";
import * as React from "react";
import { Trash2 } from "lucide-react";
import { useToast } from "@gleamsuite/ui";
import { errorMessage } from "@/lib/api";
import { Slide, comeFrom, still, type Part } from "@/lib/motion";
import { trashResearch } from "@/lib/research";
import { marked } from "./chat";
import { useSwipe } from "./gestures";

/*
 * Rows that go to the trash with a swipe to the left. A short one shows a button, a long one does it at once; either
 * way there is an Undo. What has no way back is asked about first instead, see `ask`. While a row moves only the browser is at work: the list is drawn again once it is gone.
 */

/** How wide the button is, in pixels, as in app.css. */
const WIDE = 92;
/** From here on, in widths of the row, letting go is enough. */
const FULL = 0.5;
/** Several that go one after another share one message, and one Undo. */
const TOGETHER_MS = 9_000;
let batch: { ids: string[]; at: number; put?: Put } = { ids: [], at: 0 };

/** Puts one of the rows into the trash, or takes it out again. */
export type Put = (id: string, trashed: boolean) => Promise<unknown>;
const putChat: Put = (id, trashed) => trashResearch(id, trashed).then(() => marked(id, trashed));

const slides = new WeakMap<Element, Slide>();
const slideOf = (row: Element) => {
  const slide = slides.get(row) ?? new Slide(0);
  slides.set(row, slide);
  return slide;
};
const parts = (row: Element): Part[] => [{ el: row.firstElementChild as HTMLElement, pose: (at) => ({ transform: `translateX(${-at * 100}%)` }) }];
const rowOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-slip]") : null);

/** Whether such a row goes along with a swipe, so that the menu or the screen does not. */
export const rowTakes = (direction: 1 | -1, target: EventTarget | null) => {
  const row = rowOf(target);
  return !!row && (direction < 0 || row.hasAttribute("data-slid"));
};

/** `rows`: the ids in the list, in order. `put` is always the same one; without it the rows are chats. With `ask` nothing is put anywhere: the row goes back, and whoever uses this asks. `gone` are those not to be shown any more, before the server says so too. */
export function useSlips(list: React.RefObject<HTMLElement | null>, rows: string[], o: { on?: boolean; put?: Put; ask?: (id: string) => void; onGone?: (id: string) => void } = {}) {
  const put = o.put ?? putChat;
  const toast = useToast();
  const [gone, setGone] = React.useState<ReadonlySet<string>>(() => new Set());
  const open = React.useRef<HTMLElement | null>(null);
  const busy = React.useRef(new Set<string>());
  const onGone = React.useRef(o.onGone);
  React.useLayoutEffect(() => {
    onGone.current = o.onGone;
  });

  /* The rest of the list closes the gap, or makes room again. */
  const marks = React.useRef<{ tops: Map<Element, number>; scroll: number | null } | null>(null);
  const measure = (goes: boolean) => {
    const el = list.current;
    marks.current = el && { tops: new Map([...el.querySelectorAll<HTMLElement>(".app-slip, .app-day")].map((x) => [x, x.offsetTop])), scroll: goes ? el.scrollTop : null };
  };
  const shown = rows.filter((id) => !gone.has(id)).join();
  React.useLayoutEffect(() => {
    const [el, was] = [list.current, marks.current];
    marks.current = null;
    if (!el || !was) return;
    const moved = was.scroll === null ? 0 : el.scrollTop - was.scroll;
    const box = el.getBoundingClientRect();
    const all = [...el.querySelectorAll<HTMLElement>(".app-slip, .app-day")].map((x) => ({ x, top: was.tops.get(x), now: x.offsetTop, at: x.getBoundingClientRect() }));
    for (const { x, top, now, at } of all) {
      const by = top === undefined ? 0 : top - now + moved;
      const seen = (y: number) => y < box.bottom && y + at.height > box.top;
      if (top === undefined) comeFrom(x, -10, true);
      else if (Math.abs(by) > 0.5 && (seen(at.top) || seen(at.top + by))) comeFrom(x, by);
    }
  }, [shown, list]);

  // Once the list itself comes without it, there is nothing to hide: it may be restored somewhere else.
  const all = rows.join();
  React.useEffect(() => {
    const ids = new Set(all.split(","));
    setGone((was) => {
      const left = [...was].filter((id) => ids.has(id) || busy.current.has(id));
      return left.length === was.size ? was : new Set(left);
    });
  }, [all]);

  const rest = (row: HTMLElement) => {
    slideOf(row).rest(0);
    row.removeAttribute("data-slid");
    row.removeAttribute("data-full");
  };
  const close = React.useCallback((speed?: number) => {
    const row = open.current;
    open.current = null;
    if (row?.isConnected) slideOf(row).go(parts(row), 0, { speed, then: () => rest(row) });
  }, []);
  const show = (id: string, on: boolean) => setGone((was) => new Set(on ? [...was].filter((x) => x !== id) : [...was, id]));

  const undo = (ids: string[]) => {
    batch = { ids: [], at: 0 };
    measure(false);
    for (const id of ids) {
      show(id, true);
      put(id, false).catch((err) => toast(errorMessage(err), "error"));
    }
  };
  const remove = (row: HTMLElement, speed?: number) => {
    const id = row.dataset.slip!;
    if (busy.current.has(id)) return;
    if (o.ask) {
      close(speed && Math.max(0, -speed));
      return o.ask(id);
    }
    busy.current.add(id);
    if (open.current === row) open.current = null;
    row.dataset.slid = "";
    slideOf(row).go(parts(row), 1, { speed });
    void still().then(() => {
      measure(true);
      show(id, false);
    });
    put(id, true).then(
      () => {
        busy.current.delete(id);
        onGone.current?.(id);
        const ids = batch.put === put && Date.now() - batch.at < TOGETHER_MS ? [...batch.ids, id] : [id];
        batch = { ids, at: Date.now(), put };
        toast(ids.length > 1 ? `${ids.length} moved to the trash` : "Moved to the trash", "info", { label: "Undo", group: "trash", onClick: () => undo(ids) });
      },
      async (err) => {
        await still();
        busy.current.delete(id);
        measure(false);
        rest(row);
        show(id, true);
        toast(errorMessage(err), "error");
      },
    );
  };

  useSwipe(list, "x", (direction, target) => {
    const row = rowOf(target);
    const was = open.current;
    if (was && was !== row) close();
    if (!row || busy.current.has(row.dataset.slip!) || (direction > 0 && was !== row)) return null;
    const width = row.offsetWidth;
    const slide = slideOf(row);
    row.dataset.slid = "";
    const start = slide.hold(parts(row));
    const place = (by: number) => Math.max(0, start - by / width);
    open.current = row;
    return {
      move: (by) => {
        slide.move(place(by));
        row.toggleAttribute("data-full", place(by) > FULL);
      },
      end: (by, speed) => {
        const pace = (-speed * 1000) / width;
        if (place(by) > FULL && speed < 0.15) return remove(row, pace);
        row.removeAttribute("data-full");
        if (speed < -0.2 || (place(by) > WIDE / 2 / width && speed < 0.2)) slide.go(parts(row), WIDE / width, { speed: pace });
        else close(pace);
      },
    };
  });

  // Anything else that is done with the list puts the button away first.
  React.useEffect(() => {
    const el = list.current;
    if (!el) return;
    const tap = (e: MouseEvent) => {
      if (!open.current || (e.target instanceof Element && e.target.closest(".app-slip-go"))) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    const scroll = () => close();
    el.addEventListener("click", tap, true);
    el.addEventListener("scroll", scroll, { passive: true });
    return () => {
      el.removeEventListener("click", tap, true);
      el.removeEventListener("scroll", scroll);
    };
  }, [list, close]);
  const on = o.on ?? true;
  React.useEffect(() => {
    if (!on) close();
  }, [on, close]);

  // The same one all along, so that a row is drawn again only when something in it changes.
  const latest = React.useRef(remove);
  React.useLayoutEffect(() => {
    latest.current = remove;
  });
  const go = React.useCallback((row: HTMLElement) => latest.current(row), []);
  return { gone, remove: go };
}

/** One such row around its own button. `asks`: it is not moved to the trash, but removed once they said so. */
export function Slip({ id, title, asks, as: Tag = "div", onRemove, children }: { id: string; title: string; asks?: boolean; as?: "div" | "li"; onRemove: (row: HTMLElement) => void; children: React.ReactNode }) {
  return (
    <Tag className="app-slip" data-slip={id}>
      <div className="app-slip-in">
        {children}
        <button type="button" className="app-slip-go" aria-label={asks ? `Remove ${title}` : `Move ${title} to the trash`} onClick={(e) => onRemove(e.currentTarget.closest<HTMLElement>("[data-slip]")!)}>
          <span>
            <Trash2 size={20} strokeWidth={1.75} /> {asks ? "Remove" : "Delete"}
          </span>
        </button>
      </div>
    </Tag>
  );
}
