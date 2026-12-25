import { contrastRatio, isHexColor } from "./theme";

/**
 * A person's wallpaper behind My Drive and Re:Search: one of the built-in ones or their own picture, softened by a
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
  /** Buttons, links and selection take their colour from the wallpaper instead of the theme. */
  matchAccent: boolean;
  /** The picture's own colour, picked from it in the browser when it was uploaded. */
  photoAccent?: string;
}

/** The built-in wallpapers, each with the accent that suits it. */
export const WALLPAPER_PRESETS: { id: string; name: string; accent: string }[] = [
  { id: "aurora", name: "Aurora", accent: "#2bb594" },
  { id: "dusk", name: "Dusk", accent: "#f0507e" },
  { id: "lagoon", name: "Lagoon", accent: "#2b8fd8" },
  { id: "meadow", name: "Meadow", accent: "#3fae5a" },
  { id: "blossom", name: "Blossom", accent: "#e0679b" },
  { id: "midnight", name: "Midnight", accent: "#6d5ce8" },
];

export const WALLPAPER_BLUR_MAX = 40;
export const WALLPAPER_SHADE_MAX = 85;
export const WALLPAPER_DEFAULTS: Wallpaper = { kind: "none", blur: 18, shade: 35, depth: true, matchAccent: false };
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
    matchAccent: w.matchAccent === true,
    // The picture's colour belongs to the picture: without one it goes too.
    ...(photo && isHexColor(w.photoAccent) ? { photoAccent: w.photoAccent.toLowerCase() } : {}),
  };
}

/** The colour the wallpaper on show stands for, whether or not the accent follows it. */
export function wallpaperColor(w: Wallpaper | null | undefined): string | null {
  if (!w) return null;
  if (w.kind === "photo") return w.photoAccent ?? null;
  if (w.kind === "preset") return WALLPAPER_PRESETS.find((p) => p.id === w.preset)?.accent ?? null;
  return null;
}

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Makes a colour read well against `against` by changing only its lightness, so it keeps its liveliness, which
 * mixing in black or white would wash out. A dull colour is given a little more colour first.
 */
function readable(color: string, against: string, darker: boolean, ratio: number): string {
  const [h, s0, l0] = toHsl(color);
  const s = s0 < 0.08 ? s0 : Math.max(s0, 0.5);
  let l = l0;
  let c = fromHsl(h, s, l);
  for (let i = 0; i < 25 && contrastRatio(c, against) < ratio; i++) {
    l = Math.min(1, Math.max(0, l + (darker ? -0.03 : 0.03)));
    c = fromHsl(h, s, l);
  }
  return c;
}
const onAccent = (c: string) => (contrastRatio(c, "#ffffff") >= contrastRatio(c, "#111111") ? "#ffffff" : "#111111");

/**
 * CSS that gives the interface the wallpaper's colour as its accent, made dark enough for a light page and light
 * enough for a dark one. Empty when the accent does not follow the wallpaper. Only validated colours reach it.
 */
export function wallpaperAccentCss(input: unknown): string {
  const w = cleanWallpaper(input);
  const color = w.matchAccent ? wallpaperColor(w) : null;
  if (!color) return "";
  const light = readable(color, "#ffffff", true, 4.5);
  const dark = readable(color, "#121211", false, 6);
  return `html:root{--accent:${light};--accent-fg:${onAccent(light)}}\nhtml.dark{--accent:${dark};--accent-fg:${onAccent(dark)}}`;
}

/** The longest side of a stored picture: sharp on large screens, small enough to load quickly once blurred. */
export const WALLPAPER_SIDE = 2560;
/** The side of the small copy a picture's colour is read from. */
export const ACCENT_SIDE = 48;

/**
 * The picture's own colour: of the clear, lively colours in it, the hue that covers the most, averaged. Greys,
 * near-blacks and near-whites are passed over, so a grey sky does not make a grey accent. Null when the picture has
 * hardly any colour at all. `px` holds a small copy of it, four numbers to a pixel.
 */
export function accentOf(px: ArrayLike<number>): string | null {
  const BINS = 24;
  const bins = Array.from({ length: BINS }, () => ({ score: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    const [r, gr, b] = [px[i]! / 255, px[i + 1]! / 255, px[i + 2]! / 255];
    const max = Math.max(r, gr, b);
    const min = Math.min(r, gr, b);
    const sat = max ? (max - min) / max : 0;
    if (sat < 0.25 || max < 0.25 || (max > 0.97 && sat < 0.35)) continue;
    const d = max - min;
    const hue = max === r ? ((gr - b) / d + 6) % 6 : max === gr ? (b - r) / d + 2 : (r - gr) / d + 4;
    // Livelier colours count for more; the colour itself is averaged with the same weight.
    const weight = sat * max;
    const bin = bins[Math.floor((hue / 6) * BINS) % BINS]!;
    bin.score += weight;
    bin.r += px[i]! * weight;
    bin.g += px[i + 1]! * weight;
    bin.b += px[i + 2]! * weight;
  }
  // Neighbouring hues belong together: a sky is rarely one hue.
  const near = bins.map((_, i) => bins[i]!.score + 0.5 * (bins[(i + 1) % BINS]!.score + bins[(i + BINS - 1) % BINS]!.score));
  const best = near.indexOf(Math.max(...near));
  const pick = bins[best]!;
  if (pick.score < (px.length / 4) * 0.02) return null;
  const hex = (v: number) => Math.round(v / pick.score).toString(16).padStart(2, "0");
  return `#${hex(pick.r)}${hex(pick.g)}${hex(pick.b)}`;
}
