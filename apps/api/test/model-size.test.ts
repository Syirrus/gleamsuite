import "./own-data";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { buildApp } from "../src/app";

/** LM Studio as far as this goes: it says what is loaded, and refuses what is too long for it. */
const studio = { state: "loaded", loaded: 100_000 as number | undefined };
/** Other servers have no such list, and say it elsewhere. */
let other: Record<string, unknown> | null = null;
let server: Server;
let app: FastifyInstance;
let cookie = "";
const req = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers: { cookie }, ...(payload ? { payload } : {}) });
const size = async () => (await req("GET", "/ai/config")).json().contextTokens;

beforeAll(async () => {
  server = createServer((q, res) => {
    if (other && q.method === "GET") return void (other[q.url!] ? res.setHeader("content-type", "application/json").end(JSON.stringify(other[q.url!])) : res.writeHead(404).end("{}"));
    if (q.url === "/api/v0/models") return void res.setHeader("content-type", "application/json").end(JSON.stringify({ data: [{ id: "small", state: studio.state, loaded_context_length: studio.loaded, max_context_length: 1_048_576 }] }));
    res.setHeader("content-type", "text/event-stream").end(`data: ${JSON.stringify({ error: { message: "The number of tokens to keep from the initial prompt is greater than the context length. Try to load the model with a larger context length" } })}\n\n`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  app = await buildApp();
  const made = await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Ann", email: "ann@example.com", password: "correct horse" } });
  cookie = made.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  await req("PUT", "/settings/ai", { provider: "custom", model: "small", baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` });
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterAll(async () => {
  vi.useRealTimers();
  await app.close();
  server.close();
});

it("goes by what the model was loaded with, never by the most it could hold", async () => {
  expect(await size()).toBe(100_000);
  // Put away for a while: what it had is the best guess.
  Object.assign(studio, { state: "not-loaded", loaded: undefined });
  vi.setSystemTime(Date.now() + 61_000);
  expect(await size()).toBe(100_000);
  // Back with less. That is noticed within seconds.
  Object.assign(studio, { state: "loaded", loaded: 8_192 });
  vi.setSystemTime(Date.now() + 4_000);
  expect(await size()).toBe(8_192);
});

it("says what to do when a request is too long, and asks for the size again", async () => {
  studio.loaded = 4_096;
  expect(await size()).toBe(8_192);
  const answer = await req("POST", "/ai/agent", { module: "drive", fileId: "drive", messages: [{ role: "user", content: "Hello" }] });
  expect(answer.body).toContain("longer than what the model was loaded with");
  expect(await size()).toBe(4_096);
});

it("finds the size where other servers say it, and knows when nobody does", async () => {
  const of = async (says: Record<string, unknown>) => {
    other = says;
    vi.setSystemTime(Date.now() + 61_000);
    return size();
  };
  expect(await of({ "/health": { status: "ok", model: "small", max_context: 131_072, service: "strata" } })).toBe(131_072);
  expect(await of({ "/v1/models": { data: [{ id: "large", max_model_len: 1 }, { id: "small", max_model_len: 40_960 }] } })).toBe(40_960);
  expect(await of({ "/props": { default_generation_settings: { n_ctx: 16_384 } } })).toBe(16_384);
  // Another model than the one in use, or no word of it.
  expect(await of({ "/health": { model: "large", max_context: 131_072 } })).toBeNull();
  expect(await of({ "/health": { status: "ok" } })).toBeNull();
});
