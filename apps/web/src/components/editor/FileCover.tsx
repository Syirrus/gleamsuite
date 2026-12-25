"use client";
import * as React from "react";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { uncover, useBackFromFile, useCover, useHome, type Covered } from "@/lib/inApp";

/** A file that is taking this long shows itself how it stands. */
const LONGEST = 10_000;

/** Where the content of a file will be. */
export const FileGhost = ({ kind }: { kind: string }) => (
  <div className="gs-file-ghost min-h-0 flex-1 overflow-hidden" data-kind={kind} aria-hidden>
    {kind === "slides" ? <i style={{ width: "100%", height: "auto", aspectRatio: "16 / 9" }} /> : ["62%", "94%", "88%", "91%", "47%", "93%", "85%", "70%"].map((width, i) => <i key={i} style={{ width: kind === "sheets" ? "100%" : width }} />)}
  </div>
);

/** The screen of a file that is on its way: its name, the way back, and where the content will be. */
export function FileScreenGhost({ file, onBack }: { file: Covered; onBack: () => void }) {
  return (
    <div className="flex h-full flex-col bg-bg text-text" role="status" aria-label={`Opening ${file.name}`}>
      <header className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 border-b border-border bg-surface px-2 py-1.5">
        <button type="button" aria-label="Back to the app" className="my-1 grid size-11 place-items-center rounded-full" onClick={onBack}>
          <ChevronLeft size={26} strokeWidth={1.75} />
        </button>
        <span className="truncate px-2 text-[15px] font-medium">{file.name}</span>
      </header>
      <FileGhost kind={file.href.split("/")[1]!} />
    </div>
  );
}

/**
 * Lies over a file that was opened from the app until the file can be seen, and then gives way to it. So the page is
 * never seen empty, or being put together.
 */
export function FileCover() {
  const cover = useCover();
  const [shown, setShown] = React.useState(cover);
  if (cover && cover !== shown) setShown(cover);
  const box = React.useRef<HTMLDivElement>(null);
  const home = useHome();
  const path = usePathname();
  const back = React.useRef(false);
  useBackFromFile();
  React.useEffect(() => {
    if (!cover) return;
    const t = setTimeout(uncover, LONGEST);
    return () => clearTimeout(t);
  }, [cover]);
  React.useEffect(() => {
    if (cover || !shown) return;
    const gone = () => setShown(null);
    if (document.documentElement.dataset.way) return gone();
    const fade = box.current!.animate({ opacity: [1, 0] }, { duration: 180, easing: "ease-out", fill: "both" });
    fade.finished.then(gone, () => {});
    return () => fade.cancel();
  }, [cover, shown]);
  // Turned back before the file's page was there: as soon as it is.
  React.useEffect(() => {
    if (!back.current || !cover || !cover.href.startsWith(path)) return;
    back.current = false;
    home.go();
  }, [path, cover, home]);
  if (!shown) return null;
  return (
    <div ref={box} className="fixed inset-0 z-[70]" style={{ pointerEvents: cover ? undefined : "none" }}>
      <FileScreenGhost
        file={shown}
        onBack={() => {
          if (window.location.pathname === shown.href.split(/[?#]/)[0]) home.go();
          else back.current = true;
        }}
      />
    </div>
  );
}
