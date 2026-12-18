import { buildApp } from "./app";
import { config } from "./config";
import { db } from "./db";
import { flushAll } from "./rooms";

async function main() {
  const app = await buildApp();

  const shutdown = async () => {
    try {
      await flushAll();
      await app.close();
      await db.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  await app.listen({ port: config.port, host: "0.0.0.0" });
  console.log(
    `GleamSuite API on :${config.port} (db: ${config.databaseUrl ? "postgres" : "embedded"}, storage: ${config.s3 ? "s3" : "disk"}, redis: ${config.redisUrl ? "on" : "off"})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
