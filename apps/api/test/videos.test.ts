import { describe, expect, it } from "vitest";
import { clock, named, pickVideos, seconds, withLead } from "../src/websearch";

const yt = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, "x")}`;
const all = ["youtube", "bing videos", "brave.videos"];
const target = (path: string) => new URL(path, "http://x").searchParams.get("u");

describe("video lengths", () => {
  it("reads every way engines write them", () => {
    expect(seconds("02:06")).toBe(126);
    expect(seconds("1:02:06")).toBe(3726);
    expect(seconds(176)).toBe(176);
    expect(seconds("176.0")).toBe(176);
    for (const none of ["0.0", 0, "", null, undefined, "None", "LIVE", "a:b"]) expect(seconds(none)).toBe(null);
  });
  it("writes them one way", () => {
    expect([clock(9), clock(126), clock(3726)]).toEqual(["0:09", "2:06", "1:02:06"]);
  });
});

describe("whether a title names the subject", () => {
  it("ignores filler and word endings", () => {
    expect(named("Painting Walls Like a Professional", "how to paint a wall")).toBe(1);
    expect(named("How to replace a broken screen on a Realme C35", "how to replace a kitchen tap")).toBeCloseTo(1 / 3);
  });
  it("works beyond English", () => {
    expect(named("Fahrradschläuche wechseln leicht gemacht", "wie wechsle ich einen Fahrradschlauch")).toBeGreaterThan(0);
    expect(named("La vraie mayonnaise maison", "comment faire une mayonnaise")).toBe(1);
    expect(named("壁の塗り方", "壁を塗る方法")).toBe(1);
  });
});

describe("picking videos", () => {
  it("keeps the best video even without a picture or length", () => {
    const [first] = pickVideos([{ url: yt("best"), title: "How to paint a wall - YouTube", engines: all, length: "0.0", thumbnail: "", author: "None" }], "how to paint a wall");
    expect(first).toMatchObject({ kind: "video", title: "How to paint a wall", page: yt("best") });
    expect(target(first!.thumb)).toBe("https://i.ytimg.com/vi/bestxxxxxxx/hqdefault.jpg");
    expect(first).not.toHaveProperty("length");
    expect(first).not.toHaveProperty("author");
  });
  it("leaves out what only one engine returned and does not fit, and clips of seconds", () => {
    const got = pickVideos(
      [
        { url: "https://tube.example/w/1", title: "Leather veg tanned paint", engines: ["sepiasearch"], length: 176, thumbnail: "https://tube.example/1.jpg" },
        { url: yt("clip"), title: "Fast wall painting", engines: all, length: "00:04" },
        { url: "https://www.dailymotion.com/video/x1", title: "How To Paint Exterior Walls", engines: ["dailymotion"], length: "02:06" },
      ],
      "how to paint a wall",
    );
    expect(got.map((v) => v.title)).toEqual(["How To Paint Exterior Walls"]);
    expect(got[0]).toMatchObject({ thumb: "", length: "2:06" });
  });
  it("puts what engines agree on first, shorts last, and no video twice", () => {
    const got = pickVideos(
      [
        { url: `https://www.youtube.com/shorts/${"short".padEnd(11, "x")}`, title: "Bowline knot", engines: all },
        { url: yt("alone"), title: "Tie a bowline knot", engines: ["youtube"] },
        { url: yt("agreed"), title: "How to tie a bowline knot", engines: all },
        { url: `https://youtu.be/${"agreed".padEnd(11, "x")}`, title: "How to tie a bowline knot", engines: all },
      ],
      "how to tie a bowline knot",
    );
    expect(got.map((v) => v.page)).toEqual([yt("agreed"), yt("alone"), expect.stringContaining("/shorts/")]);
  });
  it("shows no more than asked for, and survives nonsense", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ url: yt(`v${i}`), title: "bowline knot", engines: all }));
    expect(pickVideos(many, "bowline knot")).toHaveLength(4);
    expect(pickVideos([{}, { url: "javascript:alert(1)", title: "bowline knot", engines: all }, { url: 5, title: null }], "bowline knot")).toEqual([]);
  });
});

describe("the video above the answer", () => {
  const video = (page: string) => ({ kind: "video" as const, title: "x", page, thumb: "" });
  it("is the first that plays in the page", () => {
    const got = withLead([video("https://www.dailymotion.com/video/x1"), video(yt("a")), video(yt("b"))]);
    expect(got.map((v) => [v.page, !!v.lead])).toEqual([[yt("a"), true], ["https://www.dailymotion.com/video/x1", false], [yt("b"), false]]);
  });
  it("is none when none does", () => {
    expect(withLead([video("https://tube.example/w/1")]).some((v) => v.lead)).toBe(false);
  });
});
