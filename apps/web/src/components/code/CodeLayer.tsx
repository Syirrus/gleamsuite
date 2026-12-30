"use client";
import * as React from "react";
import { carriesOn, useSwipe } from "@/components/app/gestures";
import { Slide, type Part } from "@/lib/motion";
import { CodePane } from "./CodePane";
import type { Code } from "./useCode";

/**
 * The program over the chat, on a phone. It is a real dialog, so the chat is out of reach meanwhile and Android's back
 * button leaves it, and it can be pulled down by its header.
 */
export function CodeLayer({ code, live, folderId }: { code: Code; live: string; folderId: string | null }) {
  const place = React.useRef<HTMLDialogElement>(null);
  const box = React.useRef<HTMLDivElement>(null);
  const [slide] = React.useState(() => new Slide(0));
  const closing = React.useRef(false);
  const done = React.useRef(code.close);
  React.useLayoutEffect(() => {
    done.current = code.close;
  });
  const parts = (): Part[] => [{ el: box.current!, pose: (at) => ({ transform: `translateY(${at * 100}%)` }) }];
  const go = React.useCallback((to: 0 | 1, o: { from?: number; speed?: number } = {}) => {
    if (!box.current) return;
    closing.current = to === 1;
    slide.go(parts(), to, { ...o, then: () => (to ? done.current() : slide.rest(0)) });
  }, [slide]);
  React.useLayoutEffect(() => {
    const el = place.current!;
    if (!el.open) el.showModal();
    go(0, { from: 1 });
    return () => {
      slide.rest();
      el.close();
    };
  }, [slide, go]);
  useSwipe(box, "y", (direction, target) => {
    if (closing.current || direction < 0 || !(target as Element | null)?.closest?.(".code-pane > header")) return null;
    const size = box.current!.offsetHeight;
    const start = slide.hold(parts());
    return {
      move: (by) => slide.move(Math.max(0, start + by / size)),
      end: (by, speed) => go(carriesOn(by, speed, size) ? 1 : 0, { speed: (speed * 1000) / size }),
    };
  });
  const close = () => !closing.current && go(1);
  return (
    <dialog
      ref={place}
      aria-label="Program"
      className="code-layer"
      onCancel={(e) => {
        // One that came from a dialog on top of this one is not meant for it.
        if (e.target !== place.current) return;
        e.preventDefault();
        close();
      }}
    >
      <div ref={box} tabIndex={-1} autoFocus>
        <CodePane code={code} live={live} phone onClose={close} folderId={folderId} />
      </div>
    </dialog>
  );
}
