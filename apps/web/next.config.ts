import path from "node:path";
import type { NextConfig } from "next";
import { FRAMES, ROOM } from "./src/lib/frames";

const config: NextConfig = {
  output: "standalone",
  // Trace dependencies from the monorepo root so the standalone build includes workspace packages.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: ["@gleamsuite/core", "@gleamsuite/ui"],
  // Excel files are read and written in the browser. Bundled for the server too, the library's Node version would ask
  // for optional packages that the web image does not install.
  serverExternalPackages: ["exceljs"],
  poweredByHeader: false,
  // Development only: other names this machine is opened by (a network address, a Tailscale name), comma separated.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "").split(",").filter(Boolean),
  // No other site may put GleamSuite in a frame, and browsers never guess a file's type.
  async headers() {
    return [
      {
        // Not /api: files and pages served from there carry stricter rules of their own, which these would replace.
        source: "/((?!api/).*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      // The app on the phone has a stricter policy, made for each page in src/proxy.ts.
      // What a page shows in a frame goes nowhere else, whoever wrote it.
      { source: "/((?!api/|kit/|m$|m/).*)", headers: [{ key: "Content-Security-Policy", value: `${FRAMES}; frame-ancestors 'self'` }] },
      // The room programs run in, with an origin of its own however it is opened. See kit/frame.html.
      {
        source: "/kit/frame.html",
        headers: [{ key: "Content-Security-Policy", value: ROOM }],
      },
      // The frame has an origin of its own, and scripts with imports need to be let in there. Its version is in the address.
      { source: "/kit/python/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }, { key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default config;
