import { describe, expect, it } from "vitest";
import { music } from "../src";

const { after, clock, lasting, mixed, movedTo, unmixed } = music;
const all = (s: string) => [...s].map((id) => ({ id }));
const said = (s: { id: string }[]) => s.map((x) => x.id).join("");

describe("the queue", () => {
  it("goes on, ends, or begins again", () => {
    expect(after(0, 3, "off", false)).toBe(1);
    expect(after(2, 3, "off", false)).toBeNull();
    expect(after(2, 3, "all", false)).toBe(0);
    expect(after(1, 3, "one", false)).toBe(1);
    expect([after(1, 3, "one", true), after(2, 3, "one", true)]).toEqual([2, 0]);
    expect(after(0, 0, "all", false)).toBeNull();
  });
  it("mixes what is to come, and nothing else", () => {
    const m = mixed(all("abcdefgh"), 2, () => 0);
    expect(said(m).slice(0, 3)).toBe("abc");
    expect(said(m)).not.toBe("abcdefgh");
    expect([...said(m)].sort().join("")).toBe("abcdefgh");
  });
  it("goes back to the order it had", () => {
    expect(unmixed(all("cadb"), 0, [..."abcd"])).toEqual({ songs: all("abcd"), at: 2 });
    // x was added and b taken out meanwhile.
    expect(unmixed(all("caxd"), 0, [..."abcd"])).toEqual({ songs: all("acxd"), at: 1 });
    // What plays was added itself.
    expect(unmixed(all("caxd"), 2, [..."abcd"])).toEqual({ songs: all("xacd"), at: 0 });
    // The same song twice.
    expect(said(unmixed(all("baba"), 1, [..."aabb"]).songs)).toBe("aabb");
    expect(unmixed([], 0, ["a"])).toEqual({ songs: [], at: 0 });
  });
  it("keeps to what plays when one is moved", () => {
    expect(movedTo(all("abcd"), 1, 3, 0)).toEqual({ songs: all("dabc"), at: 2 });
    expect(movedTo(all("abcd"), 1, 0, 3)).toEqual({ songs: all("bcda"), at: 0 });
    expect(movedTo(all("abcd"), 1, 1, 2)).toEqual({ songs: all("acbd"), at: 2 });
    expect(movedTo(all("abcd"), 0, 2, 3)).toEqual({ songs: all("abdc"), at: 0 });
    expect(movedTo(all("abcd"), 0, 2, 9)).toEqual({ songs: all("abcd"), at: 0 });
  });
  it("takes on a cover's colour only as far as text stays readable", () => {
    expect([music.wash("#f2b880", false), music.wash("#24519c", true)]).toEqual([62, 62]);
    for (const [tint, dark] of [["#101010", false], ["#3a0a0a", false], ["#fefefe", true], ["#f2b880", true]] as const) {
      const p = music.wash(tint, dark);
      expect(p, tint).toBeGreaterThan(5);
      expect(p, tint).toBeLessThan(62);
    }
    expect([music.wash(null, false), music.wash("red;}", true)]).toEqual([0, 0]);
  });
  it("says how long", () => {
    expect([clock(0), clock(71.9), clock(3671), clock(Number.NaN), clock(-3)]).toEqual(["0:00", "1:11", "1:01:11", "0:00", "0:00"]);
    expect([lasting(20), lasting(2_520), lasting(3_600), lasting(7_500)]).toEqual(["1 min", "42 min", "1 h", "2 h 5 min"]);
  });
});
