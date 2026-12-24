import { randomUUID } from "node:crypto";
import path from "node:path";

// Test files run side by side, and the built-in database can be open only once per folder: each file gets its own.
process.env.DATA_DIR = path.join(process.env.DATA_DIR!, randomUUID());
