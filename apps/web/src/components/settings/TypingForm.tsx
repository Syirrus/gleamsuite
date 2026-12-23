"use client";
import { Field, Select } from "@gleamsuite/ui";
import { CURSOR_OPTIONS, useCursorOption, useTypingChoices, type CursorOption, type Letters } from "@/lib/smoothTyping";

const CURSOR: Record<CursorOption, { label: string; names: Record<string, string> }> = {
  speed: { label: "Glide speed", names: { quick: "Quick", normal: "Normal", relaxed: "Relaxed" } },
  blink: { label: "Blinking", names: { normal: "Normal", soft: "Soft", solid: "None" } },
  width: { label: "Width", names: { thin: "Thin", normal: "Normal", thick: "Thick" } },
  color: { label: "Colour", names: { text: "Text", accent: "Accent" } },
};

function CursorChoice({ option, disabled }: { option: CursorOption; disabled: boolean }) {
  const [value, set] = useCursorOption(option);
  const { label, names } = CURSOR[option];
  return (
    <Field label={label}>
      <Select className="w-full" value={value} disabled={disabled} onChange={(e) => set(e.target.value)}>
        {CURSOR_OPTIONS[option].map((o) => (
          <option key={o} value={o}>
            {names[o]}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** How typing looks. Takes effect at once and is kept in this browser, so there is nothing to save. */
export function TypingForm() {
  const { smooth, setSmooth, letters, setLetters, lettersWork, suited } = useTypingChoices();
  return (
    <section className="space-y-4 border-t border-border pt-8" aria-labelledby="typing-heading">
      <div className="space-y-1">
        <h2 id="typing-heading" className="text-sm font-medium">
          Typing
        </h2>
        <p className="text-sm text-muted">These choices take effect at once and are remembered in this browser.</p>
      </div>
      <label className="flex max-w-xl cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 accent-accent" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} />
        <span>
          <span className="font-medium">Smooth cursor</span>
          <span className="block text-xs text-muted">The cursor glides to its next place as you type.</span>
        </span>
      </label>
      <div className="grid max-w-xl grid-cols-2 gap-3 sm:grid-cols-4">
        {(Object.keys(CURSOR) as CursorOption[]).map((option) => (
          <CursorChoice key={option} option={option} disabled={!smooth} />
        ))}
      </div>
      {lettersWork && (
        <div className="max-w-xl">
          <Field label="New letters" hint="In documents and on slides.">
            <Select className="w-full" value={letters} onChange={(e) => setLetters(e.target.value as Letters)}>
              <option value="off">Appear at once</option>
              <option value="on">Fade in</option>
              <option value="ink">Ink: from the accent colour to the text colour</option>
            </Select>
          </Field>
        </div>
      )}
      {(smooth || letters !== "off") && !suited && (
        <p className="max-w-xl text-xs text-muted">Not in use on this device: it is a phone or tablet, which has a cursor of its own, or it is set to show less motion.</p>
      )}
    </section>
  );
}
