"use client";
import * as React from "react";
import type { Wallpaper } from "@gleamsuite/core";
import { cn } from "@gleamsuite/ui";
import { wallpaperFill } from "@/lib/wallpaper";

const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, v));

/** How bright a photo is: the brightness its brighter parts reach, and the one its darker parts fall to (0 to 1). */
interface Tones {
  light: number;
  dark: number;
}
const tonesOf = new Map<string, Tones>();
/** Until a photo is measured, a typical daylight one. */
const TYPICAL: Tones = { light: 0.78, dark: 0.22 };

/** Reads a photo at a small size and finds where its brighter and darker parts sit. */
function measure(src: string): Promise<Tones | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => {
      try {
        const side = 48;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = side;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, side, side);
        const px = ctx.getImageData(0, 0, side, side).data;
        const lum: number[] = [];
        for (let i = 0; i < px.length; i += 4) lum.push((0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!) / 255);
        lum.sort((x, y) => x - y);
        // Not the very brightest or darkest pixels, which may be a small highlight: the level a fair share reaches.
        done({ light: lum[Math.floor(lum.length * 0.85)]!, dark: lum[Math.floor(lum.length * 0.15)]! });
      } catch {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = src;
  });
}

/**
 * How much to darken a photo in the dark theme, and how much to lighten it in the light one, so the theme's text stays
 * readable on it. The whole picture moves by the same amount, which keeps its contrast and colours: in the dark theme
 * it looks like the same view at dusk. A photo that is already dark (or light) is left nearly as it is.
 */
function toneFilters(t: Tones, shade: number) {
  // The shade already moves the picture toward the background; this adds what is still missing. In the light theme
  // the shade is a white veil, which reads as haze, so it is laid on lighter there (see .gs-wall-shade).
  const keep = 1 - shade / 100;
  const keepLight = 1 - (shade * LIGHT_SHADE) / 100;
  const dim = Math.max(0.45, Math.min(1, 0.32 / Math.max(0.01, keep * t.light)));
  const lift = Math.max(0.55, Math.min(1, 0.45 / Math.max(0.01, keepLight * (1 - t.dark))));
  return {
    dark: `brightness(${dim.toFixed(3)})`,
    // Lightening evenly is darkening the negative: 1 - lift × (1 - value) for every colour. Lifting toward white
    // also pales colours, so they get back a little of their strength, more the more the picture was lifted.
    light: `invert(1) brightness(${lift.toFixed(3)}) invert(1) saturate(${(1 + (1 - lift) * 0.6).toFixed(3)})`,
  };
}
/** How much of the chosen shade the light theme lays on: a white veil shows far more than a dark one. */
const LIGHT_SHADE = 0.55;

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
  const [tones, setTones] = React.useState<Tones | null>(() => (src ? tonesOf.get(src) ?? null : null));

  React.useEffect(() => {
    if (!src) return;
    const known = tonesOf.get(src);
    if (known) return setTones(known);
    let live = true;
    void measure(src).then((t) => {
      if (!t || !live) return;
      tonesOf.set(src, t);
      setTones(t);
    });
    return () => {
      live = false;
    };
  }, [src]);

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
  // Photos keep their own colours; the built-in gradients get a little more life.
  const soften = blur > 0 ? `blur(${blur.toFixed(1)}px)` : "";
  const tone = src ? toneFilters(tones ?? TYPICAL, wall.shade) : null;
  return (
    <div aria-hidden className={cn("gs-wallpaper pointer-events-none overflow-hidden bg-bg", contained ? "absolute inset-0" : "fixed inset-0 -z-10")}>
      <div ref={drift} className={cn("gs-wall-drift absolute", contained ? "-inset-4" : "-inset-12")}>
        <div
          // Fades in as it arrives, without waiting for the page's scripts; a new picture fades in again.
          key={src ?? fill.colours}
          className="gs-wall-in gs-wall-pic absolute inset-0 bg-cover bg-center"
          style={{
            // The built-in ones end in a plain colour, which only the shorthand accepts.
            ...(src ? { backgroundImage: `url("${src}")` } : { background: fill.colours }),
            // A blurred edge fades to nothing; the picture is drawn a little larger so its edges stay off screen.
            ["--wall-filter" as string]: src ? soften || "brightness(1)" : `${soften} saturate(${blur > 0 ? 1.3 : 1.1})`,
            ["--wall-dark" as string]: tone?.dark ?? "brightness(1)",
            ["--wall-light" as string]: tone?.light ?? "brightness(1)",
            transform: `scale(${(1.04 + wall.blur / 300).toFixed(3)})`,
          }}
        />
      </div>
      <div className="gs-wall-shade absolute inset-0 transition-[background-color] duration-500" style={{ ["--wall-shade" as string]: `${wall.shade}%`, ["--wall-shade-light" as string]: `${(wall.shade * LIGHT_SHADE).toFixed(1)}%` }} />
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
