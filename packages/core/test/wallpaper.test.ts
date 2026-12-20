import { describe, expect, it } from "vitest";
import { WALLPAPER_DEFAULTS, cleanWallpaper } from "../src/wallpaper";

describe("wallpaper settings are made safe", () => {
  it("falls back to no wallpaper for anything unknown", () => {
    expect(cleanWallpaper(null)).toEqual(WALLPAPER_DEFAULTS);
    expect(cleanWallpaper({ kind: "preset", preset: "nope" }).kind).toBe("none");
    expect(cleanWallpaper({ kind: "photo" }).kind).toBe("none");
  });

  it("keeps blur and shade within their limits", () => {
    const w = cleanWallpaper({ kind: "preset", preset: "dusk", blur: 400, shade: -5, depth: false });
    expect(w).toMatchObject({ kind: "preset", preset: "dusk", blur: 40, shade: 0, depth: false });
  });

  it("accepts only stored picture names, never a path", () => {
    expect(cleanWallpaper({ kind: "photo", photo: "wp-abcDEF123_-xyz.jpg" }).photo).toBe("wp-abcDEF123_-xyz.jpg");
    expect(cleanWallpaper({ kind: "photo", photo: "../branding/logo.png" })).toMatchObject({ kind: "none" });
    expect(cleanWallpaper({ kind: "photo", photo: "wp-abcdefgh.jpg/../x" }).photo).toBeUndefined();
  });
});
