"use client";
import * as React from "react";
import { Dialog, cn } from "@gleamsuite/ui";

/** Characters that are hard to type, grouped as in Google Docs' special characters, plus common emoji. */
export const CHARACTER_GROUPS: { name: string; chars: string }[] = [
  { name: "Symbols", chars: "©®™§¶†‡•·…‰′″°℃℉№℗℠✓✔✗✘★☆♥♦♣♠♪♫☀☁☂☎✉✂✏⌘⌥⏎⌫" },
  { name: "Punctuation", chars: "–—‘’‚“”„«»‹›¡¿‽※⁂⸮〃" },
  { name: "Currency", chars: "€£¥¢₹₽₩₪₺₫₱₦₴₲₡₵₸฿¤" },
  { name: "Arrows", chars: "←→↑↓↔↕↖↗↘↙⇐⇒⇑⇓⇔⇕➔➜➝➞↩↪↺↻⤴⤵" },
  { name: "Math", chars: "±×÷≈≠≡≤≥∞√∛∑∏∫∂∆∇∈∉∩∪⊂⊃⊆⊇∧∨¬∀∃∅∝∠⊥∥½⅓⅔¼¾⅛⅜⅝⅞¹²³⁴⁰ⁿ₀₁₂₃₄" },
  { name: "Greek", chars: "αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ" },
  { name: "Accented letters", chars: "àáâãäåæçèéêëìíîïñòóôõöøœùúûüýÿßÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØŒÙÚÛÜÝŸðþłŁšŠžŽčČćĆđĐ" },
  { name: "Emoji", chars: "😀😃😄😁😆😅😂🙂😉😊😍🤔😐😮😢😭😡👍👎👏🙌🙏💪👀🎉🎂🎁🔥⭐✨💡📌📎📅📈📉✅❌⚠️❗❓💬📝📚🏠🚗✈️☕🍕🌍🌱🐶🐱" },
];

/** A grid of the characters above; choosing one inserts it and leaves the dialog open for the next. */
export function SpecialCharactersDialog({ open, onClose, onInsert }: { open: boolean; onClose: () => void; onInsert: (char: string) => void }) {
  const [group, setGroup] = React.useState(0);
  const chars = React.useMemo(() => Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(CHARACTER_GROUPS[group]!.chars), (s) => s.segment), [group]);
  return (
    <Dialog open={open} onClose={onClose} title="Special characters" width="max-w-lg">
      <div className="mb-3 flex flex-wrap gap-1" role="tablist" aria-label="Groups">
        {CHARACTER_GROUPS.map((g, i) => (
          <button
            key={g.name}
            type="button"
            role="tab"
            aria-selected={i === group}
            onClick={() => setGroup(i)}
            className={cn("rounded-md px-2 py-1 text-xs hover:bg-surface-2", i === group ? "bg-accent/15 font-medium text-accent" : "text-muted")}
          >
            {g.name}
          </button>
        ))}
      </div>
      <div className="grid max-h-72 grid-cols-10 gap-1 overflow-y-auto">
        {chars.map((c, i) => (
          <button
            key={`${c}-${i}`}
            type="button"
            title={`Insert ${c}`}
            aria-label={`Insert ${c}`}
            onClick={() => onInsert(c)}
            className="flex aspect-square items-center justify-center rounded-md border border-border text-lg hover:border-accent hover:bg-accent/10"
          >
            {c}
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted">Each choice is inserted where the cursor is. The dialog stays open for more.</p>
    </Dialog>
  );
}

/** Today's date as Google Docs writes it from Insert > Date, in the reader's own date style. */
export const todayText = () => new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
