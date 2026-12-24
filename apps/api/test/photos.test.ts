import "./own-data";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it } from "vitest";
import { buildApp } from "../src/app";

const DOT = "data:image/png;base64,iVBORw0KGgo=";
/** A model that says what colour it sees when it has eyes, and keeps what it was sent. */
const model = { eyes: true, got: [] as any[] };
let server: Server;
let app: FastifyInstance;
let cookie = "";
let port = 0;
const req = async (method: "GET" | "POST" | "PUT", url: string, payload?: object | Buffer, as = cookie) =>
  app.inject({ method, url: `/api${url}`, headers: { cookie: as, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) }, ...(payload ? { payload } : {}) });
const signUp = async (name: string) => {
  const made = await app.inject({ method: "POST", url: name === "Ann" ? "/api/auth/register" : "/api/auth/login", payload: { name, email: `${name.toLowerCase()}@example.com`, password: "correct horse" } });
  return made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
};
const upload = async (name: string) => {
  const { uploadId } = (await req("POST", "/uploads", { name, size: 4, mime: "image/jpeg" })).json();
  await req("PUT", `/uploads/${uploadId}/chunks/0`, Buffer.from("fake"));
  await req("POST", `/uploads/${uploadId}/complete`);
  const { files } = (await req("GET", "/files")).json();
  return files.find((f: { name: string }) => f.name === name).id as string;
};
const ask = (more: object, as?: string) => req("POST", "/ai/agent", { module: "drive", fileId: "drive", messages: [{ role: "user", content: "What is this?", images: [DOT] }], ...more }, as);
const system = () => JSON.stringify(model.got.at(-1).messages.find((m: { role: string }) => m.role === "system") ?? model.got.at(-1));
const use = (name: string) => req("PUT", "/settings/ai", { provider: "custom", model: name, baseUrl: `http://127.0.0.1:${port}/v1` });

beforeAll(async () => {
  server = createServer(async (q, res) => {
    if (q.method === "GET") return void res.writeHead(404).end("{}");
    let raw = "";
    for await (const part of q) raw += part;
    model.got.push(JSON.parse(raw));
    const text = /What colour is this square/.test(raw) ? (model.eyes ? "Red" : "I cannot tell") : "A computer";
    res.setHeader("content-type", "text/event-stream").end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  app = await buildApp();
  cookie = await signUp("Ann");
  await use("seeing");
});
afterAll(async () => {
  await app.close();
  server.close();
});

it("tells the model which photo it was given, and what it was not shown", async () => {
  const [photo, other] = [await upload("computer.jpeg"), await upload("other.png")];
  const { files } = (await req("POST", "/ai/references", { ids: [photo] })).json();
  expect(files[0]).toMatchObject({ name: "computer.jpeg", readable: false, picture: true });

  expect((await ask({ references: [photo, other], photos: [photo] })).body).toContain("A computer");
  expect(JSON.stringify(model.got.at(-1).messages)).toContain(DOT);
  expect(system()).toMatch(/you can see it.*computer\.jpeg/);
  expect(system()).toMatch(/you have not seen it: \\"other\.png\\" \(a picture that was not shown/);

  // An id that is not among the attached files is not passed off as one.
  await ask({ references: [other], photos: [photo] });
  expect(system()).not.toContain("computer.jpeg");
});

it("does not hand photos to a model that cannot see them, but goes on without", async () => {
  const photo = await upload("computer.jpeg");
  model.eyes = false;
  await use("blind");
  const refused = await ask({ references: [photo], photos: [photo] });
  expect([refused.statusCode, refused.body]).toEqual([400, expect.stringContaining("cannot see pictures")]);
  const without = await req("POST", "/ai/agent", { module: "drive", fileId: "drive", references: [photo], messages: [{ role: "user", content: "What is this?" }] });
  expect(without.statusCode).toBe(200);
  expect(system()).toContain("never guess what it says");
});

it("keeps other people's photos out", async () => {
  const photo = await upload("private.jpg");
  await req("POST", "/users", { email: "bob@example.com", name: "Bob", password: "correct horse" });
  const bob = await signUp("Bob");
  expect(bob).not.toBe("");
  expect((await ask({ references: [photo], photos: [photo] }, bob)).statusCode).toBe(404);
});
