import Fastify, { type RouteOptions } from "fastify";
import cookie from "@fastify/cookie";
import websocket from "@fastify/websocket";
import { ZodError } from "zod";
import { config } from "./config";
import { db, initDb } from "./db";
import { initStorage } from "./storage";
import { initRooms } from "./rooms";
import { LookFirst } from "./shield";
import { HttpError } from "./util";
import { authRoutes } from "./routes/auth";
import { fileRoutes } from "./routes/files";
import { sharingRoutes } from "./routes/sharing";
import { commentRoutes } from "./routes/comments";
import { collabRoutes } from "./routes/collab";
import { aiRoutes } from "./routes/ai";
import { anonymizerRoutes } from "./routes/anonymizer";
import { jobRoutes } from "./routes/jobs";
import { runRoutes } from "./routes/runs";
import { Runner } from "./runner";
import { startTelling } from "./tell";
import { startTagging } from "./musicTags";
import { startWatching } from "./watch";
import { deviceRoutes } from "./routes/devices";
import { passkeyRoutes } from "./routes/passkeys";
import { changeRoutes } from "./routes/changes";
import { addonRoutes } from "./routes/addons";
import { musicRoutes } from "./routes/music";
import { chatRoutes } from "./routes/chats";
import { researchRoutes } from "./routes/research";
import { settingsRoutes } from "./routes/settings";
import { mailRoutes } from "./routes/mail";
import { translationRoutes } from "./routes/translations";

/** Builds the HTTP + WebSocket server without listening. */
/** `onRoute` hears of every address the server answers at, for a test that asks them all. */
export async function buildApp(onRoute?: (route: RouteOptions) => void) {
  await initDb();
  await initStorage();
  await initRooms();

  const app = Fastify({
    logger: {
      level: config.isProd ? "info" : "warn",
      // Tickets and share-link tokens travel in addresses; they are not written to the log.
      serializers: {
        req: (req) => ({
          method: req.method,
          url: String(req.url ?? "").replace(/([?&]ticket=)[^&]+/, "$1…").replace(/(\/api\/links\/)[^/?]+/, "$1…"),
          remoteAddress: req.ip,
        }),
      },
    },
    trustProxy: (_address, hop) => hop < config.trustedProxies,
    bodyLimit: 1024 * 1024,
  });
  if (onRoute) app.addHook("onRoute", onRoute);

  // Uploads arrive as raw bytes with their real content type.
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: 16 * 1024 * 1024 } });

  app.setErrorHandler((err: any, req, reply) => {
    // The app offers to look through the file right away.
    if (err instanceof LookFirst) return reply.status(err.status).send({ error: err.message, look: [{ ...err.file, state: err.state }] });
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err instanceof ZodError) {
      const issue = err.issues[0];
      const field = issue?.path.join(".");
      return reply.status(400).send({ error: issue ? (field ? `${field}: ${issue.message}` : issue.message) : "Invalid request" });
    }
    if (typeof err?.statusCode === "number" && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: err.statusCode === 413 ? "That upload is too large" : err.message });
    }
    req.log.error(err);
    return reply.status(500).send({ error: "Something went wrong on the server" });
  });

  // Requests to the assistant that the server works on: those an earlier start left are gone on with.
  app.decorate("runner", new Runner(app));
  app.addHook("onReady", () => app.runner.open());
  app.addHook("preClose", () => app.runner.close());
  // What came of them is told to the person's devices.
  let hush = () => {};
  app.addHook("onReady", async () => void (hush = startTelling(app)));
  app.addHook("preClose", async () => hush());
  // Servers that people have watched.
  let rest = () => {};
  app.addHook("onReady", async () => void (rest = startWatching(app)));
  app.addHook("preClose", async () => rest());
  // Missing covers and tags of the music, once an admin wants them looked up.
  let still = async () => {};
  app.addHook("onReady", async () => void (still = startTagging(app)));
  app.addHook("preClose", async () => still());

  app.get("/healthz", async () => {
    await db.query("select 1");
    return { ok: true };
  });

  await app.register(
    async (api) => {
      await api.register(authRoutes);
      await api.register(deviceRoutes);
      await api.register(passkeyRoutes);
      await api.register(fileRoutes);
      await api.register(sharingRoutes);
      await api.register(commentRoutes);
      await api.register(aiRoutes);
      await api.register(anonymizerRoutes);
      await api.register(jobRoutes);
      await api.register(runRoutes);
      await api.register(changeRoutes);
      await api.register(researchRoutes);
      await api.register(chatRoutes);
      await api.register(addonRoutes);
      await api.register(musicRoutes);
      await api.register(settingsRoutes);
      await api.register(mailRoutes);
      await api.register(translationRoutes);
    },
    { prefix: "/api" },
  );
  await app.register(collabRoutes);

  return app;
}
