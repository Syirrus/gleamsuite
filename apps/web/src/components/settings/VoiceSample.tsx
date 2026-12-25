"use client";
import * as React from "react";
import { Mic } from "lucide-react";
import type { VoiceShape } from "@gleamsuite/core";
import { useLessMotion } from "@/lib/textEffect";
import { Pens, voiceColours } from "@/lib/voiceInk";
import "@/components/editor/voice.css";

export const SHAPES: Record<VoiceShape, string> = { waves: "Waves", bars: "Bars" };
const HEIGHT = 30;
const EM = 17;

/** How a voice looks in the line behind the text, going on and on. */
export function VoiceSample({ shape }: { shape: VoiceShape }) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const still = useLessMotion();
  React.useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext("2d")!;
    let frame = 0;
    let colours = voiceColours(el.parentElement!);
    let looked = 0;
    const draw = (now: number) => {
      if (!still) frame = requestAnimationFrame(draw);
      // Another theme may have been chosen meanwhile.
      if (now - looked > 500) [looked, colours] = [now, voiceColours(el.parentElement!)];
      const [w, sharp] = [el.offsetWidth, Math.min(3, window.devicePixelRatio || 1)];
      if (el.width !== Math.round(w * sharp)) [el.width, el.height] = [Math.round(w * sharp), HEIGHT * sharp];
      g.setTransform(sharp, 0, 0, sharp, 0, 0);
      g.clearRect(0, 0, w, HEIGHT);
      const pens = new Pens();
      // Made of a few words, as someone would say them.
      for (let x = 0; x < w - 20; x += 62) {
        const long = Math.min(54, w - x);
        pens.write({ shape, twist: false, at: still ? null : now }, x, long, (u) => Math.sin((Math.PI * u) / long) * (0.55 + 0.35 * Math.sin(u / 7 + x)), HEIGHT * 0.7, EM, 1);
      }
      pens.draw(g, shape, EM, colours);
    };
    // Only while it can be seen.
    const watch = new IntersectionObserver(([at]) => {
      cancelAnimationFrame(frame);
      if (at!.isIntersecting) frame = requestAnimationFrame(draw);
    });
    watch.observe(el);
    return () => {
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [shape, still]);
  return (
    <div className="flex items-center gap-1.5 text-text" style={{ fontSize: EM }} aria-hidden>
      <span className="shrink-0">Your words</span>
      <canvas ref={canvas} className="min-w-0 max-w-44 flex-1" style={{ height: HEIGHT }} />
      <span className="grid size-[26px] shrink-0 place-items-center rounded-full bg-accent text-accent-fg">
        <Mic size={15} />
      </span>
    </div>
  );
}
