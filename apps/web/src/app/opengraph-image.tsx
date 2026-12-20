import { ImageResponse } from "next/og";
import { getBranding } from "@/lib/server";
import { BrandMark, brandAccent } from "@/lib/brandMark";

// The picture a chat app or social site shows when someone shares a link to this workspace.
export const alt = "Documents, spreadsheets, presentations and private AI research";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage() {
  const branding = await getBranding();
  const accent = brandAccent(branding);
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "0 96px",
          background: `radial-gradient(60% 70% at 18% 30%, ${accent}2e, transparent 70%), radial-gradient(50% 60% at 88% 85%, ${accent}1f, transparent 70%), #f7f5f1`,
          color: "#1d1c19",
          fontFamily: "sans-serif",
        }}
      >
        <BrandMark accent={accent} size={112} />
        <div style={{ marginTop: 44, fontSize: 84, fontWeight: 700, letterSpacing: -2, lineHeight: 1.05 }}>{branding.workspaceName}</div>
        <div style={{ marginTop: 22, fontSize: 36, color: "#5f5b53", lineHeight: 1.35, maxWidth: 900 }}>
          Documents, spreadsheets and presentations, with an AI assistant and private web research on your own hardware.
        </div>
      </div>
    ),
    size,
  );
}
