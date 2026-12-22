import { describe, expect, it } from "vitest";
import { JOB_MIN_RESERVE, admit, jobRequestLine, pastChange } from "../src";

const job = (id: string, userId: string, tokens: number) => ({ id, userId, tokens });

describe("admitting background tasks", () => {
  it("starts what fits in the pool and the person's bucket, oldest first", () => {
    const started = admit([job("r1", "a", 30_000)], [job("q1", "b", 40_000), job("q2", "b", 40_000)], { pool: 100_000, bucket: 60_000 });
    expect([...started]).toEqual(["q1"]);
  });

  it("does not hold room for a large task, so a smaller one behind it starts", () => {
    const started = admit([job("r1", "a", 50_000)], [job("big", "b", 80_000), job("small", "c", 10_000)], { pool: 100_000, bucket: null });
    expect([...started]).toEqual(["small"]);
  });

  it("always lets the oldest task start when nothing runs, however large", () => {
    expect([...admit([], [job("huge", "a", 500_000), job("next", "b", 1_000)], { pool: 100_000, bucket: 50_000 })]).toEqual(["huge"]);
  });

  it("never blocks someone with nothing running by their own bucket", () => {
    const started = admit([job("r1", "a", 10_000)], [job("q1", "b", 70_000)], { pool: 200_000, bucket: 50_000 });
    expect(started.has("q1")).toBe(true);
  });

  it("waits when the pool is full, even with an empty bucket", () => {
    expect(admit([job("r1", "a", 90_000)], [job("q1", "b", 20_000)], { pool: 100_000, bucket: 100_000 }).size).toBe(0);
  });

  it("counts every task as at least a small reserve", () => {
    const tiny = Array.from({ length: 10 }, (_, i) => job(`q${i}`, "a", 1));
    const started = admit([], tiny, { pool: JOB_MIN_RESERVE * 3, bucket: null });
    expect(started.size).toBe(3);
  });

  it("starts everything with no limits set", () => {
    expect(admit([job("r", "a", 1e6)], [job("q1", "a", 1e6), job("q2", "b", 1e6)], { pool: null, bucket: null }).size).toBe(2);
  });
});

describe("request line", () => {
  it("drops handed-over material and keeps the first line", () => {
    expect(jobRequestLine("Make slides\nfrom this\n<handoff_material>secret</handoff_material>")).toBe("Make slides");
    expect(jobRequestLine("x".repeat(300)).length).toBe(140);
  });
});

describe("pastChange", () => {
  it("tells a planned change as something that happened", () => {
    expect(pastChange('Create document "Notes" (240 words)')).toBe('Created document "Notes" (240 words)');
    expect(pastChange('Move to trash: "Old"')).toBe('Moved to trash: "Old"');
    expect(pastChange('Then open "Q3" and ask its assistant: Fill it in')).toBe('Handed on to "Q3": Fill it in');
    expect(pastChange("Bold A1:C1")).toBe("Bold A1:C1");
  });
});
