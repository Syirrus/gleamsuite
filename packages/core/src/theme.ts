/** Per-user interface theme: colours, interface font and text size. Documents themselves are not themed. */

export interface UserTheme {
  /** A preset id from THEME_PRESETS; "default" keeps the workspace colours. */
  preset: string;
  /** Overrides the preset's accent colour (buttons, links, selection). */
  accent?: string;
  /** Advanced: own background, panel and text colours. They apply in both light and dark mode. */
  custom?: { bg: string; surface: string; text: string };
  font?: ThemeFont;
  size?: ThemeSize;
}

export type ThemeFont = "system" | "serif" | "rounded" | "readable" | "mono";
export type ThemeSize = "small" | "normal" | "large";

interface Palette {
  bg: string;
  surface: string;
  text: string;
  accent: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  light: Palette;
  dark: Palette;
}

export const THEME_PRESETS: ThemePreset[] = [
  { id: "default", name: "Default", light: { bg: "#f7f5f1", surface: "#ffffff", text: "#1d1c19", accent: "#23665a" }, dark: { bg: "#121211", surface: "#1b1b19", text: "#ebe8e1", accent: "#72c4ae" } },
  { id: "ocean", name: "Ocean", light: { bg: "#f1f5f9", surface: "#ffffff", text: "#172033", accent: "#1d5fa8" }, dark: { bg: "#0d1420", surface: "#141d2c", text: "#e3e9f2", accent: "#7ab3ef" } },
  { id: "forest", name: "Forest", light: { bg: "#f2f5ee", surface: "#ffffff", text: "#1b2419", accent: "#3d6b2f" }, dark: { bg: "#10140f", surface: "#182016", text: "#e4eadf", accent: "#93c97f" } },
  { id: "sunset", name: "Sunset", light: { bg: "#fbf4ee", surface: "#fffdfb", text: "#2b1d16", accent: "#b4491f" }, dark: { bg: "#17110e", surface: "#211813", text: "#f0e5dd", accent: "#f0986b" } },
  { id: "plum", name: "Plum", light: { bg: "#f6f2f8", surface: "#ffffff", text: "#221a29", accent: "#74398f" }, dark: { bg: "#141018", surface: "#1d1723", text: "#ebe4f0", accent: "#c79be0" } },
  { id: "slate", name: "Slate", light: { bg: "#f3f4f6", surface: "#ffffff", text: "#1c1f24", accent: "#3f4a5c" }, dark: { bg: "#111316", surface: "#1a1d21", text: "#e6e8eb", accent: "#aab6c8" } },
  { id: "contrast", name: "High contrast", light: { bg: "#ffffff", surface: "#ffffff", text: "#000000", accent: "#0033cc" }, dark: { bg: "#000000", surface: "#000000", text: "#ffffff", accent: "#ffd43b" } },
];

export const THEME_FONTS: { id: ThemeFont; name: string; stack: string }[] = [
  { id: "system", name: "System", stack: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: "serif", name: "Serif", stack: 'Georgia, "Iowan Old Style", "Times New Roman", serif' },
  { id: "rounded", name: "Rounded", stack: 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif' },
  { id: "readable", name: "Wide and clear", stack: 'Verdana, "DejaVu Sans", Tahoma, sans-serif' },
  { id: "mono", name: "Monospace", stack: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
];

export const THEME_SIZES: { id: ThemeSize; name: string; px: number }[] = [
  { id: "small", name: "Small", px: 14 },
  { id: "normal", name: "Normal", px: 16 },
  { id: "large", name: "Large", px: 18 },
];

const HEX = /^#[0-9a-f]{6}$/i;
export const isHexColor = (v: unknown): v is string => typeof v === "string" && HEX.test(v);

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]) => `#${c.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("")}`;

