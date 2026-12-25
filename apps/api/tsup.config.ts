import { defineConfig } from "tsup";

export default defineConfig({
  // The PDF reader and what makes documents run in threads of their own, and what draws scanned pages and opens pictures as programs of their own, each from its own file.
  entry: ["src/index.ts", "src/pdfWorker.ts", "src/pdfDraw.ts", "src/pictureDraw.ts", "src/docWorker.ts", "src/formulaWorker.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ["@gleamsuite/core"],
});
