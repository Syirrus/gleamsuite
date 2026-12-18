import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { buildApp } from "../src/app";
import { flushAll } from "../src/rooms";

let app: FastifyInstance;
let port: number;

/** A signed-in (or anonymous) browser: keeps cookies between requests. */
class Client {
  cookies: Record<string, string> = {};

  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await app.inject({
      method: method as any,
      url,
      headers: {
        cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "),
        ...(body !== undefined && !raw ? { "content-type": "application/json" } : {}),
        ...(raw ? { "content-type": "application/octet-stream" } : {}),
        ...headers,
      },
      payload: body === undefined ? undefined : raw ? (body as Buffer) : JSON.stringify(body),
    });
    for (const c of res.cookies) this.cookies[c.name] = c.value;
    let json: any = null;
    try {
      json = res.json();
    } catch {}
    return { status: res.statusCode, json, res };
  }

  static async register(name: string) {
    const c = new Client();
    const r = await c.req("POST", "/api/auth/register", { name, email: `${name.toLowerCase()}@example.com`, password: "correct horse" });
    expect(r.status).toBe(200);
    return Object.assign(c, { user: r.json.user as { id: string; isAdmin: boolean } });
  }
}

async function upload(c: Client, name: string, data: Buffer, parentId: string | null = null) {
  const init = await c.req("POST", "/api/uploads", { name, size: data.length, mime: "text/plain", parentId });
  if (init.status !== 200) return init;
  const { uploadId, chunkSize, chunks } = init.json;
  for (let i = 0; i < chunks; i++) {
    const r = await c.req("PUT", `/api/uploads/${uploadId}/chunks/${i}`, data.subarray(i * chunkSize, (i + 1) * chunkSize));
    expect(r.status).toBe(200);
  }
  return c.req("POST", `/api/uploads/${uploadId}/complete`);
}

