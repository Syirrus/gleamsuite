import { THEME_PRESETS, cleanTheme } from "@gleamsuite/core";
import { getBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

/** What a phone needs to know to put the app on its home screen, under the workspace's own name. */
export async function GET() {
  const branding = await getBranding();
  const theme = cleanTheme(branding.theme);
  const preset = THEME_PRESETS.find((p) => p.id === theme?.preset) ?? THEME_PRESETS[0]!;
  const bg = theme?.custom?.bg ?? (branding.themeMode === "dark" ? preset.dark : preset.light).bg;
  return Response.json(
    {
      id: "/m", name: branding.workspaceName, short_name: branding.workspaceName, description: "Your assistant, research and files, on your own server.",
      // Files open in the web version, which is part of the app too: it stays in the same window.
      start_url: "/m", scope: "/", display: "standalone", background_color: bg, theme_color: bg,
      icons: [
        { src: "/m/icon/192", sizes: "192x192", type: "image/png" },
        { src: "/m/icon/512", sizes: "512x512", type: "image/png" },
        { src: "/m/icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    { headers: { "content-type": "application/manifest+json", "cache-control": "no-cache" } },
  );
}
