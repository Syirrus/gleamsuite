"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import type { WebMedia } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";

/*
 * Photos found for an answer on Re:Search; videos are in WebVideos. Every picture comes through the workspace's own
 * server, so the sites they are on never see who is looking. A photo opens full size here.
 */

export const site = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Pictures that failed to load are dropped, so a dead link leaves no empty tile. */
function useLoadable(items: WebMedia[]) {
  const [broken, setBroken] = React.useState<Set<string>>(new Set());
  const ok = items.filter((m) => !broken.has(m.thumb));
  const drop = (m: WebMedia) => setBroken((b) => new Set(b).add(m.thumb));
  return [ok, drop] as const;
}

/** With fewer than five, the others grow so that no place stays empty. */
const FILLS: Record<number, string> = { 2: "col-span-2 row-span-2", 3: "@lg:row-span-2", 4: "last:col-span-2" };

/** One large photo and four small ones; a sixth or more shows as "+N" on the last, opening the viewer there. */
export function PhotoStrip({ media, max = 5 }: { media: WebMedia[]; max?: number }) {
  const [photos, drop] = useLoadable(media.filter((m) => m.kind === "photo"));
  const [open, setOpen] = React.useState<number | null>(null);
  if (!photos.length) return null;
  const shown = photos.slice(0, max);
  const more = photos.length - shown.length;
  return (
    <section aria-label="Photos">
      <ul className={cn("grid auto-rows-[84px] gap-2 @lg:auto-rows-[96px]", shown.length === 1 ? "grid-cols-2" : "grid-cols-2 @lg:grid-cols-4")}>
        {shown.map((m, i) => (
          <li key={m.thumb} className={cn("gs-card-in min-w-0", i === 0 && "col-span-2 row-span-2", i > 0 && FILLS[shown.length])} style={{ animationDelay: `${i * 60}ms` }}>
            <button
              type="button"
              onClick={() => setOpen(i)}
              title={m.title}
              className="group relative block size-full overflow-hidden rounded-xl border border-border bg-surface-2 transition duration-200 hover:-translate-y-0.5 hover:border-accent/60 hover:shadow-md"
            >
              <img src={m.thumb} alt={m.title} loading="lazy" referrerPolicy="no-referrer" onError={() => drop(m)} className="size-full object-cover transition duration-500 group-hover:scale-[1.04]" />
              {i === shown.length - 1 && more > 0 && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/45 text-lg font-semibold text-white">+{more}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {open !== null && <Viewer photos={photos} start={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** The full-size picture; one a site will not give out falls back to the thumbnail. */
function FullPhoto({ photo }: { photo: WebMedia }) {
  const [small, setSmall] = React.useState(!photo.full);
  return (
    <img
      src={small ? photo.thumb : photo.full}
      alt={photo.title}
      referrerPolicy="no-referrer"
      onClick={(e) => e.stopPropagation()}
      onError={() => setSmall(true)}
      className="gs-pop max-h-full max-w-full rounded-lg object-contain shadow-2xl"
    />
  );
}

/** A photo full size over the page, with the others a step away and the page it came from. */
function Viewer({ photos, start, onClose }: { photos: WebMedia[]; start: number; onClose: () => void }) {
  const [at, setAt] = React.useState(start);
  const close = React.useRef<HTMLButtonElement>(null);
  const m = photos[Math.min(at, photos.length - 1)]!;
  const step = React.useCallback((d: number) => setAt((i) => (i + d + photos.length) % photos.length), [photos.length]);
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, [onClose, step]);
  return createPortal(
    <div role="dialog" aria-modal aria-label={m.title} className="gs-rise fixed inset-0 z-[60] flex flex-col bg-black/85 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex justify-end">
        <button ref={close} type="button" aria-label="Close" className="flex size-9 items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        {photos.length > 1 && (
          <button type="button" aria-label="Previous photo" className="absolute left-0 z-10 flex size-10 items-center justify-center rounded-full bg-black/40 text-white hover:bg-white/15" onClick={(e) => (e.stopPropagation(), step(-1))}>
            <ChevronLeft size={20} />
          </button>
        )}
        <FullPhoto key={m.thumb} photo={m} />
        {photos.length > 1 && (
          <button type="button" aria-label="Next photo" className="absolute right-0 z-10 flex size-10 items-center justify-center rounded-full bg-black/40 text-white hover:bg-white/15" onClick={(e) => (e.stopPropagation(), step(1))}>
            <ChevronRight size={20} />
          </button>
        )}
      </div>
      <div className="mx-auto mt-3 flex max-w-2xl items-center gap-3 text-sm text-white/85" onClick={(e) => e.stopPropagation()}>
        <span className="min-w-0 truncate">{m.title}</span>
        <a href={m.page} target="_blank" rel="noreferrer noopener" className="inline-flex shrink-0 items-center gap-1 text-white hover:underline">
          {site(m.page)} <ExternalLink size={12} />
        </a>
        {photos.length > 1 && (
          <span className="shrink-0 tabular-nums text-white/60">
            {at + 1} / {photos.length}
          </span>
        )}
      </div>
    </div>,
    document.body,
  );
}
