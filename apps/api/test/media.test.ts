import { describe, expect, it } from "vitest";
import { mediaPath, signedMedia } from "../src/websearch";
import { fetchImage } from "../src/webpage";

const parts = (path: string) => {
  const q = new URL(path, "http://x").searchParams;
  return { u: q.get("u")!, s: q.get("s")! };
};

describe("picture addresses", () => {
  it("accepts an address this server signed", () => {
    const { u, s } = parts(mediaPath("https://example.com/cat.jpg"));
    expect(u).toBe("https://example.com/cat.jpg");
    expect(signedMedia(u, s)).toBe(true);
  });

  it("refuses an address someone changed or made up", () => {
    const { s } = parts(mediaPath("https://example.com/cat.jpg"));
    expect(signedMedia("http://192.168.1.1/admin", s)).toBe(false);
    expect(signedMedia("https://example.com/cat.jpg", "x".repeat(32))).toBe(false);
    expect(signedMedia("https://example.com/cat.jpg", "short")).toBe(false);
  });

  it("never fetches a picture from a private address", async () => {
    await expect(fetchImage("http://127.0.0.1/a.png")).rejects.toThrow("not a public web address");
    await expect(fetchImage("http://localtest.me/a.png")).rejects.toThrow();
    await expect(fetchImage("file:///etc/passwd")).rejects.toThrow("not a public web address");
  });
});
