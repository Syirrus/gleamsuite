import { describe, expect, it } from "vitest";
import { WALLPAPER_DEFAULTS, cleanWallpaper, wallpaperAccentCss } from "../src/wallpaper";
import { contrastRatio } from "../src/theme";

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

describe("the wallpaper's accent", () => {
  it("is off unless asked for, and only for a wallpaper with a colour", () => {
    expect(wallpaperAccentCss({ kind: "preset", preset: "dusk" })).toBe("");
    expect(wallpaperAccentCss({ kind: "none", matchAccent: true })).toBe("");
    expect(wallpaperAccentCss({ kind: "photo", photo: "wp-abcdefgh.jpg", matchAccent: true })).toBe("");
  });

  it("stays readable in both themes", () => {
    const css = wallpaperAccentCss({ kind: "photo", photo: "wp-abcdefgh.jpg", photoAccent: "#a9c9ef", matchAccent: true });
    const [light, dark] = [...css.matchAll(/--accent:(#[0-9a-f]{6})/g)].map((m) => m[1]!);
    expect(contrastRatio(light!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(dark!, "#121211")).toBeGreaterThanOrEqual(6);
  });

  it("never lets a stored value into the CSS unchecked", () => {
    expect(wallpaperAccentCss({ kind: "photo", photo: "wp-abcdefgh.jpg", photoAccent: "red;}body{x", matchAccent: true })).toBe("");
  });
});
