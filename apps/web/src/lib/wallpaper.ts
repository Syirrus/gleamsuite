"use client";
import { ACCENT_SIDE, WALLPAPER_SIDE, accentOf, cleanWallpaper, wallpaperAccentCss, type User, type Wallpaper } from "@gleamsuite/core";
import { api } from "@/lib/api";

/** Sent with the new wallpaper whenever it changes, so the open page shows it at once. */
export const WALLPAPER_CHANGED = "gs:wallpaper";

/**
 * The built-in wallpapers, drawn as soft fields of colour. They are blurred like a photo, so a few large glows are
 * enough; each ends in a solid colour so nothing shows through.
 */
const glow = (at: string, color: string, size = 55) => `radial-gradient(circle at ${at}, ${color} 0, transparent ${size}%)`;
export const PRESET_BACKGROUNDS: Record<string, string> = {
  aurora: [glow("18% 22%", "#2bd3a6"), glow("78% 18%", "#5b7cfa", 50), glow("62% 78%", "#a855f7", 55), glow("12% 88%", "#0ea5a4", 45), "#0b1f2a"].join(", "),
  dusk: [glow("20% 18%", "#ff8a5b"), glow("82% 24%", "#ff4f8b", 50), glow("70% 82%", "#7c3aed", 55), glow("10% 85%", "#f6b04a", 45), "#2a1230"].join(", "),
  lagoon: [glow("16% 20%", "#38bdf8"), glow("80% 14%", "#22d3ee", 48), glow("68% 80%", "#2563eb", 55), glow("14% 86%", "#5eead4", 45), "#0a2540"].join(", "),
  meadow: [glow("20% 18%", "#a3e635"), glow("82% 22%", "#34d399", 50), glow("64% 82%", "#15803d", 55), glow("10% 84%", "#fde047", 42), "#12301c"].join(", "),
  blossom: [glow("18% 20%", "#fda4af"), glow("80% 18%", "#f9a8d4", 50), glow("66% 80%", "#c084fc", 55), glow("12% 86%", "#fdba74", 45), "#3b1a2e"].join(", "),
  midnight: [glow("22% 18%", "#4f46e5", 50), glow("80% 30%", "#1e3a8a", 55), glow("60% 85%", "#7c3aed", 45), glow("12% 80%", "#0f766e", 40), "#070b1a"].join(", "),
};

/** What fills the wallpaper: a picture's address or a preset's colours. */
export function wallpaperFill(w: Wallpaper): { image?: string; colours?: string } | null {
  if (w.kind === "photo" && w.photo) return { image: `/api/wallpapers/${w.photo}` };
  if (w.kind === "preset" && w.preset && PRESET_BACKGROUNDS[w.preset]) return { colours: PRESET_BACKGROUNDS[w.preset] };
  return null;
}

/**
 * Shows the wallpaper's accent at once by rewriting the style element the layout rendered after the theme's. A look
 * an admin fixed for everyone keeps its own accent.
 */
export function showWallpaperAccent(w: Wallpaper) {
  const root = document.documentElement;
  let el = document.getElementById("wall-accent");
  if (!el) {
    el = document.createElement("style");
    el.id = "wall-accent";
    document.head.appendChild(el);
  }
  el.textContent = root.hasAttribute("data-mode-locked") ? "" : wallpaperAccentCss(w);
}

function announce(w: Wallpaper) {
  showWallpaperAccent(w);
  window.dispatchEvent(new CustomEvent<Wallpaper>(WALLPAPER_CHANGED, { detail: w }));
  return w;
}

/** Saves the wallpaper's choices; the picture keeps its own upload. */
export async function saveWallpaper(next: Partial<Wallpaper> & { kind: Wallpaper["kind"] }): Promise<Wallpaper> {
  const { user } = await api<{ user: User }>("/auth/me", {
    method: "PATCH",
    body: { wallpaper: { kind: next.kind, preset: next.preset, blur: next.blur, shade: next.shade, depth: next.depth, matchAccent: next.matchAccent, photoAccent: next.photoAccent } },
  });
  return announce(cleanWallpaper(user.wallpaper));
}


/**
 * Makes a picture ready to be a wallpaper in the browser: no larger than it needs to be, and re-drawn as a plain
 * JPEG, which also leaves behind where and with what it was taken.
 */
export async function wallpaperJpeg(file: Blob): Promise<{ jpeg: Blob; accent: string | null }> {
  if (!/^image\//.test(file.type)) throw new Error("Choose a picture");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This picture cannot be read. Try a JPEG, PNG or WebP picture.");
  });
  const scale = Math.min(1, WALLPAPER_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const accent = pictureAccent(bitmap);
  bitmap.close();
  const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
  if (!out) throw new Error("This picture cannot be used");
  return { jpeg: out, accent };
}

/** The picture's own colour, from a small copy of it; null when it has hardly any. */
export function pictureAccent(source: CanvasImageSource): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ACCENT_SIDE;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(source, 0, 0, ACCENT_SIDE, ACCENT_SIDE);
  return accentOf(g.getImageData(0, 0, ACCENT_SIDE, ACCENT_SIDE).data);
}

/** The colour of a picture already stored, for one uploaded before colours were picked. */
export async function storedPictureAccent(url: string): Promise<string | null> {
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) return null;
  const bitmap = await createImageBitmap(await res.blob());
  const accent = pictureAccent(bitmap);
  bitmap.close();
  return accent;
}

/** Shows a wallpaper that was changed on the server. */
export async function refreshWallpaper(): Promise<void> {
  const { user } = await api<{ user: User }>("/auth/me");
  announce(cleanWallpaper(user.wallpaper));
}

/** Uploads a picture as the wallpaper and shows it. */
export async function uploadWallpaper(file: Blob): Promise<Wallpaper> {
  const { jpeg, accent } = await wallpaperJpeg(file);
  const { wallpaper } = await api<{ wallpaper: unknown }>("/auth/me/wallpaper", {
    method: "POST",
    body: jpeg,
    headers: { "content-type": "image/jpeg", ...(accent ? { "x-wallpaper-accent": accent } : {}) },
  });
  return announce(cleanWallpaper(wallpaper));
}

/** Removes the uploaded picture. */
export async function removeWallpaperPhoto(): Promise<Wallpaper> {
  const { wallpaper } = await api<{ wallpaper: unknown }>("/auth/me/wallpaper", { method: "DELETE" });
  return announce(cleanWallpaper(wallpaper));
}
