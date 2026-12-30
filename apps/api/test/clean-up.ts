import { rmSync } from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";

/** Every file of tests has its databases in the folder that this run made for itself. It goes when they are done. */
export default ({ config }: TestProject) => () => {
  const dir = config.env.DATA_DIR;
  if (dir && path.basename(dir).startsWith("gleamsuite-test-")) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
};
