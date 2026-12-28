import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import { readFileSync } from "node:fs";
import { Commands } from "./command.ts";
import type { Undos } from "./safe.ts";
import type { Servers } from "./servers.ts";
import { Trouble } from "./ssh.ts";
import { call, TOOLS } from "./tools.ts";
import { derive } from "./vault.ts";

/*
 * The door to this container. Only GleamSuite has its key, and says for which person it asks. The tools are offered
 * over MCP, for the AI; adding and removing servers is apart from them, so that the AI has no way to it.
 */

const ADDON = JSON.parse(readFileSync(new URL("../addon.json", import.meta.url), "utf8")) as { id: string; name: string; version: string };

/** What GleamSuite shows at the door. Made from the secret, which itself is never sent. */
export const doorKey = (secret: string): string => derive(secret, "door").toString("hex");

const MOST_BODY = 100_000;
async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    if ((size += part.length) > MOST_BODY) throw new Trouble("This is too long.", 413);
    parts.push(part);
  }
  if (!size) return {};
  try {
    const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    /* said below */
  }
  throw new Trouble("This cannot be read.", 400);
}

const VERSIONS = ["2025-06-18", "2025-03-26"];

export function openDoor(servers: Servers, undos: Undos, secret: string, log: (line: string) => void = () => {}, at: ConstructorParameters<typeof Commands>[2] = {}): HttpServer {
  const key = Buffer.from(`Bearer ${doorKey(secret)}`);
  const commands = new Commands(servers, undos, at);
  const allowed = (req: IncomingMessage) => {
    const shown = Buffer.from(req.headers.authorization ?? "");
    return shown.length === key.length && timingSafeEqual(shown, key);
  };

  /** MCP, as far as it is needed: one question, one answer, nothing remembered between them. */
  async function mcp(owner: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    const { id, method } = body;
    const params = (body.params ?? {}) as Record<string, unknown>;
    if (id === undefined || id === null) return undefined;
    const answer = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    const no = (code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });
    switch (method) {
      case "initialize":
        return answer({ protocolVersion: VERSIONS.includes(params.protocolVersion as string) ? params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: ADDON.name, version: ADDON.version } });
      case "ping":
        return answer({});
      case "tools/list":
        return answer({ tools: TOOLS });
      case "tools/call": {
        const name = String(params.name ?? "");
        if (!TOOLS.some((t) => t.name === name)) return no(-32602, `There is no tool called ${name.slice(0, 60)}.`);
        try {
          // The yes of the person stands beside what the AI wrote, not in it.
          const { approved, next } = (params._meta ?? {}) as { approved?: unknown; next?: unknown };
          return answer(await call(servers, commands, owner, name, (params.arguments ?? {}) as Record<string, unknown>, signal, typeof approved === "string" ? approved : undefined, Array.isArray(next) ? next.slice(0, 40).map(String) : []));
        } catch (err) {
          if (!(err instanceof Trouble)) log(`${name} failed: ${(err as Error).stack ?? String(err)}`);
          return answer({ content: [{ type: "text", text: err instanceof Trouble ? err.message : "Something went wrong inside Sys:Admin." }], isError: true });
        }
      }
    }
    return no(-32601, "This is not offered here.");
  }

  async function answer(req: IncomingMessage, signal: AbortSignal): Promise<[number, unknown]> {
    const path = new URL(req.url ?? "/", "http://door").pathname;
    if (path === "/health") return [200, { ok: true }];
    if (!allowed(req)) throw new Trouble("GleamSuite and Sys:Admin have different secrets. Set the same SYSADMIN_SECRET for both.", 401);
    if (path === "/addon") return [200, { ...ADDON, build: process.env.GLEAMSUITE_BUILD || null }];
    const owner = String(req.headers["x-gleam-person"] ?? "");
    if (!/^[\w-]{1,100}$/.test(owner)) throw new Trouble("Nobody is said to be asking.", 400);
    const body = req.method === "GET" || req.method === "DELETE" ? {} : await bodyOf(req);
    if (path === "/mcp") {
      if (req.method !== "POST") throw new Trouble("Only POST is answered here.", 405);
      const said = await mcp(owner, body, signal);
      return said === undefined ? [202, null] : [200, said];
    }
    const [, first, id, what, which] = path.split("/");
    if (first === "servers") {
      const way = `${req.method} ${id ? ":id" : ""}${what ? `/${what}` : ""}`;
      switch (way) {
        case "GET ": return [200, { servers: servers.list(owner) }];
        case "POST ": return [201, { server: servers.add(owner, body) }];
        case "PATCH :id": return [200, { server: servers.rename(owner, id!, body.name) }];
        case "DELETE :id": return servers.remove(owner, id!), commands.forget(id!), [200, { ok: true }];
        case "POST :id/connect": return [200, await servers.knock(owner, id!, body)];
        case "POST :id/confirm": return [200, { server: await servers.confirm(owner, id!, body) }];
        case "POST :id/unlock": return await servers.unlock(owner, id!, body.password), [200, { ok: true }];
        case "GET :id/check": return [200, { found: await servers.check(owner, id!) }];
        case "GET :id/running": return [200, { running: commands.running(owner, id!, which ?? "") }];
        case "GET :id/undos": return [200, { undos: commands.undosOf(owner, id!) }];
        case "POST :id/undo": return [200, await commands.undo(owner, id!, body.undo, body.anyway === true)];
        case "POST :id/refresh": return [200, { server: await servers.refresh(owner, id!) }];
      }
    }
    throw new Trouble("There is nothing here.", 404);
  }

  return createServer((req, res) => {
    // Whoever asked has gone: the look on the server is stopped too.
    const gone = new AbortController();
    // Whoever waits for a long command hears now and then that it still runs: empty space, which JSON allows.
    const still = setInterval(() => {
      if (!new URL(req.url ?? "/", "http://door").pathname.startsWith("/mcp") || !allowed(req)) return;
      if (!res.headersSent) res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.write(" ");
    }, 60_000);
    res.on("close", () => {
      clearInterval(still);
      gone.abort();
    });
    answer(req, gone.signal)
      .catch((err: unknown): [number, unknown] => {
        if (err instanceof Trouble) return [err.status, { error: err.message }];
        log(`${req.method} ${req.url} failed: ${(err as Error).stack ?? String(err)}`);
        return [500, { error: "Something went wrong inside Sys:Admin." }];
      })
      .then(([status, body]) => {
        clearInterval(still);
        if (res.destroyed) return;
        if (!res.headersSent) res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
        res.end(body === null ? undefined : JSON.stringify(body));
      });
  });
}
