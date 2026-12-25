import { describe, expect, it } from "vitest";
import { approveLabel, dayHeading, goalOf, greeting, shortWhen } from "../src/phone";

const call = (name: string, args: Record<string, unknown> = {}) => ({ id: name, name, arguments: args });

describe("what the app's button says", () => {
  it("names the action", () => {
    expect(approveLabel([call("move_items", { items: [1, 2], to: "Home" })])).toBe("Move them");
    expect(approveLabel([call("move_items", { items: [1], to: "Home" })])).toBe("Move it");
    expect(approveLabel([call("create_document", { name: "A" })])).toBe("Create it");
    expect(approveLabel([call("rename_items", { renames: [{}, {}] })])).toBe("Rename them");
    expect(approveLabel([call("star_items", { items: [1], starred: false })])).toBe("Remove the star");
    // Never softer than what happens.
    expect(approveLabel([call("trash_items", { items: [1] })])).toBe("Move to trash");
  });
  it("goes by what the plan is about, and does not pretend when it is several things", () => {
    expect(approveLabel([call("create_folder", { path: "Home" }), call("move_items", { items: [1, 2], to: "Home" })])).toBe("Move them");
    expect(approveLabel([call("create_folder", { path: "Home" })])).toBe("Create it");
    expect(approveLabel([call("move_items", { items: [1] }), call("trash_items", { items: [2] })])).toBe("Go ahead");
    expect(approveLabel([call("something_new")])).toBe("Go ahead");
  });
});

describe("when something was", () => {
  const now = new Date(2026, 11, 25, 9, 30);
  it("is said by calendar days, not by hours", () => {
    expect(dayHeading(new Date(2026, 11, 25, 0, 5), now)).toBe("Today");
    expect(dayHeading(new Date(2026, 11, 24, 23, 55), now)).toBe("Yesterday");
    expect(dayHeading(new Date(2026, 11, 20), now)).toBe("Last 7 days");
    expect(dayHeading(new Date(2026, 10, 3), now)).toBe("November");
    expect(dayHeading(new Date(2025, 10, 3), now)).toBe("November 2025");
    expect(shortWhen(new Date(2026, 11, 25, 8, 5), now)).toBe("08:05");
    expect(shortWhen(new Date(2026, 4, 3), now)).toBe("3 May");
  });
  it("greets by first name", () => {
    expect(greeting("Alex Kim", now)).toBe("Good morning, Alex");
    expect(greeting("", new Date(2026, 0, 1, 20))).toBe("Good evening");
  });
});

describe("where the feed should be", () => {
  // A window of 600 on a feed whose last exchange fills at least one window.
  const at = (question: number, end: number) => goalOf({ question, end, height: 600, max: Math.max(question + 600, end + 60) - 600 });
  it("puts a new question at the top and leaves it there while the answer fits below", () => {
    expect(at(1000, 1100)).toBe(980);
    expect(at(1000, 1500)).toBe(980);
  });
  it("follows the last line once the answer is longer, and only ever downwards", () => {
    let before = 0;
    for (let end = 1100; end < 3000; end += 37) {
      const now = at(1000, end);
      expect(now).toBeGreaterThanOrEqual(before);
      if (now > 980) expect(end - now).toBe(600 - 44);
      before = now;
    }
    expect(before).toBeGreaterThan(2000);
  });
  it("never leaves the feed", () => {
    expect(goalOf({ question: 5, end: 90, height: 600, max: 0 })).toBe(0);
    expect(goalOf({ question: 1000, end: 1100, height: 600, max: 700 })).toBe(700);
  });
});
