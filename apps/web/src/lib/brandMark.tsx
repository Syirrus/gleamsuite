import { THEME_PRESETS, cleanTheme, contrastRatio, type Branding } from "@gleamsuite/core";

/** The workspace's accent colour as it shows in light mode: the tab icon and link previews use it. */
export function brandAccent(branding: Branding): string {
  const theme = cleanTheme(branding.theme);
  const preset = THEME_PRESETS.find((p) => p.id === theme?.preset) ?? THEME_PRESETS[0]!;
  return theme?.accent ?? preset.light.accent;
}

/** White or near-black, whichever reads better on the accent, as the theme picks for buttons. */
export const brandInk = (accent: string) => (contrastRatio(accent, "#ffffff") >= contrastRatio(accent, "#111111") ? "#ffffff" : "#111111");

/** The built-in mark shown beside the workspace name, drawn for generated images. */
export function BrandMark({ accent, size }: { accent: string; size: number }) {
  const ink = brandInk(accent);
  return (
    <svg width={size} height={size} viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill={accent} />
      <path d="M9 10.5h14M9 16h14M9 21.5h8" stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none" />
      <circle cx="22.5" cy="21.5" r="2" fill={ink} />
    </svg>
  );
}

/** The mark on a full square, for phones that cut an icon into their own shape. */
export function FullMark({ accent, size }: { accent: string; size: number }) {
  const ink = brandInk(accent);
  return (
    <svg width={size} height={size} viewBox="0 0 32 32">
      <rect width="32" height="32" fill={accent} />
      <path d="M9 10.5h14M9 16h14M9 21.5h8" stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none" />
      <circle cx="22.5" cy="21.5" r="2" fill={ink} />
    </svg>
  );
}
