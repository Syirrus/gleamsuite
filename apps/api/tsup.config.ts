import { defineConfig } from "tsup";

export default defineConfig({
  // The PDF reader runs in a thread of its own and what draws scanned pages and opens pictures as programs of their own, each from its own file.
  entry: ["src/index.ts", "src/pdfWorker.ts", "src/pdfDraw.ts", "src/pictureDraw.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ["@gleamsuite/core"],
});
