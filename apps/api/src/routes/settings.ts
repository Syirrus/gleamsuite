import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DEFAULT_BRANDING, cleanTheme, type Branding } from "@gleamsuite/core";
import { requireAdmin } from "../auth";
import { getSetting, setSetting } from "../db";
import { storage } from "../storage";
import { appOn } from "../jobs";
import { HttpError, id, notFound } from "../util";

const LOGO_TYPES: Record<string, string> = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg" };
const EXT_TYPES: Record<string, string> = { svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg" };
const MAX_LOGO_BYTES = 1024 * 1024;

async function branding(): Promise<Branding> {
  return { ...DEFAULT_BRANDING, ...((await getSetting<Partial<Branding>>("branding")) ?? {}), app: await appOn() };
}

const assetName = (url: string | null) => url?.split("/").pop() ?? null;

export async function settingsRoutes(app: FastifyInstance) {
  app.get("/settings/branding", async (_req, reply) => {
    reply.header("cache-control", "no-cache");
    return branding();
  });

  app.put("/settings/branding", async (req) => {
    await requireAdmin(req);
    const body = z.object({ workspaceName: z.string().trim().min(1).max(60) }).parse(req.body);
    const next = { ...(await branding()), workspaceName: body.workspaceName };
    await setSetting("branding", next);
    return next;
  });

  /** The look everyone starts with, and whether people may choose their own. */
  app.put("/settings/look", async (req) => {
    await requireAdmin(req);
    const body = z
      .object({
        theme: z.record(z.string(), z.unknown()).nullable(),
        mode: z.enum(["light", "dark", "system"]),
        locked: z.boolean(),
      })
      .parse(req.body);
    const next: Branding = { ...(await branding()), theme: cleanTheme(body.theme), themeMode: body.mode, themeLocked: body.locked };
    await setSetting("branding", next);
    return next;
  });

  /** Upload a logo. `variant=dark` sets the dark-mode logo. Body is the raw image. */
  app.post("/settings/branding/logo", { bodyLimit: MAX_LOGO_BYTES }, async (req) => {
    await requireAdmin(req);
    const { variant } = z.object({ variant: z.enum(["light", "dark"]).default("light") }).parse(req.query);
    const mime = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    const ext = LOGO_TYPES[mime];
    if (!ext) throw new HttpError(415, "Upload an SVG, PNG or JPG image");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "Empty upload");
    const current = await branding();
    const field = variant === "dark" ? "logoDarkUrl" : "logoUrl";
    const name = `logo-${variant}-${id(6)}.${ext}`;
    await storage.put(`branding/${name}`, req.body);
    const old = assetName(current[field]);
    if (old) await storage.delete(`branding/${old}`).catch(() => {});
    // A new file name per upload lets browsers cache logos forever.
    const next = { ...current, [field]: `/api/assets/${name}` };
    await setSetting("branding", next);
    return next;
  });

  app.delete("/settings/branding/logo", async (req) => {
    await requireAdmin(req);
    const { variant } = z.object({ variant: z.enum(["light", "dark"]).default("light") }).parse(req.query);
    const current = await branding();
    const field = variant === "dark" ? "logoDarkUrl" : "logoUrl";
    const old = assetName(current[field]);
    if (old) await storage.delete(`branding/${old}`).catch(() => {});
    const next = { ...current, [field]: null };
    await setSetting("branding", next);
    return next;
  });

  app.get("/assets/:name", async (req, reply) => {
    const { name } = req.params as { name: string };
    const match = /^logo-(light|dark)-[\w-]+\.(svg|png|jpg)$/.exec(name);
    if (!match) throw notFound();
    let stream;
    try {
      stream = await storage.get(`branding/${name}`);
    } catch {
      throw notFound();
    }
    reply
      .header("content-type", EXT_TYPES[match[2]!]!)
      .header("cache-control", "public, max-age=31536000, immutable")
      .header("x-content-type-options", "nosniff")
      // Uploaded SVGs are only ever shown through <img>; this keeps them inert if opened directly.
      .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.send(stream);
  });
}
