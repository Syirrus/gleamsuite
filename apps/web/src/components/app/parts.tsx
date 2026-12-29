"use client";
import * as React from "react";
import { ChevronLeft } from "lucide-react";
import { useApp } from "./context";

/** The bar of a screen that lies on top of another. `big` is its large title, for when that is out of sight. */
export function ScreenBar({ title, big, root, middle, children }: { title?: string; big?: string; /** In place of the title. */ middle?: React.ReactNode; /** Nothing lies below it in the web version. */ root?: boolean; children?: React.ReactNode }) {
  const { back, desk } = useApp();
  const bar = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const el = bar.current!;
    const large = el.parentElement?.querySelector(".app-scroll .app-big");
    if (!large) return;
    const watch = new IntersectionObserver(([seen]) => el.toggleAttribute("data-past", !seen!.isIntersecting), { root: large.closest(".app-scroll"), rootMargin: `${-el.offsetHeight}px 0px 0px` });
    watch.observe(large);
    return () => watch.disconnect();
    // The title comes with what it is the title of.
  }, [big]);
  return (
    <header ref={bar} className="app-bar">
      {desk && root ? (
        <span className="size-11 shrink-0" aria-hidden />
      ) : (
        <button type="button" className="app-ic" aria-label="Back" onClick={back}>
          <ChevronLeft size={26} strokeWidth={1.75} />
        </button>
      )}
      {middle ? <span className="flex min-w-0 flex-1 justify-center">{middle}</span> : <span className="app-bar-title" data-small={title === undefined || undefined} aria-hidden={title === undefined}>
        <span>{title ?? big}</span>
      </span>}
      {children ?? <span className="size-11 shrink-0" aria-hidden />}
    </header>
  );
}

export function Failed({ what, again }: { what: string; again: () => void }) {
  return (
    <div className="app-empty" style={{ minHeight: "50%" }}>
      <p>{what} could not be loaded. Check the connection, and that you can reach your GleamSuite from here.</p>
      <button type="button" className="app-btn" data-go onClick={again}>
        Try again
      </button>
    </div>
  );
}

export function ListGhost() {
  return (
    <div className="grid gap-6 px-[22px] pt-3" role="status" aria-label="Loading">
      {["w-3/5", "w-2/5", "w-1/2", "w-1/3"].map((w) => (
        <div key={w} className="flex items-center gap-3.5">
          <div className="app-ghost size-[42px] shrink-0 !rounded-[13px]" />
          <div className={`app-ghost h-4 ${w}`} />
        </div>
      ))}
    </div>
  );
}
