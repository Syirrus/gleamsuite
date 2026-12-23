"use client";
import { useSmoothTyping } from "@/lib/smoothTyping";

/** How typing looks. Takes effect at once and is kept in this browser, so there is nothing to save. */
export function TypingForm() {
  const { on, suited, set } = useSmoothTyping();
  return (
    <section className="space-y-3 border-t border-border pt-8" aria-labelledby="typing-heading">
      <h2 id="typing-heading" className="text-sm font-medium">
        Typing
      </h2>
      <label className="flex max-w-xl cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 accent-accent" checked={on} onChange={(e) => set(e.target.checked)} />
        <span>
          <span className="font-medium">Smooth cursor</span>
          <span className="block text-xs text-muted">The cursor glides to its next place as you type. Letters still appear at once. Remembered in this browser.</span>
        </span>
      </label>
      {on && !suited && (
        <p className="max-w-xl text-xs text-muted">Not in use on this device: it is a phone or tablet, which has a cursor of its own, or it is set to show less motion.</p>
      )}
    </section>
  );
}
