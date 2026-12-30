import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ["./test/own-data.ts"],
    globalSetup: ["./test/clean-up.ts"],
    env: {
      DATA_DIR: mkdtempSync(path.join(tmpdir(), "gleamsuite-test-")),
      // The built-in database, or for one file at a time an empty Postgres of its own that may be filled with test data:
      // TEST_DATABASE_URL=postgres://… npx vitest run test/runs.test.ts
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      REDIS_URL: "",
      S3_ENDPOINT: "",
      APP_SECRET: "test-secret-test-secret-test-secret",
      UPLOAD_CHUNK_BYTES: "1024",
      DEFAULT_QUOTA_BYTES: "100000",
      AI_PROVIDER: "",
    },
  },
});
