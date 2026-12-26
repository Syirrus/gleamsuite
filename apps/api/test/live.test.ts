import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import WebSocket from "ws";
// What the web image loads in front of Next.
import { carry } from "../../web/live.cjs";

let api: FastifyInstance;
let web: Server;
let at = "";
const seen: { cookie?: string; url?: string }[] = [];

beforeAll(async () => {
  api = Fastify();
  await api.register(websocket);
  api.get("/ws/:id", { websocket: true }, (socket, req) => {
    seen.push({ cookie: req.headers.cookie, url: req.url });
    socket.send("hello");
    socket.on("message", (m: Buffer, binary: boolean) => (String(m) === "bye" ? socket.close(4401, "invalid ticket") : socket.send(m, { binary })));
  });
  await api.listen({ port: 0, host: "127.0.0.1" });
  process.env.API_INTERNAL_URL = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  web = carry(createServer((_req, res) => res.end("a page")));
  // Next has a listener of its own, which ends what it does not know.
  web.on("upgrade", (_req, socket) => socket.end());
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  at = `127.0.0.1:${(web.address() as AddressInfo).port}`;
});
afterAll(async () => {
  delete process.env.API_INTERNAL_URL;
  web.close();
  await api.close();
});

const open = (path: string) => {
  const ws = new WebSocket(`ws://${at}${path}`);
  const got: (string | Buffer)[] = [];
  ws.on("message", (m: Buffer, binary: boolean) => got.push(binary ? m : String(m)));
  ws.on("error", () => {});
  const ended = new Promise<{ code: number; reason: string }>((r) => ws.on("close", (code, reason) => r({ code, reason: String(reason) })));
  const until = async (n: number) => {
    for (let i = 0; got.length < n && i < 500; i++) await new Promise((r) => setTimeout(r, 10));
    return got;
  };
  return { ws, until, ended };
};

describe("the live connection through the web app", () => {
  it("goes both ways, with what the server says first and why it ends", async () => {
    const { ws, until, ended } = open("/ws/abc_1-2?ticket=t.k");
    expect(await until(1)).toEqual(["hello"]);
    const big = new Uint8Array(3_000_000).map((_, i) => i % 251);
    ws.send(big);
    expect(Buffer.compare((await until(2))[1] as Buffer, big)).toBe(0);
    ws.send("bye");
    expect(await ended).toMatchObject({ code: 4401, reason: "invalid ticket" });
    expect(seen).toEqual([{ cookie: undefined, url: "/ws/abc_1-2?ticket=t.k" }]);
  });

  it("is for open files only, and leaves pages alone", async () => {
    for (const path of ["/api/files", "/ws/", "/ws/a/../../api/files", "/wsx/a", "/ws/a%2Fb"]) expect((await open(path).ended).code, path).toBe(1006);
    expect(seen).toHaveLength(1);
    expect(await (await fetch(`http://${at}/ws/abc`)).text()).toBe("a page");
  });

  it("ends when the API is not there", async () => {
    const was = process.env.API_INTERNAL_URL;
    process.env.API_INTERNAL_URL = "http://127.0.0.1:9";
    expect((await open("/ws/abc").ended).code).toBe(1006);
    process.env.API_INTERNAL_URL = was;
  });
});
