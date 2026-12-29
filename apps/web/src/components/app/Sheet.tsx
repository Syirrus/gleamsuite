"use client";
import * as React from "react";
import { X } from "lucide-react";
import { Slide, type Part } from "@/lib/motion";
import { AppContext } from "./context";
import { carriesOn, useSwipe } from "./gestures";

/** Whether what the finger is on has a list that can still go down itself. */
function scrolled(target: EventTarget | null, box: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== box.parentElement; el = el.parentElement) if (el.scrollTop > 0) return true;
  return false;
}

/**
 * A sheet from the bottom. It is a real dialog, so the rest is out of reach meanwhile, and Escape or Android's back
 * button closes it. It can also be pulled down. On a wide page of the web version it comes in from the right, or with
 * `mid` in the middle.
 */
export function Sheet({ label, onClose, mid = false, scroll, children }: { label: string; onClose: () => void; mid?: boolean; /** A long list in it goes by how far it is scrolled. */ scroll?: boolean; children: React.ReactNode | ((close: () => void) => React.ReactNode) }) {
  const place = React.useRef<HTMLDialogElement>(null);
  const veil = React.useRef<HTMLDivElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const done = React.useRef(onClose);
  React.useLayoutEffect(() => {
    done.current = onClose;
  });
  const [slide] = React.useState(() => new Slide(0));
  const desk = !!React.useContext(AppContext)?.desk;
  const [wide] = React.useState(() => (desk || mid) && window.matchMedia("(min-width: 48rem)").matches);
  const side = wide && !mid;
  const middle = wide && mid;
  const parts = (): Part[] => [
    { el: box.current!, pose: (at) => (middle ? { transform: `translateY(${at * 18}px) scale(${1 - at * 0.03})`, opacity: String(Math.max(0, 1 - at * 1.6)) } : { transform: `${side ? "translateX" : "translateY"}(${at * 104}%)` }) },
    { el: veil.current!, pose: (at) => ({ opacity: String(1 - at) }) },
  ];
  const closing = React.useRef(false);
  const go = (to: 0 | 1, o: { from?: number; speed?: number } = {}) => {
    const el = place.current;
    // What was chosen here may have taken the whole screen away, and the sheet with it: a chat that went to the trash.
    if (!el) return;
    closing.current = to === 1;
    if (to) {
      // On its way out it is only a picture: what lies below can be used again at once. Opening it by the attribute
      // leaves it where it is, without the focus and without keeping the rest out of reach.
      el.close();
      el.setAttribute("open", "");
      el.dataset.leaving = "";
    }
    slide.go(parts(), to, { ...o, then: () => (to ? done.current() : slide.rest(0)) });
  };
  const act = React.useRef(go);
  React.useLayoutEffect(() => {
    act.current = go;
  });
  const close = React.useCallback(() => {
    if (!closing.current) act.current(1);
  }, []);
  React.useLayoutEffect(() => {
    const el = place.current!;
    if (!el.open) el.showModal();
    act.current(0, { from: 1 });
    return () => {
      slide.rest();
      el.close();
    };
  }, [slide]);
  useSwipe(box, "y", (direction, target) => {
    const el = box.current!;
    if (wide || closing.current || direction < 0 || scrolled(target, el)) return null;
    const size = el.offsetHeight;
    const start = slide.hold(parts());
    return {
      move: (by) => slide.move(start + by / size),
      end: (by, speed) => go(carriesOn(by, speed, size) ? 1 : 0, { speed: (speed * 1000) / size }),
    };
  });
  return (
    <dialog
      ref={place}
      aria-label={label}
      className="app-sheet-place"
      data-side={side || undefined}
      data-mid={middle || undefined}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div ref={veil} className="app-sheet-veil" onClick={close} />
      <div ref={box} className="app-sheet" data-mu-scroll={scroll || undefined}>
        {/* The focus starts here and not in a field, which would bring up the keyboard. */}
        <div className="app-grab" tabIndex={-1} autoFocus />
        {side && (
          <button type="button" className="app-ic app-sheet-x" aria-label="Close" onClick={close}>
            <X size={21} strokeWidth={1.75} />
          </button>
        )}
        {typeof children === "function" ? children(close) : children}
      </div>
    </dialog>
  );
}
