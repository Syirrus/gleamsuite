/** A number on flip tiles: each digit flips down to the new figure when it changes, like a split-flap clock. */
export function FlipNumber({ value }: { value: number }) {
  const digits = String(Math.min(9999, Math.max(0, Math.round(value)))).padStart(2, "0").split("");
  return (
    <span className="inline-flex gap-px" aria-hidden>
      {digits.map((d, i) => (
        <span key={digits.length - i} className="gs-flap">
          <span key={d} className="gs-flip">
            {d}
          </span>
        </span>
      ))}
    </span>
  );
}
