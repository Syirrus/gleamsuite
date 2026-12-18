import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // Trace dependencies from the monorepo root so the standalone build includes workspace packages.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: ["@gleamsuite/core", "@gleamsuite/ui"],
  poweredByHeader: false,
  // Development only: other names this machine is opened by (a network address, a Tailscale name), comma separated.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "").split(",").filter(Boolean),
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default config;
