import { ImageResponse } from "next/og";
import { BrandMark, FullMark, brandAccent } from "@/lib/brandMark";
import { getBranding } from "@/lib/server";

/** The app's icons, in the workspace's colour. Android cuts the maskable one into its own shape. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!["192", "512", "maskable"].includes(kind)) return new Response(null, { status: 404 });
  const size = kind === "192" ? 192 : 512;
  const accent = brandAccent(await getBranding());
  return new ImageResponse(kind === "maskable" ? <FullMark accent={accent} size={size} /> : <BrandMark accent={accent} size={size} />, { width: size, height: size, headers: { "cache-control": "public, max-age=3600" } });
}
