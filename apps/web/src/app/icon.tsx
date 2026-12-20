import { ImageResponse } from "next/og";
import { getBranding } from "@/lib/server";
import { BrandMark, brandAccent } from "@/lib/brandMark";

// The browser tab's icon: the workspace's mark in its own accent colour.
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default async function Icon() {
  const accent = brandAccent(await getBranding());
  return new ImageResponse(<BrandMark accent={accent} size={64} />, size);
}
