"use client";
import * as React from "react";
import { RotateCcw } from "lucide-react";
import { SQUISHES, TEXT_EFFECTS, VOICE_SHAPES, type TextEffect } from "@gleamsuite/core";
import { Button, cn } from "@gleamsuite/ui";
import { StreamedMarkdown } from "@/components/editor/StreamedMarkdown";
import { useVoice } from "@/lib/dictation";
import { useLessMotion, useSquish, useTextEffect, useVoiceShape } from "@/lib/textEffect";
import { SQUISH_NAMES, SquishSample } from "./SquishSample";
import { SHAPES, VoiceSample } from "./VoiceSample";

export const EFFECTS: Record<TextEffect, { name: string; about: string }> = {
  soft: { name: "Soft", about: "Words fade in gently. This is the standard effect." },
  slot: { name: "Slot machine", about: "Each letter spins like a drum and stops in its place." },
  fire: { name: "Fire", about: "Small flames burn behind the newest words." },
  rain: { name: "Rain", about: "Letters fall into place in random order, with small splashes." },
  assemble: { name: "Assemble", about: "Scattered letters fly together into words." },
  ember: { name: "Ember", about: "Letters arrive glowing and cool down." },
  ripple: { name: "Ripple", about: "The newest letters rise like the front of a wave." },
  scramble: { name: "Scramble", about: "Random letters settle into the right ones." },
  glitch: { name: "Glitch", about: "Colours split and jump for a moment, then line up." },
};

export const SAMPLE = `**Start with the edges.** Paint a strip about five centimetres wide along the ceiling and corners, then roll the rest in a W shape.

- Keep a wet edge so the strokes blend.
- Let the first coat dry for two to four hours.`;

/** The sample answer, written out from the start each time it is mounted. */
function Sample({ effect }: { effect: TextEffect }) {
  const [writing, setWriting] = React.useState(true);
  React.useEffect(() => {
    const done = setTimeout(() => setWriting(false), 50);
    return () => clearTimeout(done);
  }, []);
  return <StreamedMarkdown lively effect={effect} text={SAMPLE} streaming={writing} className="gs-answer text-sm leading-6 text-text" />;
}

// A label holds its hidden radio button: on its own that would land outside the scrolling area, and the browser would move the whole page to reach it.
const choice = (on: boolean) =>
  cn(
    "relative cursor-pointer rounded-full border px-3 py-1.5 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-accent",
    on ? "border-accent bg-accent/10 text-text" : "border-border text-muted hover:bg-surface-2 hover:text-text",
  );

/** How the person's voice is drawn into the line. Only where this workspace can listen at all. */
export function VoiceShapeForm() {
  const [shape, setShape] = useVoiceShape();
  if (!useVoice().voice) return null;
  return (
    <section className="space-y-4 border-t border-border pt-8" aria-labelledby="voice-shape-heading">
      <div className="space-y-1">
        <h2 id="voice-shape-heading" className="text-sm font-medium">
          Voice
        </h2>
        <p className="text-sm text-muted">How your voice looks in the text while you speak, until its words are there.</p>
      </div>
      <div role="radiogroup" aria-labelledby="voice-shape-heading" className="flex max-w-xl flex-wrap gap-2">
        {VOICE_SHAPES.map((s) => (
          <label key={s} className={choice(s === shape)}>
            <input type="radio" name="voice-shape" value={s} checked={s === shape} onChange={() => setShape(s)} className="sr-only" />
            {SHAPES[s]}
          </label>
        ))}
      </div>
      <div className="max-w-xl rounded-xl border border-border bg-surface p-4">
        <VoiceSample shape={shape} />
      </div>
    </section>
  );
}

/** What a long chat does when it is made shorter for the model. */
export function SquishForm() {
  const [kind, setKind] = useSquish();
  const [round, setRound] = React.useState(0);
  const still = useLessMotion();
  return (
    <section className="space-y-4 border-t border-border pt-8" aria-labelledby="squish-heading">
      <div className="space-y-1">
        <h2 id="squish-heading" className="text-sm font-medium">
          Compacting
        </h2>
        <p className="max-w-xl text-sm text-muted">When a chat gets too long for the model, what it reads again is made shorter. A few words of the chat are squished into the bar to show it. The chat you see stays complete.</p>
      </div>
      <div role="radiogroup" aria-labelledby="squish-heading" className="flex max-w-xl flex-wrap gap-2">
        {SQUISHES.map((s) => (
          <label key={s} className={choice(s === kind)}>
            <input type="radio" name="squish" value={s} checked={s === kind} onChange={() => setKind(s)} onClick={() => setRound((n) => n + 1)} className="sr-only" />
            {SQUISH_NAMES[s]}
          </label>
        ))}
      </div>
      <div className="max-w-xl space-y-3">
        <SquishSample round={round} look="page" className="rounded-3xl border border-border bg-surface shadow-sm" />
        <div className="flex justify-end">
          <Button variant="ghost" onClick={() => setRound((n) => n + 1)}>
            <RotateCcw size={14} className="shrink-0" /> Play again
          </Button>
        </div>
      </div>
      {still && <p className="max-w-xl text-xs text-muted">Not in use on this device: it is set to show less motion, so only the bar and the count change.</p>}
    </section>
  );
}

/** How the assistant's answers come in. Takes effect at once, so there is nothing to save. */
export function AnswerEffectForm() {
  const [effect, setEffect] = useTextEffect();
  const [round, setRound] = React.useState(0);
  const still = useLessMotion();
  return (
    <section className="space-y-4 border-t border-border pt-8" aria-labelledby="answer-effect-heading">
      <div className="space-y-1">
        <h2 id="answer-effect-heading" className="text-sm font-medium">
          Text effect
        </h2>
        <p className="text-sm text-muted">How the assistant’s answers appear while they are written. Takes effect at once, on all your devices.</p>
      </div>
      <div role="radiogroup" aria-labelledby="answer-effect-heading" className="flex max-w-xl flex-wrap gap-2">
        {TEXT_EFFECTS.map((e) => (
          <label key={e} className={choice(e === effect)}>
            <input
              type="radio"
              name="answer-effect"
              value={e}
              checked={e === effect}
              onChange={() => setEffect(e)}
              // Picking the same one again plays it again.
              onClick={() => setRound((n) => n + 1)}
              className="sr-only"
            />
            {EFFECTS[e].name}
          </label>
        ))}
      </div>
      <div className="max-w-xl rounded-xl border border-border bg-surface p-4">
        {/* As tall as the whole sample from the start, so the page below stays put while it plays. */}
        <div className="grid">
          <div className="invisible col-start-1 row-start-1" aria-hidden>
            <StreamedMarkdown text={SAMPLE} streaming={false} className="gs-answer text-sm leading-6" />
          </div>
          <div className="col-start-1 row-start-1 min-w-0">
            <Sample key={`${effect}-${round}`} effect={effect} />
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-xs text-muted">{EFFECTS[effect].about}</p>
          <Button variant="ghost" onClick={() => setRound((n) => n + 1)}>
            <RotateCcw size={14} className="shrink-0" /> Play again
          </Button>
        </div>
      </div>
      {still && <p className="max-w-xl text-xs text-muted">Not in use on this device: it is set to show less motion, so answers simply appear.</p>}
    </section>
  );
}