/** Minimal Yjs WebSocket client speaking the y-websocket protocol. */
function connect(fileId: string, ticket: string) {
  const doc = new Y.Doc();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/${fileId}?ticket=${encodeURIComponent(ticket)}`);
  ws.binaryType = "nodebuffer";
  const send = (write: (enc: encoding.Encoder) => void) => {
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    write(enc);
    ws.send(encoding.toUint8Array(enc));
  };
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== ws && ws.readyState === ws.OPEN) send((enc) => syncProtocol.writeUpdate(enc, update));
  });
  ws.on("message", (data: Buffer) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    if (decoding.readVarUint(decoder) !== 0) return;
    const enc = encoding.createEncoder();
    encoding.writeVarUint(enc, 0);
    syncProtocol.readSyncMessage(decoder, enc, doc, ws);
    if (encoding.length(enc) > 1) ws.send(encoding.toUint8Array(enc));
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.once("open", () => {
      send((enc) => syncProtocol.writeSyncStep1(enc, doc));
      resolve();
    });
    ws.once("error", reject);
  });
  const closed = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));
  return { doc, ws, opened, closed };
}

const until = async (check: () => boolean, ms = 5000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting for condition");
    await new Promise((r) => setTimeout(r, 20));
  }
};

beforeAll(async () => {
  app = await buildApp();
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await flushAll();
  await app.close();
});

describe("api", () => {
  let ada: Awaited<ReturnType<typeof Client.register>>;
  let bob: Awaited<ReturnType<typeof Client.register>>;

  it("makes the first account the admin", async () => {
    ada = await Client.register("Ada");
    bob = await Client.register("Bob");
    expect(ada.user.isAdmin).toBe(true);
    expect(bob.user.isAdmin).toBe(false);
    expect((await new Client().req("GET", "/api/auth/me")).status).toBe(401);
    const bad = await new Client().req("POST", "/api/auth/login", { email: "ada@example.com", password: "wrong" });
    expect(bad.status).toBe(401);
  });

  it("uploads in chunks, downloads, versions and enforces quota", async () => {
    const data = Buffer.from("x".repeat(2500));
    const first = await upload(ada, "notes.txt", data);
    expect(first.status).toBe(200);
    expect(first.json.file.size).toBe(2500);
    const fileId = first.json.file.id;

    const dl = await ada.req("GET", `/api/files/${fileId}/download`);
    expect(dl.res.rawPayload.equals(data)).toBe(true);
    expect(dl.res.headers["content-disposition"]).toContain("attachment");

    const second = await upload(ada, "notes.txt", Buffer.from("second version"));
    expect(second.json.newVersion).toBe(true);
    expect(second.json.file.id).toBe(fileId);
    const versions = await ada.req("GET", `/api/files/${fileId}/versions`);
    expect(versions.json.versions).toHaveLength(1);

    const restore = await ada.req("POST", `/api/files/${fileId}/versions/${versions.json.versions[0].id}/restore`);
    expect(restore.status).toBe(200);
    expect((await ada.req("GET", `/api/files/${fileId}/download`)).res.rawPayload.equals(data)).toBe(true);

    const tooBig = await upload(ada, "big.bin", Buffer.alloc(200_000));
    expect(tooBig.status).toBe(413);

    expect((await bob.req("GET", `/api/files/${fileId}/download`)).status).toBe(404);
  });

  it("organises folders, trash and search", async () => {
    const folder = (await ada.req("POST", "/api/files", { name: "Projects", kind: "folder" })).json.file;
    const doc = (await ada.req("POST", "/api/files", { name: "Quarterly plan", kind: "doc", parentId: folder.id })).json.file;
    const inFolder = await ada.req("GET", `/api/files?parent=${folder.id}`);
    expect(inFolder.json.files.map((f: any) => f.id)).toEqual([doc.id]);
    expect(inFolder.json.breadcrumbs).toEqual([{ id: folder.id, name: "Projects" }]);

    expect((await ada.req("PATCH", `/api/files/${folder.id}`, { parentId: folder.id })).status).toBe(400);

    const search = await ada.req("GET", "/api/files?q=quart");
    expect(search.json.files.map((f: any) => f.id)).toContain(doc.id);
    expect((await bob.req("GET", "/api/files?q=quart")).json.files).toHaveLength(0);

    await ada.req("PATCH", `/api/files/${folder.id}`, { trashed: true });
    expect((await ada.req("GET", "/api/files?q=quart")).json.files).toHaveLength(0);
    const trash = await ada.req("GET", "/api/files?view=trash");
    expect(trash.json.files.map((f: any) => f.id)).toEqual([folder.id]);
    expect((await ada.req("DELETE", `/api/files/${doc.id}`)).status).toBe(200);
    await ada.req("PATCH", `/api/files/${folder.id}`, { trashed: false });
    expect((await ada.req("GET", "/api/files")).json.files.map((f: any) => f.id)).toContain(folder.id);
  });

  it("applies roles from grants, folders and links", async () => {
    const folder = (await ada.req("POST", "/api/files", { name: "Shared", kind: "folder" })).json.file;
    const sheet = (await ada.req("POST", "/api/files", { name: "Budget", kind: "sheet", parentId: folder.id })).json.file;

    expect((await bob.req("GET", `/api/files/${sheet.id}`)).status).toBe(404);
    await ada.req("PUT", `/api/files/${folder.id}/permissions`, { email: "bob@example.com", role: "commenter" });
    expect((await bob.req("GET", `/api/files/${sheet.id}`)).json.file.role).toBe("commenter");
    expect((await bob.req("PATCH", `/api/files/${sheet.id}`, { name: "Hacked" })).status).toBe(403);
    expect((await bob.req("PUT", `/api/files/${sheet.id}/permissions`, { email: "bob@example.com", role: "editor" })).status).toBe(403);
    expect((await bob.req("GET", "/api/files?view=shared")).json.files.map((f: any) => f.id)).toEqual([folder.id]);

    const c = await bob.req("POST", `/api/files/${sheet.id}/comments`, { body: "Check B2", anchor: "Sheet1!B2" });
    expect(c.status).toBe(200);
    expect((await ada.req("PATCH", `/api/comments/${c.json.comment.id}`, { resolved: true })).status).toBe(200);

    const link = (await ada.req("POST", `/api/files/${sheet.id}/links`, { role: "editor", password: "open sesame" })).json.link;
    const guest = new Client();
    expect((await guest.req("GET", `/api/links/${link.token}`)).json.needsPassword).toBe(true);
    expect((await guest.req("POST", `/api/links/${link.token}/access`, { password: "nope" })).status).toBe(401);
    expect((await guest.req("GET", `/api/files/${sheet.id}`)).status).toBe(404);
    expect((await guest.req("POST", `/api/links/${link.token}/access`, { password: "open sesame" })).status).toBe(200);
    expect((await guest.req("GET", `/api/files/${sheet.id}`)).json.file.role).toBe("editor");
    expect((await guest.req("GET", `/api/files/${sheet.id}/sharing`)).json.permissions).toEqual([]);

    await ada.req("DELETE", `/api/links/${link.id}`);
    expect((await guest.req("GET", `/api/files/${sheet.id}`)).status).toBe(404);

    const expired = await ada.req("POST", `/api/files/${sheet.id}/links`, { role: "viewer", expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect(expired.status).toBe(400);
  });

  it("syncs edits over WebSocket, blocks read-only writers and restores versions", async () => {
    const doc = (await ada.req("POST", "/api/files", { name: "Live", kind: "doc" })).json.file;
    await ada.req("PUT", `/api/files/${doc.id}/permissions`, { email: "bob@example.com", role: "viewer" });
    const adaTicket = (await ada.req("POST", `/api/files/${doc.id}/ticket`)).json;
    const bobTicket = (await bob.req("POST", `/api/files/${doc.id}/ticket`)).json;
    expect(adaTicket.role).toBe("owner");
    expect(bobTicket.role).toBe("viewer");

    const bad = connect(doc.id, "forged.ticket");
    expect(await bad.closed).toBe(4003);

    const a = connect(doc.id, adaTicket.ticket);
    const b = connect(doc.id, bobTicket.ticket);
    await Promise.all([a.opened, b.opened]);
    a.doc.getText("t").insert(0, "hello");
    await until(() => b.doc.getText("t").toString() === "hello");

    b.doc.getText("t").insert(0, "viewer edit ");
    await new Promise((r) => setTimeout(r, 200));
    expect(a.doc.getText("t").toString()).toBe("hello");

    expect((await ada.req("POST", `/api/files/${doc.id}/versions`, { label: "v1" })).status).toBe(200);
    a.doc.getText("t").insert(5, " world");
    await until(() => b.doc.getText("t").toString().includes("world"));

    const versions = (await ada.req("GET", `/api/files/${doc.id}/versions`)).json.versions;
    const v1 = versions.find((v: any) => v.label === "v1");
    expect((await ada.req("POST", `/api/files/${doc.id}/versions/${v1.id}/restore`)).status).toBe(200);
    expect(await a.closed).toBe(4001);

    // The old ticket is tied to the replaced document and must be refused.
    const stale = connect(doc.id, adaTicket.ticket);
    expect(await stale.closed).toBe(4001);

    const fresh = connect(doc.id, (await ada.req("POST", `/api/files/${doc.id}/ticket`)).json.ticket);
    await fresh.opened;
    await until(() => fresh.doc.getText("t").toString() === "hello");
    fresh.ws.close();
    b.ws.close();
  });

  it("manages branding and AI settings as admin only", async () => {
    expect((await bob.req("PUT", "/api/settings/branding", { workspaceName: "Nope" })).status).toBe(403);
    expect((await ada.req("PUT", "/api/settings/branding", { workspaceName: "Acme Docs" })).json.workspaceName).toBe("Acme Docs");
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    const logo = await ada.req("POST", "/api/settings/branding/logo", svg, { "content-type": "image/svg+xml" });
    expect(logo.json.logoUrl).toMatch(/^\/api\/assets\/logo-light-.+\.svg$/);
    const asset = await new Client().req("GET", logo.json.logoUrl);
    expect(asset.res.headers["content-type"]).toBe("image/svg+xml");
    expect(asset.res.headers["content-security-policy"]).toContain("sandbox");
    expect((await ada.req("POST", "/api/settings/branding/logo", Buffer.from("x"), { "content-type": "text/html" })).status).toBe(415);
    expect((await new Client().req("GET", "/api/settings/branding")).json.workspaceName).toBe("Acme Docs");

    expect((await ada.req("GET", "/api/ai/config")).json.configured).toBe(false);
    expect((await bob.req("PUT", "/api/settings/ai", { provider: "ollama", model: "llama3" })).status).toBe(403);
    const saved = await ada.req("PUT", "/api/settings/ai", { provider: "custom", model: "m", baseUrl: "http://127.0.0.1:9/v1", apiKey: "secret" });
    expect(saved.json).toMatchObject({ configured: true, provider: "custom", hasApiKey: true, source: "settings" });
    expect(JSON.stringify(saved.json)).not.toContain("secret");
    expect((await bob.req("GET", "/api/ai/config")).json).toMatchObject({ configured: true, hasApiKey: false, baseUrl: null });
    expect((await ada.req("DELETE", "/api/settings/ai")).json.configured).toBe(false);
  });
});
