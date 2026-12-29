import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const env = process.env;
const isProd = env.NODE_ENV === "production";
const dataDir = path.resolve(env.DATA_DIR || ".data");

function resolveSecret(): string {
  const fromEnv = env.APP_SECRET?.trim();
  if (fromEnv && fromEnv !== "change-me-to-a-long-random-string") return fromEnv;
  if (isProd) throw new Error("APP_SECRET must be set to a long random string in production.");
  // Dev convenience: generate once and keep it so sessions survive restarts.
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, "dev-secret");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const secret = randomBytes(32).toString("hex");
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const num = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export const config = {
  isProd,
  port: num(env.API_PORT ?? env.PORT, 4000),
  secret: resolveSecret(),
  dataDir,
  // Either one address, or its parts: the parts let a compose file hold the password in a single place.
  databaseUrl:
    env.DATABASE_URL?.trim() ||
    (env.POSTGRES_HOST && env.POSTGRES_PASSWORD
      ? `postgres://${encodeURIComponent(env.POSTGRES_USER || "gleam")}:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${env.POSTGRES_HOST}:${num(env.POSTGRES_PORT, 5432)}/${env.POSTGRES_DB || "gleamsuite"}`
      : null),
  redisUrl: env.REDIS_URL?.trim() || null,
  s3: env.S3_ENDPOINT?.trim()
    ? {
        endpoint: env.S3_ENDPOINT.trim(),
        region: env.S3_REGION || "us-east-1",
        bucket: env.S3_BUCKET || "gleamsuite",
        accessKey: env.S3_ACCESS_KEY || "",
        secretKey: env.S3_SECRET_KEY || "",
        forcePathStyle: env.S3_FORCE_PATH_STYLE !== "false",
      }
    : null,
  publicWebUrl: (env.PUBLIC_WEB_URL || "http://localhost:3000").replace(/\/+$/, ""),
  publicWsUrl: (env.PUBLIC_WS_URL || `ws://localhost:${num(env.API_PORT ?? env.PORT, 4000)}/ws`).replace(/\/+$/, ""),
  /**
   * How many proxies stand between the network and the web app or the API's live connection: that many of the last
   * addresses in X-Forwarded-For are believed, as anyone can write the ones before. Too low a number only makes
   * people share the limits on sign-in tries.
   */
  trustedProxies: num(env.TRUSTED_PROXIES, 1),
  defaultQuotaBytes: num(env.DEFAULT_QUOTA_BYTES, 5 * 1024 ** 3),
  chunkBytes: num(env.UPLOAD_CHUNK_BYTES, 5 * 1024 ** 2),
  /** Longest one AI request may run before it is stopped; 0 means no limit. */
  /** Optional converter for old Office formats (the `converter` service); empty means they cannot be opened. */
  convertUrl: (env.CONVERT_URL || "").replace(/\/+$/, ""),
  /**
   * Maps in searches: free services on OpenStreetMap data, none of which needs an account. Each address can point at
   * a copy of your own: Nominatim for places, Valhalla for routes, OpenFreeMap for the map itself.
   */
  maps: {
    places: (env.MAP_PLACES_URL || "https://nominatim.openstreetmap.org").replace(/\/+$/, ""),
    routes: (env.MAP_ROUTES_URL || "https://valhalla1.openstreetmap.de").replace(/\/+$/, ""),
    tiles: (env.MAP_TILES_URL || "https://tiles.openfreemap.org").replace(/\/+$/, ""),
  },
  aiMaxSeconds: num(env.AI_MAX_REQUEST_SECONDS, 600),
  /** Speech-to-text for dictating requests: an OpenAI-compatible /v1/audio/transcriptions service, such as a local Whisper server. */
  stt: env.STT_BASE_URL
    ? { baseUrl: env.STT_BASE_URL.replace(/\/+$/, "").replace(/\/v1$/, ""), model: env.STT_MODEL || "whisper-1", apiKey: env.STT_API_KEY || "" }
    : null,
  /** The Sys:Admin addon, a container of its own. Both sides need the same secret. */
  sysAdmin: env.SYSADMIN_URL?.trim() && env.SYSADMIN_SECRET?.trim() ? { url: env.SYSADMIN_URL.trim().replace(/\/+$/, ""), secret: env.SYSADMIN_SECRET.trim() } : null,
  /** The Music addon, a container of its own that reads one folder. */
  music: env.MUSIC_URL?.trim() && env.MUSIC_SECRET?.trim() ? { url: env.MUSIC_URL.trim().replace(/\/+$/, ""), secret: env.MUSIC_SECRET.trim() } : null,
  maxMediaBytes: 50 * 1024 ** 2,
  /** Whether anyone may create an account once the first one exists, until an admin chooses in Settings. Off unless asked for. */
  allowSignup: env.ALLOW_SIGNUP === "true",
  /** When set, creating the first (admin) account needs this code. */
  setupCode: (env.SETUP_CODE || "").trim(),
  sessionDays: 30,
};
