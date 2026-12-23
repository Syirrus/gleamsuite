import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { DOC_FRAGMENT, rowsAdded, slideAdded, textAdded } from "../src/index";

function doc(...blocks: [string, string][]): Y.Doc {
  const d = new Y.Doc();
  d.getXmlFragment(DOC_FRAGMENT).insert(
    0,
    blocks.map(([name, text]) => {
      const el = new Y.XmlElement(name);
      if (text) el.insert(0, [new Y.XmlText(text)]);
      return el;
    }),
  );
  return d;
}

describe("names of what the assistant added", () => {
  it("names text by its heading, or by its first words", () => {
    expect(textAdded(doc(["paragraph", "Here it is."], ["heading", "GPU options"], ["paragraph", "Three cards fit."]))).toBe("Before the assistant added “GPU options” (8 words)");
    expect(textAdded(doc(["paragraph", ""], ["paragraph", "Buy two lemons"]))).toBe("Before the assistant added “Buy two lemons”");
    const long = textAdded(doc(["paragraph", "word ".repeat(1500)]));
    expect(long).toMatch(/^Before the assistant added “word word .*…” \(1,500 words\)$/);
    expect(long.length).toBeLessThan(130);
    // The items of a list are counted one by one.
    const list = doc();
    const items = ["Rent", "Power", "Water"].map((text) => {
      const item = new Y.XmlElement("listItem");
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText(text)]);
      item.insert(0, [p]);
      return item;
    });
    const ul = new Y.XmlElement("bulletList");
    ul.insert(0, items);
    list.getXmlFragment(DOC_FRAGMENT).insert(0, [ul]);
    expect(textAdded(list)).toBe("Before the assistant added “Rent” (3 words)");
    expect(textAdded(doc(["image", ""]))).toBe("Before the assistant added to the end");
  });

  it("names rows and slides", () => {
    expect(rowsAdded([["Rent", "900"], ["", "Power"]], null)).toBe("Before the assistant added 2 rows: Rent, Power");
    expect(rowsAdded([["a"], ["b"], ["c"], ["d"]], "Costs")).toBe("Before the assistant added 4 rows to Costs: a, b, c, …");
    expect(rowsAdded([[""]], "Costs")).toBe("Before the assistant added 1 row to Costs");
    expect(slideAdded("Road\nmap ")).toBe("Before the assistant added the slide “Road map”");
    expect(slideAdded(" ")).toBe("Before the assistant added a slide");
  });
});
