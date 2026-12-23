import { describe, expect, it } from "vitest";
import { endChange, joinSpoken, spokenPiece, sureWords } from "../src/spoken";

const put = (text: string, said: string, from = text.length, to = from) => text.slice(0, from) + spokenPiece(text, from, to, said) + text.slice(to);

describe("spokenPiece", () => {
  it("goes into an empty field as it was said", () => expect(put("", " Add a slide. ")).toBe("Add a slide."));
  it("keeps a space from the word before", () => expect(put("Hello", "there")).toBe("Hello there"));
  it("adds none after a space, a new line or an opening bracket", () => {
    expect(put("Hello ", "there")).toBe("Hello there");
    expect(put("Hello\n", "there")).toBe("Hello\nthere");
    expect(put("Hello (", "there")).toBe("Hello (there");
  });
  it("fits between two words, and before punctuation", () => {
    expect(put("one three", "two", 4)).toBe("one two three");
    expect(put("one three", "two", 3)).toBe("one two three");
    expect(put("Hello.", "there", 5)).toBe("Hello there.");
  });
  it("takes the place of what is selected", () => expect(put("a red car", "blue", 2, 5)).toBe("a blue car"));
  it("knows letters of other alphabets", () => expect(put("Über", "alles", 0)).toBe("alles Über"));
  it("adds nothing when nothing was said", () => expect(put("Hello", "  ")).toBe("Hello"));
});

describe("sureWords", () => {
  it("waits for a second reading that agrees", () => {
    expect(sureWords("", "Add a")).toBe("");
    expect(sureWords("Add a", "Add a slide")).toBe("Add a");
  });
  it("trusts words that several more have followed", () => expect(sureWords("", "Add a slide about the costs")).toBe("Add a slide"));
  it("looks past case and punctuation, and leaves the last word's open", () => {
    expect(sureWords("add a slide.", "Add a slide, about costs.")).toBe("Add a slide");
  });
  it("never takes back how much was shown", () => expect(sureWords("one two", "one too three four", 3)).toBe("one too three"));
});

describe("endChange", () => {
  it("only adds when the text goes on", () => expect(endChange("Add a", "Add a slide")).toEqual({ cut: 0, add: " slide" }));
  it("takes back no more than what differs", () => expect(endChange("about costs.", "about costs, and")).toEqual({ cut: 1, add: ", and" }));
  it("keeps an emoji whole", () => expect(endChange("a😀", "a😁")).toEqual({ cut: 2, add: "😁" }));
});

describe("joinSpoken", () => {
  it("puts one space between", () => expect(joinSpoken("One. ", " Two.")).toBe("One. Two."));
  it("lets a sentence go on after a pause", () => {
    expect(joinSpoken("On Wednesday.", "because of the printers.")).toBe("On Wednesday because of the printers.");
    expect(joinSpoken("Wait...", "because")).toBe("Wait... because");
  });
});
