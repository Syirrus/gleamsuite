import { describe, expect, it } from "vitest";
import { PLAIN_NEWS, deviceOf, newsWords, openingWords, unlockWay, type NewsKind } from "../src/devices";

describe("devices", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.4 Mobile/15E148 Safari/604.1", "iPhone", "Safari"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1", "iPhone", "Chrome"],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", "Android phone", "Chrome"],
    ["Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", "Android tablet", "Chrome"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36", "Android phone", "Samsung Internet"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15", "Mac", "Safari"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", "Windows computer", "Edge"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", "Linux computer", "Firefox"],
    ["", "Unknown device", ""],
  ])("%s", (agent, name, browser) => expect(deviceOf(agent)).toEqual({ name, browser }));
});

it("says Face ID where there is one", () => {
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.4 Mobile/15E148 Safari/604.1";
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15";
  expect(unlockWay(iphone, 5, 852)).toEqual({ name: "Face ID", by: "face" });
  expect(unlockWay(iphone, 5, 667)).toEqual({ name: "Touch ID", by: "finger" });
  expect(unlockWay(mac, 0, 900).name).toBe("Touch ID");
  expect(unlockWay(mac, 5, 1180).name).toBe("Face ID or Touch ID");
  expect(unlockWay("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", 5, 915).name).toBe("your fingerprint or face");
});

describe("notifications", () => {
  const about = { title: "Trip to Lisbon", answer: "## Day one\n\nTake the **tram** to [Belém](https://example.com) [1].", changes: ['Create folder "Taxes"', "Move 3 files"], question: "Which year?" };

  it("say nothing of the person when they are plain", () => {
    for (const kind of ["done", "review", "asking", "failed"] as NewsKind[]) expect(newsWords(kind, null)).toEqual({ title: PLAIN_NEWS[kind], body: "" });
  });

  it("say what they are about where that was chosen", () => {
    expect(newsWords("done", about)).toEqual({ title: "Trip to Lisbon", body: "Day one: Take the tram to Belém." });
    expect(newsWords("review", about)).toEqual({ title: "Trip to Lisbon", body: 'Needs your OK: Create folder "Taxes" and 1 more' });
    expect(newsWords("asking", about)).toEqual({ title: "Trip to Lisbon", body: "Which year?" });
    expect(newsWords("failed", about)).toEqual({ title: "Trip to Lisbon", body: "This could not be finished" });
    expect(newsWords("done", { title: " " })).toEqual({ title: PLAIN_NEWS.done, body: "" });
    expect(newsWords("done", { title: "Trip" })).toEqual({ title: "Trip", body: PLAIN_NEWS.done });
  });

  it("open with whole words, without the marks of markdown", () => {
    expect(openingWords("one two three four", 12)).toBe("one two…");
    expect(openingWords("x".repeat(300), 20)).toBe(`${"x".repeat(20)}…`);
    expect(openingWords("| Day | Time |\n| --- | --- |\n| Mon | 9:00 |")).toBe("Day Time Mon 9:00");
    expect(openingWords("```js\nlet a = 1;\n```\nDone, `a` is *one*.")).toBe("Done, a is one.");
    expect(openingWords("# Only a heading")).toBe("Only a heading");
    expect(openingWords("- first\n- second\n1. third")).toBe("first second third");
  });
});
