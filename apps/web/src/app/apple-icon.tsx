import { ImageResponse } from "next/og";
import { getBranding } from "@/lib/server";
import { FullMark, brandAccent } from "@/lib/brandMark";

// A phone's home-screen icon: the phone rounds the corners itself, so the mark fills the square.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  return new ImageResponse(<FullMark accent={brandAccent(await getBranding())} size={180} />, size);
}
