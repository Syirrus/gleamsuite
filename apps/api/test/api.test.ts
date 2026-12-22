import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import * as Y from "yjs";
import { strToU8, zipSync } from "fflate";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { flushAll } from "../src/rooms";
import { DOC_FRAGMENT, SHEETS_CELLS, SLIDES_LIST, cellKey } from "@gleamsuite/core";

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

  /** An account made by an admin, signed in with the password the admin chose. */
  static async added(admin: Client, name: string) {
    const email = `${name.toLowerCase()}@example.com`;
    const made = await admin.req("POST", "/api/users", { name, email, password: "correct horse" });
    expect(made.status).toBe(200);
    const c = new Client();
    const r = await c.req("POST", "/api/auth/login", { email, password: "correct horse" });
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
    expect(ada.user.isAdmin).toBe(true);
    // After the first account, sign-up is closed: people are added by an admin.
    const stranger = await new Client().req("POST", "/api/auth/register", { name: "Eve", email: "eve@example.com", password: "correct horse" });
    expect(stranger.status).toBe(403);
    bob = await Client.added(ada, "Bob");
    expect(bob.user.isAdmin).toBe(false);
    expect((await bob.req("POST", "/api/users", { name: "Mal", email: "mal@example.com", password: "correct horse" })).status).toBe(403);
    // Without outgoing mail an account needs a password to pass on.
    expect((await ada.req("POST", "/api/users", { name: "Cy", email: "cy@example.com" })).status).toBe(400);
    expect((await ada.req("POST", "/api/users", { name: "Bob Again", email: "bob@example.com", password: "correct horse" })).status).toBe(409);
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

  it("lists a file's saved versions for the assistant, only to people who can see it", async () => {
    const doc = (await ada.req("POST", "/api/files", { name: "History test", kind: "sheet" })).json.file;
    const none = await ada.req("POST", "/api/ai/history", { id: doc.id, what: "versions" });
    expect(none.json.text).toContain("no saved versions");
    expect((await ada.req("POST", `/api/files/${doc.id}/versions`, { label: "First draft" })).status).toBe(200);
    const list = await ada.req("POST", "/api/ai/history", { id: doc.id, what: "versions" });
    expect(list.json.text).toContain('1. ');
    expect(list.json.text).toContain('named "First draft"');
    expect((await bob.req("POST", "/api/ai/history", { id: doc.id, what: "versions" })).status).toBeGreaterThanOrEqual(403);
  });

  it("creates a document that starts with content, and refuses anything else", async () => {
    const made = new Y.Doc();
    const para = new Y.XmlElement("paragraph");
    para.insert(0, [new Y.XmlText("Rewritten resume with a stronger summary")]);
    made.getXmlFragment(DOC_FRAGMENT).insert(0, [para]);
    const state = Buffer.from(Y.encodeStateAsUpdate(made)).toString("base64");

    const doc = await ada.req("POST", "/api/files", { name: "Resume 2026", kind: "doc", state });
    expect(doc.status).toBe(200);
    const saved = await ada.req("GET", `/api/files/${doc.json.file.id}/state`);
    const back = new Y.Doc();
    Y.applyUpdate(back, new Uint8Array(saved.res.rawPayload));
    expect(back.getXmlFragment(DOC_FRAGMENT).toString()).toContain("stronger summary");
    expect((await ada.req("GET", "/api/files?q=stronger")).json.files.map((f: any) => f.id)).toContain(doc.json.file.id);

    expect((await ada.req("POST", "/api/files", { name: "Sheet", kind: "sheet", state })).status).toBe(400);
    expect((await ada.req("POST", "/api/files", { name: "Junk", kind: "doc", state: Buffer.from("not a document").toString("base64") })).status).toBe(400);
    const empty = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())).toString("base64");
    expect((await ada.req("POST", "/api/files", { name: "Empty", kind: "doc", state: empty })).status).toBe(400);
  });

  it("gives the assistant file details, and a photo's location only when an admin allows it", async () => {
    // A tiny JPEG whose EXIF block names a camera and records a place (51.5 N, 0.125 W).
    const exif = (() => {
      const ifd = (list: [number, number, number, Buffer][], start: number) => {
        const head = Buffer.alloc(2 + list.length * 12 + 4);
        head.writeUInt16LE(list.length, 0);
        let extra = start + head.length;
        const tail: Buffer[] = [];
        list.forEach(([tag, type, count, value], i) => {
          const at = 2 + i * 12;
          head.writeUInt16LE(tag, at);
          head.writeUInt16LE(type, at + 2);
          head.writeUInt32LE(count, at + 4);
          if (value.length <= 4) value.copy(head, at + 8);
          else {
            head.writeUInt32LE(extra, at + 8);
            tail.push(value);
            extra += value.length;
          }
        });
        return Buffer.concat([head, ...tail]);
      };
      const rational = (...pairs: [number, number][]) => Buffer.concat(pairs.map(([a, b]) => { const x = Buffer.alloc(8); x.writeUInt32LE(a, 0); x.writeUInt32LE(b, 4); return x; }));
      const ascii = (t: string) => Buffer.from(`${t}\0`, "latin1");
      const u32 = (n: number) => { const x = Buffer.alloc(4); x.writeUInt32LE(n, 0); return x; };
      const make = ascii("TestCam");
      // IFD0 at 8 holds Make and a pointer to the GPS block, which follows it.
      const ifd0Size = 2 + 2 * 12 + 4 + make.length;
      const gpsAt = 8 + ifd0Size;
      const ifd0 = ifd([[0x010f, 2, make.length, make], [0x8825, 4, 1, u32(gpsAt)]], 8);
      const gps = ifd([[1, 2, 2, ascii("N")], [2, 5, 3, rational([51, 1], [30, 1], [0, 1])], [3, 2, 2, ascii("W")], [4, 5, 3, rational([0, 1], [7, 1], [30, 1])]], gpsAt);
      const tiff = Buffer.concat([Buffer.from("II*\0", "latin1"), u32(8), ifd0, gps]);
      const app1 = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
      const len = Buffer.alloc(2);
      len.writeUInt16BE(app1.length + 2, 0);
      const sof = Buffer.from([0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x30, 0x00, 0x40, 0x01, 0x01, 0x11, 0x00]);
      return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, app1, sof, Buffer.from([0xff, 0xd9])]);
    })();
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Pages /Count 3 /Kids [] >> endobj\n2 0 obj << /Title (Lemon \\(cake\\) notes) /Author <FEFF004100640061> /CreationDate (D:20240131093000+01'00') >> endobj\ntrailer << /Info 2 0 R >>\n%%EOF", "latin1");
    const docx = Buffer.from(zipSync({ "docProps/core.xml": strToU8('<cp:coreProperties><dc:title>Quarterly &amp; plan</dc:title><dc:creator>Grace</dc:creator></cp:coreProperties>'), "word/document.xml": strToU8("<w:document/>") }));

    const ids: Record<string, string> = {};
    for (const [name, data] of [["beach.jpg", exif], ["notes.pdf", pdf], ["plan.docx", docx]] as const) {
      const done = await upload(ada, name, data);
      expect(done.status).toBe(200);
      ids[name] = done.json.file.id;
    }
    const ask = async (c: Client) => {
      const r = await c.req("POST", "/api/ai/details", { ids: Object.values(ids) });
      return { status: r.status, text: (r.json.files ?? []).map((f: any) => f.text).join("\n---\n") as string };
    };
    let got = await ask(ada);
    expect(got.status).toBe(200);
    expect(got.text).toContain("Camera: TestCam");
    expect(got.text).toContain("Picture size: 64 × 48 pixels");
    expect(got.text).toContain("not shared with the assistant");
    expect(got.text).not.toContain("51.5");
    expect(got.text).toContain("Title: Lemon (cake) notes");
    expect(got.text).toContain("Author: Ada");
    expect(got.text).toContain("Pages: 3");
    expect(got.text).toContain("Created in the file: 2024-01-31 09:30 (+01:00)");
    expect(got.text).toContain("Title: Quarterly & plan");
    expect(got.text).toContain("Author: Grace");

    expect((await ada.req("PUT", "/api/settings/ai/mode", { photoLocation: true })).json.photoLocation).toBe(true);
    got = await ask(ada);
    expect(got.text).toContain("Location: 51.50000, -0.12500");
    await ada.req("PUT", "/api/settings/ai/mode", { photoLocation: false });

    expect((await bob.req("POST", "/api/ai/details", { ids: [ids["notes.pdf"]] })).status).toBeGreaterThanOrEqual(403);
  });

  it("adds to the end of a file, keeps what was there, and can take the addition back", async () => {
    const block = (text: string) => {
      const d = new Y.Doc();
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText(text)]);
      d.getXmlFragment(DOC_FRAGMENT).insert(0, [p]);
      return Buffer.from(Y.encodeStateAsUpdate(d)).toString("base64");
    };
    const stateOf = async (fileId: string) => {
      const saved = await ada.req("GET", `/api/files/${fileId}/state`);
      const back = new Y.Doc();
      Y.applyUpdate(back, new Uint8Array(saved.res.rawPayload));
      return back;
    };

    const doc = (await ada.req("POST", "/api/files", { name: "Recipes", kind: "doc", state: block("Pancakes") })).json.file;
    const added = await ada.req("POST", `/api/files/${doc.id}/append`, { state: block("Lemon cake") });
    expect(added.status).toBe(200);
    const text = (await stateOf(doc.id)).getXmlFragment(DOC_FRAGMENT).toString();
    expect(text.indexOf("Pancakes")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Lemon cake")).toBeGreaterThan(text.indexOf("Pancakes"));
    expect((await ada.req("POST", `/api/files/${doc.id}/versions/${added.json.versionId}/restore`)).status).toBe(200);
    expect((await stateOf(doc.id)).getXmlFragment(DOC_FRAGMENT).toString()).not.toContain("Lemon cake");

    const sheet = (await ada.req("POST", "/api/files", { name: "Shopping", kind: "sheet" })).json.file;
    await ada.req("POST", `/api/files/${sheet.id}/append`, { rows: [["Item", "Qty"], ["Flour", "2"]] });
    await ada.req("POST", `/api/files/${sheet.id}/append`, { rows: [["Eggs", "6"]] });
    const cells = (await stateOf(sheet.id)).getMap<{ v?: string }>(SHEETS_CELLS);
    expect([0, 1, 2].map((r) => cells.get(cellKey("s1", r, 0))?.v)).toEqual(["Item", "Flour", "Eggs"]);
    expect((await ada.req("POST", `/api/files/${sheet.id}/append`, { rows: [["x"]], sheet: "Nope" })).status).toBe(400);

    const deck = (await ada.req("POST", "/api/files", { name: "Talk", kind: "slides" })).json.file;
    expect((await ada.req("POST", `/api/files/${deck.id}/append`, { slide: { title: "Lemon cake", body: "Zest two lemons" } })).status).toBe(200);
    const slides = (await stateOf(deck.id)).getArray<Y.Map<unknown>>(SLIDES_LIST);
    expect(slides.length).toBe(2);
    expect(JSON.stringify(slides.get(1).toJSON())).toContain("Zest two lemons");

    // The wrong kind of addition, a folder, and someone who may only look are all refused.
    expect((await ada.req("POST", `/api/files/${doc.id}/append`, { rows: [["x"]] })).status).toBe(400);
    const folder = (await ada.req("POST", "/api/files", { name: "Box", kind: "folder" })).json.file;
    expect((await ada.req("POST", `/api/files/${folder.id}/append`, { rows: [["x"]] })).status).toBe(400);
    const link = (await ada.req("POST", `/api/files/${doc.id}/links`, { role: "viewer" })).json.link;
    const guest = new Client();
    expect((await guest.req("POST", `/api/links/${link.token}/access`)).status).toBe(200);
    expect([401, 403]).toContain((await guest.req("POST", `/api/files/${doc.id}/append`, { state: block("Hacked") })).status);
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

  it("keeps what a task changed, hands out its undo once, and clears finished tasks", async () => {
    const holder = "tab-cccccccc";
    const made = (await bob.req("POST", "/api/files", { name: "Notes from the assistant", kind: "doc" })).json.file;
    const ask = async (request: string) => (await bob.req("POST", "/api/ai/jobs", { module: "drive", fileId: null, title: "My Search", request, holder })).json.id as string;
    const find = async (id: string) => (await bob.req("GET", "/api/ai/jobs")).json.jobs.find((j: { id: string }) => j.id === id);
    const task = await ask("Write notes");
    const file = { id: made.id, kind: "doc", name: made.name };
    const steps = [{ op: "trash", id: made.id }];
    // Only steps that take something back are kept, and only for the person's own task.
    expect((await bob.req("PUT", `/api/ai/jobs/${task}/outcome`, { did: ["x"], file, steps: [{ op: "mkdir", id: "a", name: "b", parent: null }] })).status).toBe(400);
    expect((await ada.req("PUT", `/api/ai/jobs/${task}/outcome`, { did: ["x"], file, steps })).status).toBe(404);
    expect((await bob.req("PUT", `/api/ai/jobs/${task}/outcome`, { did: ["Create document \"Notes\""], file, steps })).status).toBe(200);
    await bob.req("PATCH", `/api/ai/jobs/${task}`, { holder, status: "done" });
    const row = await find(task);
    expect(row).toMatchObject({ status: "done", seen: false, outcome: { did: ["Create document \"Notes\""], count: 1, file, undo: "ready" } });
    expect(row.outcome.steps).toBeUndefined();

    expect((await ada.req("GET", `/api/ai/jobs/${task}/undo`)).status).toBe(404);
    expect((await bob.req("GET", `/api/ai/jobs/${task}/undo`)).json.steps).toEqual(steps);
    await bob.req("POST", `/api/ai/jobs/${task}/undone`);
    expect((await bob.req("GET", `/api/ai/jobs/${task}/undo`)).status).toBe(409);
    expect((await find(task)).outcome.undo).toBe("done");

    await ada.req("POST", "/api/ai/jobs/seen", { ids: [task] });
    expect((await find(task)).seen).toBe(false);
    await bob.req("POST", "/api/ai/jobs/seen", { ids: [task] });
    expect((await find(task)).seen).toBe(true);

    // Clearing leaves what is still going, and somebody else's tasks, alone; a slip can be taken back.
    const going = await ask("Still at it");
    expect((await ada.req("POST", "/api/ai/jobs/clear", { ids: [task] })).json.cleared).toBe(0);
    expect((await bob.req("POST", "/api/ai/jobs/clear", { ids: [task, going] })).json.cleared).toBe(1);
    expect(await find(task)).toBeUndefined();
    expect(await find(going)).toBeTruthy();
    await bob.req("POST", "/api/ai/jobs/clear", { ids: [task], back: true });
    expect((await find(task)).outcome.undo).toBe("done");

    // The record outlasts a day; a week is the end of it, and a cleared task goes after an hour.
    await db.query("update ai_jobs set updated_at = now() - interval '3 days' where id = $1", [task]);
    expect(await find(task)).toBeTruthy();
    await db.query("update ai_jobs set updated_at = now() - interval '8 days' where id = $1", [task]);
    expect(await find(task)).toBeUndefined();
    expect((await bob.req("DELETE", `/api/ai/jobs/${going}?holder=${holder}`)).status).toBe(200);
  });

  it("runs background tasks: admission, reports, stop, answers, take over and limits", async () => {
    const deck = (await bob.req("POST", "/api/files", { name: "Q3 deck", kind: "slides" })).json.file;
    const tab = "tab-aaaaaaaa";
    const other = "tab-bbbbbbbb";
    // Pool limits are the admin's; nobody else may change them, and a bucket cannot be bigger than the pool.
    expect((await bob.req("PUT", "/api/settings/ai/jobs", { pool: 50_000, bucket: 20_000 })).status).toBe(403);
    expect((await ada.req("PUT", "/api/settings/ai/jobs", { pool: 10_000, bucket: 20_000 })).status).toBe(400);
    expect((await ada.req("PUT", "/api/settings/ai/jobs", { pool: 50_000, bucket: 20_000 })).status).toBe(200);
    expect((await ada.req("GET", "/api/settings/ai/jobs")).json).toMatchObject({ pool: 50_000, bucket: 20_000 });

    // Someone else's file cannot carry a task.
    expect((await ada.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "x", request: "y", holder: tab })).status).toBe(404);

    const first = await bob.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "Q3 deck", request: "Make slides from the report\nmore", reserve: 15_000, holder: tab });
    expect(first.json.admitted).toBe(true);
    // A second task would overflow the bucket, so it waits; the list says so and shows the bucket.
    const second = await bob.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "Q3 deck", request: "Another", reserve: 15_000, holder: tab });
    expect(second.json.admitted).toBe(false);
    let list = (await bob.req("GET", "/api/ai/jobs")).json;
    expect(list.pool).toBeUndefined();
    expect(list.bucket).toMatchObject({ used: 15_000, limit: 20_000, running: 1, queued: 1 });
    expect(list.jobs.find((j: { id: string }) => j.id === first.json.id)).toMatchObject({ status: "running", request: "Make slides from the report", title: "Q3 deck" });
    expect((await ada.req("GET", "/api/ai/jobs")).json.pool).toMatchObject({ limit: 50_000, running: 1, queued: 1 });

    // Progress and the saved state come from the tab that holds the task, and from no other.
    expect((await bob.req("PATCH", `/api/ai/jobs/${first.json.id}`, { holder: other, live: { phase: "Thinking" } })).json).toEqual({ lost: true });
    expect((await bob.req("PATCH", `/api/ai/jobs/${first.json.id}`, { holder: tab, live: { phase: "Thinking", rate: 42, thought: "Reading slide 2" }, context: 18_000, state: { v: 1 } })).json).toEqual({});
    // A tab cannot make itself running past admission.
    expect((await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab, status: "running" })).status).toBe(400);

    // Stop from another device: the holding tab hears it at its next report.
    await bob.req("POST", `/api/ai/jobs/${first.json.id}/stop`);
    expect((await bob.req("PATCH", `/api/ai/jobs/${first.json.id}`, { holder: tab })).json.stop).toBe(true);
    expect((await bob.req("PATCH", `/api/ai/jobs/${first.json.id}`, { holder: tab, status: "stopped" })).json).toEqual({});
    // Room freed: the waiting task starts on its next ask.
    expect((await bob.req("POST", `/api/ai/jobs/${second.json.id}/admit`, { holder: tab })).json.admitted).toBe(true);

    // A question, answered on another device, is handed to the tab once.
    await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab, status: "asking", live: { question: { text: "Which theme?", options: ["Dark", "Light"] } } });
    expect((await bob.req("POST", `/api/ai/jobs/${first.json.id}/answer`, { text: "Dark" })).status).toBe(409);
    expect((await bob.req("POST", `/api/ai/jobs/${second.json.id}/answer`, { text: "Dark" })).status).toBe(200);
    expect((await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab })).json.answer).toBe("Dark");
    expect((await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab })).json.answer).toBeUndefined();
    // The answer continues the same task.
    const cont = await bob.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "Q3 deck", request: "Dark", holder: tab, continue: second.json.id });
    expect(cont.json).toEqual({ id: second.json.id, admitted: true });

    // Another device takes it over: it gets the saved state, and the first tab is told it lost the task.
    await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab, state: { v: 1, said: "half way" } });
    const claimed = await bob.req("POST", `/api/ai/jobs/${second.json.id}/claim`, { holder: other });
    expect(claimed.json.state).toEqual({ v: 1, said: "half way" });
    expect(claimed.json.job).toMatchObject({ status: "stopped", resumable: true, holder: other });
    expect((await bob.req("PATCH", `/api/ai/jobs/${second.json.id}`, { holder: tab })).json).toEqual({ lost: true });
    expect((await ada.req("POST", `/api/ai/jobs/${second.json.id}/claim`, { holder: tab })).status).toBe(404);

    // Finished tasks can be dismissed; one still running elsewhere cannot.
    const third = await bob.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "Q3 deck", request: "Third", holder: tab });
    expect((await bob.req("DELETE", `/api/ai/jobs/${third.json.id}`)).status).toBe(409);
    expect((await bob.req("DELETE", `/api/ai/jobs/${third.json.id}?holder=${other}`)).status).toBe(409);
    // The tab holding a task may drop it, even when its last report did not get through.
    const fourth = await bob.req("POST", "/api/ai/jobs", { module: "slides", fileId: deck.id, title: "Q3 deck", request: "Fourth", holder: tab });
    expect((await bob.req("DELETE", `/api/ai/jobs/${fourth.json.id}?holder=${tab}`)).status).toBe(200);
    expect((await bob.req("DELETE", `/api/ai/jobs/${first.json.id}`)).status).toBe(200);
    list = (await bob.req("GET", "/api/ai/jobs")).json;
    expect(list.jobs.map((j: { id: string }) => j.id)).not.toContain(first.json.id);
    await bob.req("POST", `/api/ai/jobs/${third.json.id}/stop`);
    await bob.req("PATCH", `/api/ai/jobs/${third.json.id}`, { holder: tab, status: "stopped" });
    expect((await ada.req("PUT", "/api/settings/ai/jobs", { pool: null, bucket: null })).status).toBe(200);
  });

  // One pass through what a release must not break: accounts, each kind of file, sharing, comments, trash, export.
  it("smoke: a workspace from sign-up switch to shared files", async () => {
    // The admin can open sign-up, and close it again.
    expect((await bob.req("PUT", "/api/settings/signup", { open: true })).status).toBe(403);
    expect((await ada.req("PUT", "/api/settings/signup", { open: true })).json.open).toBe(true);
    expect((await new Client().req("GET", "/api/auth/status")).json).toMatchObject({ signupOpen: true, firstUser: false });
    const cara = await Client.register("Cara");
    expect(cara.user.isAdmin).toBe(false);
    expect((await ada.req("PUT", "/api/settings/signup", { open: false })).json.open).toBe(false);
    expect((await new Client().req("POST", "/api/auth/register", { name: "Dan", email: "dan@example.com", password: "correct horse" })).status).toBe(403);

    // Every kind of file can be made, opened for editing, renamed and listed.
    const made: Record<string, string> = {};
    for (const kind of ["doc", "sheet", "slides"] as const) {
      const file = (await cara.req("POST", "/api/files", { name: `Smoke ${kind}`, kind })).json.file;
      expect(file.kind).toBe(kind);
      made[kind] = file.id;
      const ticket = await cara.req("POST", `/api/files/${file.id}/ticket`);
      expect(ticket.status).toBe(200);
      const live = connect(file.id, ticket.json.ticket);
      await live.opened;
      live.ws.close();
      await live.closed;
    }
    expect((await cara.req("PATCH", `/api/files/${made.doc}`, { name: "Smoke renamed" })).status).toBe(200);
    const listed = (await cara.req("GET", "/api/files")).json.files.map((f: { name: string }) => f.name);
    expect(listed).toEqual(expect.arrayContaining(["Smoke renamed", "Smoke sheet", "Smoke slides"]));

    // Sharing: nobody else gets in until asked, and then only as far as granted.
    expect((await bob.req("GET", `/api/files/${made.doc}`)).status).toBe(404);
    expect((await cara.req("PUT", `/api/files/${made.doc}/permissions`, { email: "bob@example.com", role: "commenter", notify: false })).status).toBe(200);
    expect((await bob.req("GET", `/api/files/${made.doc}`)).json.file.role).toBe("commenter");
    const comment = await bob.req("POST", `/api/files/${made.doc}/comments`, { body: "Looks good" });
    expect(comment.status).toBe(200);
    expect(JSON.stringify((await cara.req("GET", `/api/files/${made.doc}/comments`)).json)).toContain("Looks good");
    // A collaborator sees who else is on the file, but not their email addresses or the share links.
    const sharing = (await bob.req("GET", `/api/files/${made.doc}/sharing`)).json;
    expect(JSON.stringify(sharing)).not.toContain("cara@example.com");

    // Trash hides the file from everyone but its owner, and restoring brings it back.
    expect((await cara.req("PATCH", `/api/files/${made.doc}`, { trashed: true })).status).toBe(200);
    expect((await bob.req("GET", `/api/files/${made.doc}`)).status).toBe(404);
    expect((await cara.req("PATCH", `/api/files/${made.doc}`, { trashed: false })).status).toBe(200);
    expect((await bob.req("GET", `/api/files/${made.doc}`)).status).toBe(200);

    // An upload with a made-up type never opens as a page of this site.
    const done = await upload(cara, "note.txt", Buffer.from("<script>1</script>"));
    expect(done.status).toBe(200);
    const shown = await cara.req("GET", `/api/files/${done.json.file.id}/download?inline=1`);
    expect(String(shown.res.headers["content-type"])).toMatch(/^text\/plain/);
    expect(String(shown.res.headers["content-security-policy"])).toContain("sandbox");

    // A deactivated account is signed out at once.
    expect((await ada.req("PATCH", `/api/users/${cara.user.id}`, { disabled: true })).status).toBe(200);
    expect((await cara.req("GET", "/api/auth/me")).status).toBe(401);
  });
});
