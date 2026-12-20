"use client";
import * as React from "react";
import type { Wallpaper } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { wallpaperFill } from "@/lib/wallpaper";

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

/**
 * The wallpaper itself: the picture, softened by its blur, under a shade of the theme's background and a light
 * vignette that gives it depth. `contained` draws it inside its parent, as a preview, with the blur scaled to the
 * preview's size; otherwise it fills the window behind the page and, with depth on, drifts a little as lists scroll
 * and as a phone tilts.
 */
export function WallpaperLayer({ wall, contained, scale = 1 }: { wall: Wallpaper; contained?: boolean; scale?: number }) {
  const fill = wallpaperFill(wall);
  const drift = React.useRef<HTMLDivElement>(null);
  const src = fill?.image;

  React.useEffect(() => {
    const el = drift.current;
    if (contained || !wall.depth || !el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let tiltX = 0;
    let tiltY = 0;
    let scrolled = 0;
    let frame = 0;
    let rest: { b: number; g: number } | null = null;
    const paint = () => {
      frame = 0;
      el.style.transform = `translate3d(${tiltX.toFixed(1)}px, ${(tiltY - scrolled).toFixed(1)}px, 0)`;
    };
    const queue = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    // Whatever list scrolls, the picture follows at a fraction of the speed, as something further away would.
    const onScroll = (e: Event) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t.scrollHeight - t.clientHeight < 120) return;
      scrolled = Math.min(30, t.scrollTop * 0.05);
      queue();
    };
    // Tilt is measured from how the phone is held, which slowly becomes the new resting angle.
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null) return;
      rest ??= { b: e.beta, g: e.gamma };
      rest.b += (e.beta - rest.b) * 0.02;
      rest.g += (e.gamma - rest.g) * 0.02;
      tiltX = clamp((rest.g - e.gamma) * 0.9, 18);
      tiltY = clamp((rest.b - e.beta) * 0.9, 18);
      queue();
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    const touch = matchMedia("(pointer: coarse)").matches;
    if (touch) window.addEventListener("deviceorientation", onTilt);
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("deviceorientation", onTilt);
      cancelAnimationFrame(frame);
      el.style.transform = "";
    };
  }, [contained, wall.depth]);

  if (!fill) return null;
  const blur = wall.blur * scale;
  return (
    <div aria-hidden className={cn("gs-wallpaper pointer-events-none overflow-hidden bg-bg", contained ? "absolute inset-0" : "fixed inset-0 -z-10")}>
      <div ref={drift} className={cn("gs-wall-drift absolute", contained ? "-inset-4" : "-inset-12")}>
        <div
          // Fades in as it arrives, without waiting for the page's scripts; a new picture fades in again.
          key={src ?? fill.colours}
          className="gs-wall-in absolute inset-0 bg-cover bg-center transition-[filter] duration-500 ease-out"
          style={{
            // The built-in ones end in a plain colour, which only the shorthand accepts.
            ...(src ? { backgroundImage: `url("${src}")` } : { background: fill.colours }),
            // A blurred edge fades to nothing; the picture is drawn a little larger so its edges stay off screen.
            filter: blur > 0 ? `blur(${blur.toFixed(1)}px) saturate(1.3)` : "saturate(1.1)",
            transform: `scale(${(1.04 + wall.blur / 300).toFixed(3)})`,
          }}
        />
      </div>
      <div className="absolute inset-0 transition-[background-color] duration-500" style={{ backgroundColor: `color-mix(in srgb, var(--bg) ${wall.shade}%, transparent)` }} />
      <div className="gs-wall-depth absolute inset-0" />
    </div>
  );
}

/**
 * Whether this device can only tilt the picture after the person allows it (iPhone and iPad). The request must come
 * from a tap, so the settings ask when depth is switched on.
 */
export async function allowTilt(): Promise<boolean> {
  const ask = (window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<"granted" | "denied"> } | undefined)?.requestPermission;
  if (!ask) return true;
  try {
    return (await ask()) === "granted";
  } catch {
    return false;
  }
}