/** Mixes `amount` (0 to 1) of colour b into colour a. */
export function mixColors(a: string, b: string, amount: number): string {
  const [x, y] = [rgb(a), rgb(b)];
  return toHex(x.map((v, i) => v + (y[i]! - v) * amount));
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, from 1 (identical) to 21 (black on white). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export const isDarkColor = (hex: string) => luminance(hex) < 0.2;

/** Keeps only valid values, so stored or submitted themes can be trusted when turned into CSS. */
export function cleanTheme(input: unknown): UserTheme | null {
  if (!input || typeof input !== "object") return null;
  const t = input as Record<string, unknown>;
  const preset = THEME_PRESETS.some((p) => p.id === t.preset) ? (t.preset as string) : "default";
  const out: UserTheme = { preset };
  if (isHexColor(t.accent)) out.accent = t.accent.toLowerCase();
  const c = t.custom as Record<string, unknown> | undefined;
  if (c && isHexColor(c.bg) && isHexColor(c.surface) && isHexColor(c.text)) {
    out.custom = { bg: c.bg.toLowerCase(), surface: c.surface.toLowerCase(), text: c.text.toLowerCase() };
  }
  if (THEME_FONTS.some((f) => f.id === t.font) && t.font !== "system") out.font = t.font as ThemeFont;
  if (THEME_SIZES.some((s) => s.id === t.size) && t.size !== "normal") out.size = t.size as ThemeSize;
  const plain = out.preset === "default" && !out.accent && !out.custom && !out.font && !out.size;
  return plain ? null : out;
}

function vars(p: Palette): string {
  const dark = isDarkColor(p.bg);
  const accentFg = contrastRatio(p.accent, "#ffffff") >= contrastRatio(p.accent, "#111111") ? "#ffffff" : "#111111";
  return [
    `--bg:${p.bg}`,
    `--surface:${p.surface}`,
    `--surface-2:${mixColors(p.bg, p.text, dark ? 0.1 : 0.07)}`,
    `--border:${mixColors(p.bg, p.text, dark ? 0.2 : 0.16)}`,
    `--text:${p.text}`,
    `--muted:${mixColors(p.text, p.bg, 0.38)}`,
    `--accent:${p.accent}`,
    `--accent-fg:${accentFg}`,
    `color-scheme:${dark ? "dark" : "light"}`,
  ].join(";");
}

/** Whether the theme fixes light or dark by itself (own colours do); null leaves the user's light/dark choice alone. */
export function themeMode(theme: UserTheme | null): "light" | "dark" | null {
  return theme?.custom ? (isDarkColor(theme.custom.bg) ? "dark" : "light") : null;
}

/** CSS for a theme; an empty string for the default look. Only validated values reach the output. */
export function themeCss(input: UserTheme | null): string {
  const theme = cleanTheme(input);
  if (!theme) return "";
  const preset = THEME_PRESETS.find((p) => p.id === theme.preset) ?? THEME_PRESETS[0]!;
  const out: string[] = [];
  if (theme.custom) {
    const accent = theme.accent ?? (isDarkColor(theme.custom.bg) ? preset.dark.accent : preset.light.accent);
    out.push(`html:root,html.dark{${vars({ ...theme.custom, accent })}}`);
  } else if (theme.preset !== "default" || theme.accent) {
    out.push(`html:root{${vars({ ...preset.light, accent: theme.accent ?? preset.light.accent })}}`);
    // In dark mode a custom accent is lightened so it stays readable on a dark background.
    const darkAccent = theme.accent ? (contrastRatio(theme.accent, preset.dark.bg) >= 4.5 ? theme.accent : mixColors(theme.accent, "#ffffff", 0.45)) : preset.dark.accent;
    out.push(`html.dark{${vars({ ...preset.dark, accent: darkAccent })}}`);
  }
  const font = THEME_FONTS.find((f) => f.id === theme.font);
  if (font) {
    // The interface font changes; document content keeps the standard one.
    out.push(`html,body,.font-sans{font-family:${font.stack}}`, `.docs-content{font-family:${THEME_FONTS[0]!.stack}}`);
  }
  const size = THEME_SIZES.find((s) => s.id === theme.size);
  if (size) out.push(`html{font-size:${size.px}px}`);
  return out.join("\n");
}
