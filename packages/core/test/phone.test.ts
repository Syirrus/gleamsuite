import { describe, expect, it } from "vitest";
import { KEYBOARD, approveLabel, onceDecided, dayHeading, goalOf, greeting, heightAbove, movedUp, shortWhen, spring, way } from "../src/phone";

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

describe("motion", () => {
  /** Where a feed that is 500 pixels away is after 100, 200 and 300 ms, drawn so often a second. */
  const drawn = (hz: number) => {
    let [at, speed] = [500, 0];
    const seen: number[] = [];
    for (let i = 1; i <= 0.3 * hz; i++) {
      ({ at, speed } = spring(at, speed, 1 / hz, 14));
      if (i % (hz / 10) === 0) seen.push(at);
    }
    return seen;
  };
  it("is the same on every screen, however often it draws", () => {
    const slow = drawn(60);
    for (const hz of [30, 90, 120, 240]) drawn(hz).forEach((at, i) => expect(at).toBeCloseTo(slow[i]!, 6));
  });
  it("sets off gently and comes to rest without swinging", () => {
    const { steps, duration, near } = way(0, 1, 0);
    const by = steps.slice(1).map((at, i) => at - steps[i]!);
    expect(steps[0]).toBe(0);
    expect(steps.at(-1)).toBe(1);
    expect(by.every((step) => step > 0)).toBe(true);
    // On a screen 390 pixels wide, no step is a jump.
    expect(by[0]! * 390).toBeLessThan(5);
    expect(Math.max(...by) * 390).toBeLessThan(22);
    expect(duration).toBeLessThan(600);
    expect(near).toBeLessThan(duration * 0.7);
  });
  it("goes on at the speed of the finger that let go", () => {
    const { steps } = way(0.6, 1, 4);
    expect((steps[1]! - steps[0]!) * 120).toBeCloseTo(4, 0);
  });
  it("never leaves the way, whatever the finger did", () => {
    for (const speed of [-14, -4, 0, 4, 14]) {
      expect(Math.max(...way(0.5, 1, speed).steps)).toBeLessThanOrEqual(1);
      expect(Math.min(...way(0.5, 0, speed).steps)).toBeGreaterThanOrEqual(0);
    }
    expect(way(1, 1, 0).steps).toEqual([1, 1]);
  });
});

describe("the keyboard of a phone", () => {
  it("moves as measured, picture by picture at 60 a second", () => {
    // Pixels of it that can be seen while it comes up, from a recording of an iPhone. It was on its way for 45 ms by then.
    const seen = [71, 126, 173, 213, 246, 272, 292, 306, 317, 325, 331, 336, 339, 341, 343, 344, 345, 346];
    const travel = 387;
    seen.forEach((px, i) => expect(Math.abs(347 - travel * spring(1, 0, 0.045 + i / 60, KEYBOARD.pull).at - px)).toBeLessThan(3));
  });
  it("is caught up with at once by what sets off a little later", () => {
    for (const [late, { from, speed }] of [[0.035, KEYBOARD.up], [0.025, KEYBOARD.down]] as const) {
      const { steps, duration } = way(from, 0, speed, KEYBOARD.pull);
      expect(duration).toBeLessThan(450);
      steps.slice(1).forEach((at, i) => expect(at).toBeLessThanOrEqual(steps[i]!));
      // From 25 ms on it is never more than a twelfth of the way off.
      steps.slice(3).forEach((at, i) => expect(Math.abs(at - spring(1, 0, late + (i + 3) / 120, KEYBOARD.pull).at)).toBeLessThan(0.08));
    }
  });
  it("leaves no empty strip above it where the phone counts its own bar twice", () => {
    // From the recording: 879 high below a bar of 47, and only 430 of it said to be seen.
    expect(heightAbove({ height: 430, offset: 0, full: 879, above: 47 })).toBe(477);
    // Smaller, with a larger bar.
    expect(heightAbove({ height: 793 - 336 - 56 - 59, offset: 0, full: 793, above: 59 })).toBe(793 - 336 - 56);
    // Moved up for the cursor, the app ends where it did.
    for (const offset of [0, 20, 47, 90]) expect(offset + heightAbove({ height: 430, offset, full: 879, above: 47 })).toBe(Math.max(477, 430 + offset));
  });
  it("moves the app only as far as it moved the page, and not by what it still says of the last time", () => {
    expect(movedUp({ offset: 40, left: 0, keyboard: true })).toBe(40);
    expect(movedUp({ offset: 433, left: 433, keyboard: true })).toBe(0);
    expect(movedUp({ offset: 120, left: 433, keyboard: true })).toBe(120);
    expect(movedUp({ offset: 433, left: 0, keyboard: false })).toBe(0);
    expect(movedUp({ offset: 0, left: 0, keyboard: true })).toBe(0);
    expect(movedUp({ offset: 0, left: 433, keyboard: true })).toBe(0);
  });
  it("is believed everywhere else", () => {
    for (const o of [
      { height: 879 - 402, offset: 0, full: 879, above: 47 }, // counted correctly
      { height: 477, offset: 0, full: 926, above: 0 }, // the app goes up to the edge
      { height: 200, offset: 0, full: 380, above: 546 }, // on its side
      { height: 879, offset: 0, full: 879, above: 47 }, // no keyboard
    ]) expect(heightAbove(o)).toBe(o.height);
  });
});

describe("an answer whose changes were decided on", () => {
  it("does not ask for a yes any more", () => {
    expect(onceDecided("I've proposed a document, \"Terra GPU check\", with the whole picture. Approve it and it's saved to your Drive.")).toBe("I've proposed a document, \"Terra GPU check\", with the whole picture.");
    expect(onceDecided("Three files go to Photos. They move once you approve.")).toBe("Three files go to Photos.");
  });
  it("is left alone otherwise", () => {
    for (const said of ["Approve it.", "The board has to approve the budget. It meets in May.", "It covers who may approve a request, and when.", "I made two folders. The invoices are in the first."]) expect(onceDecided(said)).toBe(said);
  });
});
