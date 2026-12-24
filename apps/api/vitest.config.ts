import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ["./test/own-data.ts"],
    env: {
      DATA_DIR: mkdtempSync(path.join(tmpdir(), "gleamsuite-test-")),
      DATABASE_URL: "",
      REDIS_URL: "",
      S3_ENDPOINT: "",
      APP_SECRET: "test-secret-test-secret-test-secret",
      UPLOAD_CHUNK_BYTES: "1024",
      DEFAULT_QUOTA_BYTES: "100000",
      AI_PROVIDER: "",
    },
  },
});
