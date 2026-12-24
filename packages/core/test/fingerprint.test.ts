import { describe, expect, it } from "vitest";
import { fingerprint } from "../src/fingerprint";

describe("fingerprint", () => {
  it("is the same for the same text and another for the smallest change", () => {
    const text = "Slide 1\n  e1 title: The risks, and how often\n".repeat(400);
    expect(fingerprint(text)).toBe(fingerprint(`${text}`));
    expect(fingerprint(text)).not.toBe(fingerprint(text.replace("often", "oftem")));
    expect(fingerprint("ab")).not.toBe(fingerprint("ba"));
    expect(new Set(Array.from({ length: 5_000 }, (_, i) => fingerprint(`slide ${i}`))).size).toBe(5_000);
  });
});
