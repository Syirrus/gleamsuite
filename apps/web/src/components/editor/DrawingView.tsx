"use client";
import * as React from "react";
import { cleanDrawing, drawingUrl } from "@gleamsuite/core";

/** How often the picture follows the writing. Each shape shows up as it is finished, without redrawing all the time. */
const REDRAW_MS = 350;

/** The picture so far from a tool call that is still being written, or null while there is nothing to see. */
function soFar(json: string): string | null {
  const at = /"svg"\s*:\s*"/.exec(json);
  if (!at) return null;
  // The text is a JSON string without its end: what is escaped is put back, and a cut-off escape or tag is left out.
  const raw = json.slice(at.index + at[0].length).replace(/\\(?:u[0-9a-f]{0,3})?$/i, "");
  const svg = raw.replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (_, hex: string | undefined, c: string) => (hex ? String.fromCharCode(parseInt(hex, 16)) : c === "n" || c === "t" || c === "r" ? " " : c));
  try {
    return drawingUrl(cleanDrawing(svg.slice(0, svg.lastIndexOf(">") + 1)));
  } catch {
    return null;
  }
}

const frame = "block max-w-full rounded-lg border border-border bg-white object-contain p-2";

/** A drawing taking shape while the model writes it. */
export function LiveDrawing({ text }: { text: string }) {
  const latest = React.useRef(text);
  const [src, setSrc] = React.useState<string | null>(null);
  React.useEffect(() => {
    latest.current = text;
  }, [text]);
  React.useEffect(() => {
    let seen = "";
    const timer = setInterval(() => {
      if (latest.current === seen) return;
      seen = latest.current;
      const next = soFar(seen);
      if (next) setSrc(next);
    }, REDRAW_MS);
    return () => clearInterval(timer);
  }, []);
  return src && <img src={src} alt="The drawing so far" className={`gs-rise mt-1.5 h-36 ${frame}`} />;
}

/** A proposed drawing, small, beside its line in the list of changes. */
export function DrawingThumb({ svg, alt }: { svg: unknown; alt: string }) {
  const src = React.useMemo(() => {
    try {
      return drawingUrl(cleanDrawing(svg));
    } catch {
      return null;
    }
  }, [svg]);
  return src && <img src={src} alt={alt} className={`mt-2 max-h-40 ${frame}`} />;
}
