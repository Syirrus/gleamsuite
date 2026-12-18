import { buildApp } from "./app";
import { config } from "./config";
import { db } from "./db";
import { flushAll } from "./rooms";
import { sweepUploads } from "./routes/files";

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

  // Uploads that were started and abandoned are cleared out every hour.
  const sweep = setInterval(() => void sweepUploads().catch((err) => app.log.error(err, "upload sweep failed")), 60 * 60 * 1000);
  sweep.unref();
  void sweepUploads().catch(() => {});
  if (config.isProd && !config.publicWebUrl.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(config.publicWebUrl)) {
    console.warn(`PUBLIC_WEB_URL is ${config.publicWebUrl}: sign-in cookies are sent without the HTTPS-only flag. Use an https:// address when people reach GleamSuite over a network.`);
  }

  await app.listen({ port: config.port, host: "0.0.0.0" });
  console.log(
    `GleamSuite API on :${config.port} (db: ${config.databaseUrl ? "postgres" : "embedded"}, storage: ${config.s3 ? "s3" : "disk"}, redis: ${config.redisUrl ? "on" : "off"})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
