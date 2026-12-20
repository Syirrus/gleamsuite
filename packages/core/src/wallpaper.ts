/**
 * A person's wallpaper behind My Drive and My Search: one of the built-in ones or their own picture, softened by a
 * blur and a shade of the theme's background so the interface stays easy to read on top of it.
 */
export interface Wallpaper {
  kind: "none" | "preset" | "photo";
  /** The built-in wallpaper, when kind is "preset". */
  preset?: string;
  /** The stored picture's name, when one was uploaded; kept while another kind is chosen so it can be picked again. */
  photo?: string;
  /** How soft the picture is, in pixels of blur. */
  blur: number;
  /** How much of the theme's background lies over it, in percent, so text on top stays readable. */
  shade: number;
  /** The picture sits a little deeper than the page: it drifts as lists scroll and, on phones, as the device tilts. */
  depth: boolean;
}

export const WALLPAPER_PRESETS: { id: string; name: string }[] = [
  { id: "aurora", name: "Aurora" },
  { id: "dusk", name: "Dusk" },
  { id: "lagoon", name: "Lagoon" },
  { id: "meadow", name: "Meadow" },
  { id: "blossom", name: "Blossom" },
  { id: "midnight", name: "Midnight" },
];

export const WALLPAPER_BLUR_MAX = 40;
export const WALLPAPER_SHADE_MAX = 85;
export const WALLPAPER_DEFAULTS: Wallpaper = { kind: "none", blur: 18, shade: 35, depth: true };
/** Stored pictures are named like this, so a name from anywhere else can never point at another file. */
export const WALLPAPER_PHOTO_NAME = /^wp-[A-Za-z0-9_-]{8,32}\.jpg$/;

const whole = (v: unknown, max: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(max, Math.max(0, v))) : fallback);

/** A wallpaper as stored or sent, made safe: unknown values fall back to the defaults. */
export function cleanWallpaper(input: unknown): Wallpaper {
  if (!input || typeof input !== "object") return { ...WALLPAPER_DEFAULTS };
  const w = input as Record<string, unknown>;
  const photo = typeof w.photo === "string" && WALLPAPER_PHOTO_NAME.test(w.photo) ? w.photo : undefined;
  const preset = typeof w.preset === "string" && WALLPAPER_PRESETS.some((p) => p.id === w.preset) ? w.preset : undefined;
  let kind: Wallpaper["kind"] = w.kind === "preset" || w.kind === "photo" ? w.kind : "none";
  if (kind === "preset" && !preset) kind = "none";
  if (kind === "photo" && !photo) kind = "none";
  return {
    kind,
    ...(preset ? { preset } : {}),
    ...(photo ? { photo } : {}),
    blur: whole(w.blur, WALLPAPER_BLUR_MAX, WALLPAPER_DEFAULTS.blur),
    shade: whole(w.shade, WALLPAPER_SHADE_MAX, WALLPAPER_DEFAULTS.shade),
    depth: typeof w.depth === "boolean" ? w.depth : WALLPAPER_DEFAULTS.depth,
  };
}
