import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/node_modules/**", "**/.next/**", "**/dist/**", "**/next-env.d.ts", "**/*.config.*", "apps/web/public/kit/**", "apps/web/kit/starts/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    // The optional speech service runs in Node.
    files: ["infra/speech/*.mjs"],
    languageOptions: { globals: { console: "readonly", fetch: "readonly", AbortController: "readonly", AbortSignal: "readonly", Blob: "readonly", FormData: "readonly", Response: "readonly" } },
  },
  {
    // Runs in Node, in front of Next.
    files: ["apps/web/live.cjs"],
    languageOptions: { sourceType: "commonjs", globals: { require: "readonly", module: "writable", process: "readonly", URL: "readonly" } },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // The website's recording scripts run in Node.
    files: ["site/**/*.mjs"],
    languageOptions: { globals: { console: "readonly", process: "readonly", setTimeout: "readonly", Buffer: "readonly", URL: "readonly" } },
  },
);
