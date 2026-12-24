import { describe, expect, it } from "vitest";
import { agentTools, joinMedia, MAX_META, MY_SEARCH_FOLLOW_UP, MY_SEARCH_PAGE, QUICK_ANSWER, mediaSubject, videoKey, videoPlayer, youtubeId, type WebMedia } from "../src";

const ID = "snJ8kwcNTqE";
const PLAYER = `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&playsinline=1`;

describe("videos that play in the page", () => {
  it("knows YouTube's addresses", () => {
    for (const page of [`https://www.youtube.com/watch?v=${ID}`, `https://m.youtube.com/watch?app=x&v=${ID}&t=5`, `https://youtu.be/${ID}?si=abc`, `https://www.youtube.com/shorts/${ID}`, `https://www.youtube.com/embed/${ID}`, `https://www.youtube.com/live/${ID}`]) {
      expect(videoPlayer(page), page).toBe(PLAYER);
      expect(videoKey(page)).toBe(`youtube:${ID}`);
    }
  });
  it("knows Vimeo's, an unlisted video's key included", () => {
    expect(videoPlayer("https://vimeo.com/76979871")).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1");
    expect(videoPlayer("https://vimeo.com/channels/staffpicks/76979871")).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1");
    expect(videoPlayer("https://vimeo.com/76979871/ab12cd34ef")).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=ab12cd34ef");
  });
  it("makes no player of anything else", () => {
    for (const page of [
      "https://www.youtube.com/@channel", "https://www.youtube.com/playlist?list=PL123", "https://www.youtube.com/watch?v=short", `https://www.youtube.com/watch?v=${ID}"><script>`,
      `https://youtube.com.evil.example/watch?v=${ID}`, `https://evil.example/youtube.com/watch?v=${ID}`, `javascript:youtube.com/watch?v=${ID}`,
      "https://vimeo.com/about", "https://notvimeo.com/76979871", "https://www.dailymotion.com/video/x1", "", "nonsense",
    ]) expect(videoPlayer(page), page).toBe(null);
    expect(youtubeId("https://vimeo.com/76979871")).toBe(null);
  });
});

it("the assistant has to decide about videos with every search", () => {
  const search = agentTools("drive", false, true)!.find((t) => t.name === "search_web")!;
  expect(search.parameters.required).toEqual(["query", "photos_of", "videos_of", "how_to"]);
});

it("a second search adds nothing twice and no second video above the answer", () => {
  const video = (id: string, lead?: boolean): WebMedia => ({ kind: "video", title: id, page: `https://www.youtube.com/watch?v=${id.padEnd(11, "x")}`, thumb: "", ...(lead ? { lead } : {}) });
  const got = joinMedia([video("a", true), video("b")], [video("c", true), { ...video("a"), page: "https://youtu.be/axxxxxxxxxx" }, video("d")]);
  expect(got.map((m) => [m.title, !!m.lead])).toEqual([["a", true], ["b", false], ["c", false], ["d", false]]);
  expect(joinMedia([video("b")], [video("c", true)]).map((m) => !!m.lead)).toEqual([false, true]);
});

it("the lines sent with every request on Re:Search fit what the server accepts", () => {
  expect(MY_SEARCH_PAGE.length).toBeLessThanOrEqual(MAX_META);
  expect(QUICK_ANSWER.length).toBeLessThanOrEqual(MAX_META);
  expect(MY_SEARCH_FOLLOW_UP.length).toBeLessThanOrEqual(MAX_META);
});

it("a subject that says nothing is not searched for", () => {
  for (const none of ["", " ", '""', "''", "-", "None", "none.", "N/A", "null", "<empty>", "(empty string)", "No photos needed", "not applicable", null, undefined, false, 5]) expect(mediaSubject(none), String(none)).toBe("");
  expect(mediaSubject('  "how to tie  a bowline knot" ')).toBe("how to tie a bowline knot");
  for (const real of ["Boeing 747", "None Shall Pass trailer", "No Time to Die trailer", "NASA", "壁の塗り方", "The Who (live)".replace(" (live)", "")]) expect(mediaSubject(real)).toBe(real);
});
