"use client";
import * as React from "react";
import type * as Y from "yjs";
import type { MasterSlide } from "@gleamsuite/core";
import type { VersionViewProps } from "@/components/editor/VersionPreview";
import { align } from "@/lib/align";
import { ScaledSlide } from "./SlideView";
import { readMaster, readSlides, type SlideData } from "@gleamsuite/core/slides";

type Entry =
  | { kind: "same"; then: SlideData; n: number }
  | { kind: "changed"; then: SlideData; n: number; now: SlideData; nowN: number; parts: string[] }
  /** Only in this version. */
  | { kind: "gone"; then: SlideData; n: number }
  /** Added since. */
  | { kind: "new"; now: SlideData; nowN: number };

function partsThatDiffer(a: SlideData, b: SlideData): string[] {
  const picture = (s: SlideData) => JSON.stringify([s.background, s.elements]);
  return [
    picture(a) !== picture(b) && "",
    a.notes !== b.notes && "The speaker notes differ.",
    (a.transition ?? "") !== (b.transition ?? "") && "The transition differs.",
    !!a.skip !== !!b.skip && (a.skip ? "Skipped when presenting in this version." : "Skipped when presenting now."),
  ].filter((x): x is string => x !== false);
}

function compareSlides(old: Y.Doc, now: Y.Doc): { entries: Entry[]; notes: string[] } {
  const then = readSlides(old);
  const today = readSlides(now);
  const place = new Map(today.map((s, i) => [s.id, i]));
  const entries: Entry[] = [];
  const kept = new Set(then.map((s) => s.id));
  let moved = false;
  for (const hunk of align(then.map((s) => s.id), today.map((s) => s.id))) {
    const add = (i: number) => {
      const slide = then[i]!;
      const j = place.get(slide.id);
      const parts = j === undefined ? [] : partsThatDiffer(slide, today[j]!);
      if (j === undefined) entries.push({ kind: "gone", then: slide, n: i + 1 });
      else if (parts.length) entries.push({ kind: "changed", then: slide, n: i + 1, now: today[j]!, nowN: j + 1, parts: parts.filter(Boolean) });
      else entries.push({ kind: "same", then: slide, n: i + 1 });
    };
    for (const i of hunk.a) {
      if (place.has(then[i]!.id)) moved = true;
      add(i);
    }
    for (const j of hunk.b) if (!kept.has(today[j]!.id)) entries.push({ kind: "new", now: today[j]!, nowN: j + 1 });
    for (const [i] of hunk.same) add(i);
  }
  const notes = [
    moved && "The order of the slides differs.",
    JSON.stringify(readMaster(old)) !== JSON.stringify(readMaster(now)) && "The theme, footer or slide numbers differ, which changes how every slide looks.",
  ].filter((x): x is string => !!x);
  return { entries, notes };
}

/** An earlier version of a presentation, slide by slide. Slides that differ are shown next to how they are now. */
export default function SlidesVersionView({ collab, now, marks, onChanges }: VersionViewProps) {
  const { entries, notes } = React.useMemo(() => compareSlides(collab.doc, now), [collab, now]);
  const masterThen = React.useMemo(() => readMaster(collab.doc), [collab]);
  const masterNow = React.useMemo(() => readMaster(now), [now]);
  const box = React.useRef<HTMLDivElement>(null);
  const at = React.useRef(-1);
  const [room, setRoom] = React.useState(0);
  const changed = entries.filter((e) => e.kind !== "same").length;

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth - 48));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  React.useEffect(() => {
    onChanges({
      count: changed + notes.length,
      notes,
      next: changed
        ? () => {
            at.current = (at.current + 1) % changed;
            box.current?.querySelectorAll("[data-ver]")[at.current]?.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        : undefined,
    });
  }, [changed, notes, onChanges]);

  // Side by side where there is room, else one above the other.
  const beside = room >= 640;
  const width = Math.min(480, beside ? (room - 24) / 2 : room);
  const picture = (slide: SlideData, master: MasterSlide, number: number, look: string, caption?: string) => (
    <figure className="m-0">
      {caption && <figcaption className="mb-1 text-xs text-muted">{caption}</figcaption>}
      <ScaledSlide width={width} className={`rounded border ${look}`} slide={slide} master={master} number={number} media="static" />
    </figure>
  );

  return (
    <div ref={box} className="h-full overflow-y-auto bg-bg px-6 py-5">
      {room > 0 && (
        <ol className="space-y-6">
          {entries.map((e) => {
            if (!marks) {
              return e.kind === "new" ? null : (
                <li key={e.then.id}>
                  <p className="mb-1 text-sm font-medium">Slide {e.n}</p>
                  {picture(e.then, masterThen, e.n, "border-border")}
                </li>
              );
            }
            if (e.kind === "new") {
              return (
                <li key={`new-${e.now.id}`} data-ver>
                  <p className="mb-1 text-sm font-medium text-danger">Slide {e.nowN} of the presentation now: added since. Restoring removes it.</p>
                  <div className="opacity-60">{picture(e.now, masterNow, e.nowN, "border-danger")}</div>
                </li>
              );
            }
            return (
              <li key={e.then.id} data-ver={e.kind === "same" ? undefined : true}>
                <p className="mb-1 text-sm font-medium">
                  Slide {e.n}
                  {e.kind === "gone" && ": not in the presentation now. Restoring brings it back."}
                  {e.kind === "changed" && ": changed since"}
                </p>
                {e.kind === "changed" ? (
                  <>
                    <div className="flex flex-wrap gap-6">
                      {picture(e.then, masterThen, e.n, "border-accent", "This version")}
                      {picture(e.now, masterNow, e.nowN, "border-border", "Now")}
                    </div>
                    {e.parts.length > 0 && <p className="mt-1 text-xs text-muted">{e.parts.join(" ")}</p>}
                  </>
                ) : (
                  picture(e.then, masterThen, e.n, e.kind === "gone" ? "border-accent" : "border-border")
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
