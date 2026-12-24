import "./own-data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import * as Y from "yjs";
import { SLIDES_LIST, changeBlock, changeWords, changesBetween, fileShape, type ChangeBatch, type SlideElement } from "@gleamsuite/core";

const { buildApp } = await import("../src/app");
const { editDocument } = await import("../src/rooms");
const { sweepChanges } = await import("../src/changes");
const data = await import("../src/db");

let app: FastifyInstance;
class Person {
  cookies: Record<string, string> = {};
  id = "";
  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await app.inject({
      method: method as "GET",
      url: `/api${url}`,
      headers: { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      payload: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.cookies) this.cookies[c.name] = c.value;
    let json: any = null;
    try {
      json = res.json();
    } catch {}
    return { status: res.statusCode, json };
  }
}
const ann = new Person();
const bob = new Person();

beforeAll(async () => {
  app = await buildApp();
  await app.ready();
  await ann.req("POST", "/auth/register", { email: "ann@example.com", name: "Ann", password: "correct horse" });
  await ann.req("POST", "/users", { email: "bob@example.com", name: "Bob", password: "correct horse" });
  await bob.req("POST", "/auth/login", { email: "bob@example.com", password: "correct horse" });
  for (const who of [ann, bob]) who.id = (await who.req("GET", "/auth/me")).json.user.id;
});
afterAll(async () => {
  await app.close();
  await data.db.close();
});

const make = async (who: Person, name: string, kind = "slides", parentId: string | null = null) => (await who.req("POST", "/files", { name, kind, parentId })).json.file.id as string;
/** The file as a browser has it. */
async function shapeOf(fileId: string) {
  const { currentState } = await import("../src/rooms");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array((await currentState(fileId))!));
  return fileShape("slides", doc)!;
}
const retitle = (fileId: string, who: Person, text: string) =>
  editDocument(fileId, who.id, () => "Before", (doc) => {
    const els = doc.getArray<Y.Map<unknown>>(SLIDES_LIST).get(0).get("elements") as Y.Map<SlideElement>;
    const el = [...els.values()].find((e) => e.role === "title")!;
    els.set(el.id, { ...el, text });
  });
/** One look, as the editor takes it before a request. */
async function look(who: Person, fileId: string) {
  const { json } = await who.req("GET", `/files/${fileId}/changes`);
  const shape = await shapeOf(fileId);
  const found = json.base ? changesBetween(json.base.shape, shape) : { items: [], more: 0 };
  return who.req("POST", `/files/${fileId}/changes`, { seen: json.base?.at ?? null, shape, ...(found.items.length ? { batch: { by: "hand", ...found } } : {}) });
}
const log = async (who: Person, fileId: string) => (await who.req("GET", `/files/${fileId}/changes`)).json as { batches: ChangeBatch[]; base: { at: string } | null; since: string | null };

describe("the change log of a file", () => {
  it("finds what was changed by hand between two looks, and by whom", async () => {
    const id = await make(ann, "Plan");
    await ann.req("PUT", `/files/${id}/permissions`, { email: "bob@example.com", role: "editor" });
    expect((await look(ann, id)).json).toMatchObject({ batch: null });
    await retitle(id, ann, "Q4 plan");
    expect((await look(ann, id)).json.batch).toMatchObject({ by: "hand", items: [{ what: "title", from: "Presentation title", to: "Q4 plan" }] });
    await retitle(id, bob, "Bob's plan");
    expect((await look(ann, id)).json.batch).toMatchObject({ by: "others" });
    await retitle(id, bob, "Our plan");
    await retitle(id, ann, "Our plan, final");
    expect((await look(ann, id)).json.batch).toMatchObject({ by: "both", items: [{ from: "Bob's plan", to: "Our plan, final" }] });
    const mine = await log(ann, id);
    expect(mine.batches).toHaveLength(3);
    expect(mine.since).toBeTruthy();
    // Bob sees nothing of Ann's log.
    expect((await log(bob, id)).batches).toEqual([]);
  });

  it("asks for a new comparison when another window was quicker", async () => {
    const id = await make(ann, "Two windows");
    await look(ann, id);
    const seen = (await log(ann, id)).base!.at;
    const shape = await shapeOf(id);
    expect((await ann.req("POST", `/files/${id}/changes`, { seen, shape })).status).toBe(200);
    expect((await ann.req("POST", `/files/${id}/changes`, { seen, shape, batch: { by: "hand", items: [{ did: "added", what: "slide", at: {} }] } })).status).toBe(409);
    expect((await log(ann, id)).batches).toEqual([]);
  });

  it("is only for people who can open the file, and goes with it", async () => {
    const id = await make(ann, "Private");
    await look(ann, id);
    expect((await bob.req("GET", `/files/${id}/changes`)).status).toBe(404);
    expect((await bob.req("POST", `/files/${id}/changes`, { seen: null, shape: {} })).status).toBe(404);
    const folder = await make(ann, "A folder", "folder");
    expect((await ann.req("GET", `/files/${folder}/changes`)).status).toBe(400);
  });

  it("forgets what is older than a month", async () => {
    const id = await make(ann, "Old");
    await look(ann, id);
    await retitle(id, ann, "New title");
    await look(ann, id);
    await data.db.query("update change_log set at = now() - interval '31 days' where file_id = $1", [id]);
    expect((await log(ann, id)).batches).toEqual([]);
    await sweepChanges();
    expect(await data.db.query("select 1 from change_log where file_id = $1", [id])).toEqual([]);
  });
});

describe("the change log of Drive", () => {
  const drive = async (who: Person) => (await who.req("GET", "/drive/changes")).json.batches as ChangeBatch[];
  it("tells what was made, renamed, moved and deleted, and whether it still stands", async () => {
    const kitchen = await make(bob, "Kitchen", "folder");
    const quotes = await make(bob, "Quotes", "doc");
    await bob.req("PATCH", `/files/${quotes}`, { parentId: kitchen }, { "x-gs-by": "assistant" });
    await bob.req("PATCH", `/files/${quotes}`, { name: "Kitchen quotes" }, { "x-gs-by": "assistant" });
    await bob.req("PATCH", `/files/${quotes}`, { name: "Kitchen quotes" });
    const batches = await drive(bob);
    expect(batches.map((b) => b.by)).toEqual(["hand", "assistant"]);
    expect(batches.flatMap((b) => b.items).map(changeWords)).toEqual([
      "made the folder “Kitchen” in “My Drive”",
      "made the document “Quotes” in “My Drive”",
      "moved the document “Quotes” from “My Drive” to “Kitchen”",
      "renamed the document “Quotes” to “Kitchen quotes”",
    ]);
    // Moved back by hand: the log says so.
    await bob.req("PATCH", `/files/${quotes}`, { parentId: null });
    const text = changeBlock({ batches: await drive(bob), now: null, ask: "Where did I move the quotes?", here: {}, chars: 3000, of: "Drive" })!.text;
    expect(text).toContain("At “Quotes”:");
    expect(text).toContain("moved the document “Quotes” from “My Drive” to “Kitchen” (undone since");
    await bob.req("PATCH", `/files/${quotes}`, { trashed: true });
    await bob.req("DELETE", `/files/${quotes}`);
    const last = (await drive(bob)).at(-1)!.items.slice(-2).map(changeWords);
    expect(last).toEqual(["moved the document “Kitchen quotes” to the trash", "deleted the document “Kitchen quotes” for good"]);
    expect((await drive(ann)).flatMap((b) => b.items).some((c) => c.at.under?.includes("uotes"))).toBe(false);
  });
});
