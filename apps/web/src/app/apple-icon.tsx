import { ImageResponse } from "next/og";
import { getBranding } from "@/lib/server";
import { brandAccent, brandInk } from "@/lib/brandMark";

// A phone's home-screen icon: the phone rounds the corners itself, so the mark fills the square.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  const accent = brandAccent(await getBranding());
  const ink = brandInk(accent);
  return new ImageResponse(
    (
      <svg width={180} height={180} viewBox="0 0 32 32">
        <rect width="32" height="32" fill={accent} />
        <path d="M9 10.5h14M9 16h14M9 21.5h8" stroke={ink} strokeWidth="2.6" strokeLinecap="round" fill="none" />
        <circle cx="22.5" cy="21.5" r="2" fill={ink} />
      </svg>
    ),
    size,
  );
}
