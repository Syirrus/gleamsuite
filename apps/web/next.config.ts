import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  // Trace dependencies from the monorepo root so the standalone build includes workspace packages.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  transpilePackages: ["@gleamsuite/core", "@gleamsuite/ui"],
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default config;
