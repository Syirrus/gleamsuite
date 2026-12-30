import "./own-data";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { strFromU8, unzipSync } from "fflate";
import type { WebResult } from "@gleamsuite/core";

/** The web as these tests know it: what a search finds, and what each page says. */
const web = vi.hoisted(() => ({ found: [] as { title: string; url: string; snippet: string; date?: string }[], pages: {} as Record<string, { whole: string; pdf?: Buffer }>, pictures: 0 }));
vi.mock("../src/websearch", async (real) => ({
  ...(await real<typeof import("../src/websearch")>()),
  webSearchSetting: async () => ({ url: "http://search.test", enabled: true }),
  webSearchOn: async () => true,
  searchWeb: async (): Promise<WebResult[]> => web.found.map((r) => ({ ...r })),
  signedMedia: (_url: string, s: string) => s === "signed-by-us",
}));
vi.mock("../src/webpage", async (real) => ({
  ...(await real<typeof import("../src/webpage")>()),
  openPage: async (url: string, cap: number) => {
    const page = web.pages[url];
    if (!page) throw new Error("it could not be reached");
    return { text: page.whole.slice(0, cap), whole: page.whole, ...(page.pdf ? { pdf: { body: page.pdf, pages: 3 } } : {}) };
  },
  fetchImage: async () => {
    web.pictures++;
    return { type: "image/png", body: Buffer.from("a picture") };
  },
}));

const { buildApp } = await import("../src/app");
// Both are set up when the server starts, so they are looked up when used.
const data = await import("../src/db");
const disk = await import("../src/storage");

let app: FastifyInstance;
class Person {
  cookies: Record<string, string> = {};
  async req(method: string, url: string, body?: unknown) {
    const res = await app.inject({
      method: method as "GET",
      url: `/api${url}`,
      headers: { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      payload: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.cookies) this.cookies[c.name] = c.value;
    let json: any = null;
    try {
      json = res.json();
    } catch {}
    return { status: res.statusCode, json, res };
  }
}
const ann = new Person();
const bob = new Person();

const answer = (said: string, more: object = {}) => ({ ask: "What are the risks?", said, proposed: [], outcome: "none", ...more });
const start = async (who: Person, ask: string) => (await who.req("POST", "/research", { ask })).json.id as string;
const open = async (who: Person, id: string) => (await who.req("GET", `/research/${id}`)).json;
/** A text file in someone's Drive; returns its id. */
const upload = async (who: Person, name: string, text: string): Promise<string> => {
  const init = (await who.req("POST", "/uploads", { name, size: Buffer.byteLength(text), mime: "text/plain", parentId: null })).json;
  const headers = { cookie: Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join("; "), "content-type": "application/octet-stream" };
  for (let i = 0; i < init.chunks; i++) await app.inject({ method: "PUT", url: `/api/uploads/${init.uploadId}/chunks/${i}`, headers, payload: Buffer.from(text).subarray(i * init.chunkSize, (i + 1) * init.chunkSize) });
  const { json } = await who.req("POST", `/uploads/${init.uploadId}/complete`);
  return json.id ?? json.file.id;
};
const used = async (who: Person) => (await who.req("GET", "/auth/me")).json.user.usedBytes as number;

beforeAll(async () => {
  app = await buildApp();
  expect((await ann.req("POST", "/auth/register", { name: "Ann", email: "ann@example.com", password: "correct horse" })).status).toBe(200);
  expect((await ann.req("POST", "/users", { name: "Bob", email: "bob@example.com", password: "correct horse" })).status).toBe(200);
  expect((await bob.req("POST", "/auth/login", { email: "bob@example.com", password: "correct horse" })).status).toBe(200);
  const whole = `Hematoma occurs in 3.6% of patients. ${"More about the study. ".repeat(400)}At the very end: numbness in 12%.`;
  web.found = [
    { title: "Risks of a facelift", url: "https://clinic.test/risks", snippet: "About risks", date: "2025-03-02" },
    { title: "The study.pdf", url: "https://journal.test/study.pdf", snippet: "A study" },
    { title: "Never opened", url: "https://other.test/", snippet: "Something else" },
  ];
  web.pages = { "https://clinic.test/risks": { whole }, "https://journal.test/study.pdf": { whole: "[page 1]\nBleeding was seen in 2 of 40.", pdf: Buffer.from("%PDF-1.7 the file itself") } };
});
afterAll(async () => {
  await app.close();
});

describe("research", () => {
  it("keeps what a search read, whole, though the model got a part", async () => {
    const id = await start(ann, "Please tell me about the risks of a facelift?");
    const found = await ann.req("POST", "/ai/search", { query: "facelift risks", pages: 2, chars: 500, research: id });
    expect(found.json.results[0].text).toHaveLength(500);
    expect(found.json.results[0].source).toBeTruthy();
    expect(found.json.results[2].source).toBeUndefined();
    const from = found.json.results.flatMap((r: WebResult) => r.source ?? []);
    expect((await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Bleeding, mostly.", { from }) })).json).toEqual({ n: 1 });
    const kept = await open(ann, id);
    expect(kept.info).toMatchObject({ title: "The risks of a facelift", questions: 1, sources: 2 });
    expect(kept.sources.map((s: any) => [s.kind, s.title, s.file, s.date])).toEqual([["page", "Risks of a facelift", false, "2025-03-02"], ["pdf", "The study.pdf", true, undefined]]);
    const texts = (await ann.req("GET", `/research/${id}/texts?ids=${from.join(",")}`)).json.texts;
    expect(texts.find((t: any) => t.id === from[0]).text).toContain("numbness in 12%");
    const file = await ann.req("GET", `/research/${id}/sources/${from[1]}/file`);
    expect(file.res.headers["content-type"]).toBe("application/pdf");
    expect(file.res.body).toContain("the file itself");
  });

  it("keeps the same page once, and both when it has changed", async () => {
    const id = await start(ann, "Same page twice");
    const read = async () => (await ann.req("POST", "/ai/search", { query: "facelift", pages: 1, research: id })).json.results[0].source as string;
    const first = await read();
    expect(await read()).toBe(first);
    const before = web.pages["https://clinic.test/risks"]!;
    web.pages["https://clinic.test/risks"] = { whole: `${before.whole} Corrected since.` };
    expect(await read()).not.toBe(first);
    web.pages["https://clinic.test/risks"] = before;
  });

  it("reads the next result when one does not open", async () => {
    const usual = web.found;
    web.found = [usual[2]!, usual[0]!, usual[1]!];
    const { results } = (await ann.req("POST", "/ai/search", { query: "facelift", pages: 1 })).json;
    web.found = usual;
    expect(results.map((r: WebResult) => [!!r.text, r.unread ?? null])).toEqual([[false, "it could not be reached"], [true, null], [false, null]]);
  });

  it("keeps the day of a search that a browser held from before, never one to come", async () => {
    const id = await start(ann, "An older search");
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Kept."), at: "2026-01-05T10:00:00.000Z" });
    expect((await open(ann, id)).info).toMatchObject({ createdAt: "2026-01-05T10:00:00.000Z", updatedAt: "2026-01-05T10:00:00.000Z" });
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("Now."), at: "2099-01-05T10:00:00.000Z" });
    expect(Date.parse((await open(ann, id)).turns[1].at)).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("never changes a question or answer once it is saved", async () => {
    const id = await start(ann, "Can this be changed");
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("The first answer.", { outcome: "pending" }) });
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Another story.", { outcome: "applied", offered: ["Make a report"] }) });
    const { turns } = await open(ann, id);
    expect(turns).toHaveLength(1);
    expect(turns[0].turn).toMatchObject({ said: "The first answer.", outcome: "applied", offered: ["Make a report"] });
    for (const [method, url] of [["PUT", `/research/${id}`], ["PATCH", `/research/${id}/turns/turn-one`], ["DELETE", `/research/${id}/turns/turn-one`], ["PUT", `/research/${id}/sources/x`]] as const) {
      expect((await ann.req(method, url, { said: "x" })).status).toBe(404);
    }
  });

  it("goes on from one question in a subject of its own, as a copy or for good", async () => {
    const id = await start(ann, "Facelift risks and more");
    const read = async (query: string, pages: number) => (await ann.req("POST", "/ai/search", { query, pages, research: id })).json.results.flatMap((r: WebResult) => r.source ?? []) as string[];
    const from = await read("facelift", 2);
    const thumb = "/api/ai/media?u=https%3A%2F%2Fimg.test%2Fa.png&s=signed-by-us";
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Bleeding, in **3.6%** of patients.", { from }) });
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("Two weeks.", { ask: "How long is recovery?", from: [from[0]!], media: [{ kind: "photo", title: "A", page: "https://a.test/", thumb }] }) });
    await ann.req("PUT", `/research/${id}/checks`, { text: "Bleeding, in 3.6% of patients.", verdict: "wrong" });
    await vi.waitFor(async () => expect((await open(ann, id)).turns[1].turn.media[0].thumb).toContain(`/research/${id}/sources/`));
    const before = await open(ann, id);

    // A copy with only what that answer read; the one it came from is as it was.
    const own = (await ann.req("POST", `/research/${id}/branch`, { key: "turn-two" })).json;
    const copy = await open(ann, own.id);
    expect(copy.info).toMatchObject({ questions: 1, sources: 1, title: "How long is recovery" });
    expect(copy.turns[0]).toMatchObject({ key: "turn-two", at: before.turns[1].at, turn: { said: "Two weeks." } });
    expect(copy.turns[0].turn.from).toEqual([copy.sources.find((s: any) => s.kind === "page").id]);
    expect(copy.turns[0].turn.media[0].thumb).toContain(`/research/${own.id}/sources/`);
    expect(copy.checks).toEqual([]);
    expect(await open(ann, id)).toEqual(before);
    // With every source, PDFs included, and what was marked in that answer.
    const all = await open(ann, (await ann.req("POST", `/research/${id}/branch`, { key: "turn-one", sources: "all" })).json.id);
    expect(all.info.sources).toBe(2);
    expect(all.checks).toHaveLength(1);
    const pdf = all.sources.find((s: any) => s.kind === "pdf");
    expect((await ann.req("GET", `/research/${all.info.id}/sources/${pdf.id}/file`)).res.body).toContain("the file itself");

    // Moved: it is gone here, with what only it had read. What another answer needs stays.
    const total = await used(ann);
    const moved = (await ann.req("POST", `/research/${id}/branch`, { key: "turn-one", move: true })).json;
    const left = await open(ann, id);
    expect(left.turns.map((t: any) => t.key)).toEqual(["turn-two"]);
    expect(left.sources.filter((s: any) => s.kind !== "picture").map((s: any) => s.id)).toEqual([from[0]]);
    const there = await open(ann, moved.id);
    expect(there.info).toMatchObject({ questions: 1, sources: 2 });
    expect((await ann.req("GET", `/research/${moved.id}/sources/${there.sources.find((s: any) => s.kind === "pdf").id}/file`)).res.body).toContain("the file itself");
    expect(await used(ann)).toBeGreaterThan(total);
    // Its last question cannot leave, and nobody else's can be taken.
    await ann.req("POST", `/research/${id}/branch`, { key: "turn-two", move: true });
    expect((await open(ann, id)).turns).toHaveLength(1);
    expect((await bob.req("POST", `/research/${id}/branch`, { key: "turn-two" })).status).toBe(404);
    expect((await ann.req("POST", `/research/${id}/branch`, { key: "nothing" })).status).toBe(404);
    // The people here have little storage, and the tests after this need some.
    for (const r of (await ann.req("GET", "/research")).json.research) if ([id, all.info.id, moved.id].includes(r.id) || r.title === copy.info.title) await ann.req("PATCH", `/research/${r.id}`, { trashed: true });
    await ann.req("DELETE", "/trash");
  });

  it("keeps two subjects apart, and both questions asked at the same moment", async () => {
    const [one, two] = [await start(ann, "Heat pumps"), await start(ann, "Bread baking")];
    await ann.req("POST", "/ai/search", { query: "heat pumps", pages: 1, research: one });
    await Promise.all(["phone-key", "laptop-key"].map((key) => ann.req("PUT", `/research/${one}/turns/${key}`, { turn: answer(key) })));
    await ann.req("PUT", `/research/${two}/turns/turn-one`, { turn: answer("Flour.") });
    expect((await open(ann, one)).turns.map((t: any) => t.turn.said).sort()).toEqual(["laptop-key", "phone-key"]);
    expect((await open(ann, two)).sources).toEqual([]);
  });

  it("belongs to one person", async () => {
    const id = await start(ann, "Something private");
    const { results } = (await ann.req("POST", "/ai/search", { query: "private", pages: 2, research: id })).json;
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Private.") });
    const source = results[1].source;
    for (const [method, url, body] of [
      ["GET", `/research/${id}`], ["PATCH", `/research/${id}`, { trashed: true }], ["DELETE", `/research/${id}`], ["GET", `/research/${id}/zip`], ["GET", `/research/${id}/texts?ids=${source}`],
      ["GET", `/research/${id}/sources/${source}/file`], ["DELETE", `/research/${id}/sources/${source}`], ["PUT", `/research/${id}/turns/turn-two`, { turn: answer("Mine now.") }], ["PUT", `/research/${id}/checks`, { text: "x", verdict: "wrong" }],
    ] as const) {
      expect((await bob.req(method, url, body)).status, `${method} ${url}`).toBe(404);
    }
    expect((await bob.req("GET", "/research")).json.research).toEqual([]);
    // Someone else's subject named in a search keeps nothing, and the search itself still works.
    const before = (await open(ann, id)).sources.length;
    web.found.push({ title: "New page", url: "https://new.test/", snippet: "New" });
    const theirs = await bob.req("POST", "/ai/search", { query: "anything", pages: 2, research: id });
    expect(theirs.json.results[0].text).toBeTruthy();
    expect(theirs.json.results[0].source).toBeUndefined();
    web.found.pop();
    expect((await open(ann, id)).sources).toHaveLength(before);
    expect((await new Person().req("GET", "/research")).status).toBe(401);
  });

  it("counts towards storage, and gives it back when deleted for good", async () => {
    const before = await used(ann);
    const id = await start(ann, "What it weighs");
    const { results } = (await ann.req("POST", "/ai/search", { query: "weight", pages: 2, research: id })).json;
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Heavy.") });
    const info = (await open(ann, id)).info;
    expect((await used(ann)) - before).toBe(info.bytes);
    expect(info.bytes).toBeGreaterThan(9_000);
    expect((await ann.req("DELETE", `/research/${id}`)).status).toBe(400);
    await ann.req("PATCH", `/research/${id}`, { trashed: true });
    expect((await ann.req("GET", "/research")).json.research.some((r: any) => r.id === id)).toBe(false);
    expect((await ann.req("GET", "/research?trash=1")).json.research.map((r: any) => r.id)).toEqual([id]);
    expect((await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("More.") })).status).toBe(409);
    const key = `research/${id}/${results[1].source}`;
    (await disk.storage.get(key)).destroy();
    expect((await ann.req("DELETE", "/trash")).json.deleted).toBe(1);
    expect((await ann.req("GET", `/research/${id}`)).status).toBe(404);
    await expect(disk.storage.get(key)).rejects.toThrow();
    expect(await data.db.query("select 1 from research_sources where research_id = $1", [id])).toEqual([]);
    expect(await used(ann)).toBe(before);
  });

  it("keeps the address when there is no room for the page, and says so", async () => {
    const [bobRow] = await data.db.query<{ id: string; quota_bytes: number }>("select id, quota_bytes from users where email = 'bob@example.com'");
    await data.db.query("update users set quota_bytes = 9500 where id = $1", [bobRow!.id]);
    const id = await start(bob, "No room");
    const found = await bob.req("POST", "/ai/search", { query: "room", pages: 2, research: id });
    expect(found.json.short).toBeUndefined();
    const again = await start(bob, "Still no room");
    expect((await bob.req("POST", "/ai/search", { query: "room", pages: 2, research: again })).json.short).toBe(true);
    // The answer itself is still kept: losing that would be worse.
    expect((await bob.req("PUT", `/research/${again}/turns/turn-one`, { turn: answer("Kept.") })).status).toBe(200);
    expect((await open(bob, again)).sources[0]).toMatchObject({ url: "https://clinic.test/risks", chars: 0, note: "storage" });
    await data.db.query("update users set quota_bytes = $2 where id = $1", [bobRow!.id, bobRow!.quota_bytes]);
  });

  it("deletes one source and leaves the answer saying what is gone", async () => {
    const id = await start(ann, "One source less");
    const { results } = (await ann.req("POST", "/ai/search", { query: "less", pages: 2, research: id })).json;
    const from = [results[0].source, results[1].source];
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("From two.", { from }) });
    expect((await ann.req("DELETE", `/research/${id}/sources/${from[1]}`)).status).toBe(200);
    const kept = await open(ann, id);
    expect(kept.turns[0].turn.from).toEqual(from);
    expect(kept.sources.find((s: any) => s.id === from[1])).toMatchObject({ title: "The study.pdf", deleted: true, bytes: 0, file: false });
    expect(kept.info.sources).toBe(1);
    expect((await ann.req("GET", `/research/${id}/sources/${from[1]}/file`)).status).toBe(404);
    expect((await ann.req("GET", `/research/${id}/texts?ids=${from[1]}`)).json.texts).toEqual([]);
  });

  it("keeps the pictures shown, and never where the person was", async () => {
    const id = await start(ann, "Pictures and places");
    const fetched = web.pictures;
    const photo = (s: string) => ({ kind: "photo", title: "A clinic", page: "https://clinic.test/", thumb: `/api/ai/media?u=${encodeURIComponent("https://clinic.test/a.png")}&s=${s}` });
    const map = { title: "Clinics", places: [{ name: "Clinic", lat: 48.2, lon: 16.3 }], from: { lat: 48.123456, lon: 16.654321, label: "You", me: true }, route: { line: [[48.123456, 16.654321]] } };
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Here.", { media: [photo("signed-by-us"), photo("forged")], map }) });
    await vi.waitFor(async () => expect((await open(ann, id)).turns[0].turn.media[0].thumb).toMatch(/^\/api\/research\/.+\/file$/));
    const [saved] = (await open(ann, id)).turns;
    expect(web.pictures - fetched).toBe(1);
    expect(saved.turn.media[1].thumb).toContain("forged");
    expect(JSON.stringify(saved)).not.toContain("48.123456");
    expect(saved.turn.map.places[0].name).toBe("Clinic");
    expect((await ann.req("GET", saved.turn.media[0].thumb.replace("/api", ""))).res.body).toBe("a picture");
  });

  it("keeps a file of their own as it was for the answer", async () => {
    const file = (await ann.req("POST", "/files", { name: "Notes", kind: "doc" })).json;
    const id = await start(ann, "From my own notes");
    const done = await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("From your notes."), files: [file.id ?? file.file.id, "not-a-file"] });
    expect(done.status).toBe(200);
    // A deck or note with nothing in it adds no source, and a file that is gone does not stop the saving.
    expect((await open(ann, id)).sources).toEqual([]);
    const uploaded = await upload(ann, "Costs.txt", "A facelift costs 9000");
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("9000."), files: [uploaded] });
    const kept = await open(ann, id);
    expect(kept.sources).toMatchObject([{ kind: "file", title: "Costs.txt", chars: 21 }]);
    expect(kept.turns[1].turn.from).toEqual([kept.sources[0].id]);
  });

  it("remembers what was marked right or wrong, and lets it be taken back", async () => {
    const id = await start(ann, "Marks");
    await ann.req("PUT", `/research/${id}/checks`, { text: "It is 5%.", verdict: "wrong" });
    await ann.req("PUT", `/research/${id}/checks`, { text: "It is 5%.", verdict: "checked" });
    expect((await open(ann, id)).checks).toMatchObject([{ text: "It is 5%.", verdict: "checked" }]);
    await Promise.all([1, 2, 3, 4].map((n) => ann.req("PUT", `/research/${id}/checks`, { text: `Point ${n}.`, verdict: "corrected", note: `It is ${n}.`, sent: true })));
    expect((await open(ann, id)).checks.map((c: any) => c.text).sort()).toEqual(["It is 5%.", "Point 1.", "Point 2.", "Point 3.", "Point 4."]);
    for (const n of [1, 2, 3, 4]) await ann.req("PUT", `/research/${id}/checks`, { text: `Point ${n}.`, verdict: null });
    expect((await ann.req("PUT", `/research/${id}/checks`, { text: "It is 5%.", verdict: "corrected" })).status).toBe(400);
    expect((await ann.req("PUT", `/research/${id}/checks`, { text: "It is 5%.", verdict: "corrected", note: "It is 4%." })).json.checks).toMatchObject([{ text: "It is 5%.", verdict: "corrected", note: "It is 4%." }]);
    expect((await ann.req("PUT", `/research/${id}/checks`, { text: "It is 5%.", verdict: null })).json.checks).toEqual([]);
  });

  it("downloads as a zip that opens without GleamSuite", async () => {
    const id = await start(ann, "To take away: <b>risks</b>/costs");
    const { results } = (await ann.req("POST", "/ai/search", { query: "away", pages: 2, research: id })).json;
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("**Bleeding** is [rare](https://clinic.test/risks). <script>alert(1)</script>", { from: [results[0].source, results[1].source] }) });
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("As said, it is rare.", { back: ["turn-one", "a-turn-in-another-tab"] }) });
    expect((await open(ann, id)).turns[1].turn.back).toEqual(["turn-one", "a-turn-in-another-tab"]);
    const zip = await ann.req("GET", `/research/${id}/zip`);
    const files = unzipSync(new Uint8Array(zip.res.rawPayload));
    expect(Object.keys(files).sort()).toEqual(["Conversation.html", "Links.txt", "Sources/01 Risks of a facelift.txt", "Sources/02 The study.pdf"]);
    const page = strFromU8(files["Conversation.html"]!);
    expect(page).toContain("<strong>Bleeding</strong>");
    expect(page).toContain('href="Sources/02%20The%20study.pdf"');
    expect(page).not.toContain("<script>");
    expect(page).not.toContain("<b>risks</b>");
    expect(page).toContain('It went back to: <a href="#question-1">answer 1</a></p>');
    expect(strFromU8(files["Sources/01 Risks of a facelift.txt"]!)).toContain("numbness in 12%");
    expect(strFromU8(files["Sources/02 The study.pdf"]!)).toContain("the file itself");
    const all = unzipSync(new Uint8Array((await ann.req("GET", "/research/zip")).res.rawPayload));
    expect(Object.keys(all).filter((k) => k.endsWith("Conversation.html")).length).toBeGreaterThan(5);
  });

  it("finds the passages for a follow-up, and says when there are none", async () => {
    const id = await start(ann, "Follow-ups");
    const read = (await ann.req("POST", "/ai/search", { query: "facelift risks", pages: 2, chars: 500, research: id })).json.results as WebResult[];
    const ask = (body: object, who = ann) => who.req("POST", "/research/passages", { own: id, whole: true, chars: 2_000, ...body });
    // The model got the first 500 characters of the page; this stands at its very end.
    const numb = (await ask({ ask: "How many patients have numbness?" })).json;
    expect(numb.found[0]).toMatchObject({ id: read[0]!.source, url: "https://clinic.test/risks", date: "2025-03-02", whole: false });
    expect(numb.found[0].text).toContain("numbness in 12%");
    expect(numb.fits).toBe(true);
    expect((await ask({ ask: "And bleeding?", before: ["What are the risks?"], source: "journal.test" })).json.found.map((f: any) => [f.id, f.text])).toEqual([[read[1]!.source, "[page 1]\nBleeding was seen in 2 of 40."]]);
    const none = (await ask({ ask: "How tall is the Eiffel Tower?" })).json;
    expect(none).toMatchObject({ found: [], fits: false });
    expect(none.others.map((s: any) => s.title).sort()).toEqual(["Risks of a facelift", "The study.pdf"]);
    expect((await ask({ ask: "numbness" }, bob)).status).toBe(404);
    // A page that changed since is read as it was last; a deleted one is not read at all.
    const before = web.pages["https://clinic.test/risks"]!;
    web.pages["https://clinic.test/risks"] = { whole: "Numbness was seen in 7% of patients, the newest count says." };
    const again = (await ann.req("POST", "/ai/search", { query: "facelift", pages: 1, research: id })).json.results[0].source;
    web.pages["https://clinic.test/risks"] = before;
    const now = (await ask({ ask: "How many patients have numbness?" })).json;
    expect(now.found.map((f: any) => f.id)).toContain(again);
    expect(JSON.stringify(now)).not.toContain("12%");
    for (const s of (await open(ann, id)).sources) await ann.req("DELETE", `/research/${id}/sources/${s.id}`);
    expect((await ask({ ask: "How many patients have numbness?" })).json).toEqual({ found: [], others: [], fits: false });
  });

  it("keeps the text of a person's own files on this network when an admin wants that", async () => {
    const id = await start(ann, "My own notes");
    const file = await upload(ann, "Quotes.txt", "The kitchen quote from Jansen is 8450 euros.");
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("From your notes."), files: [file] });
    const found = async (more: object = {}) => (await ann.req("POST", "/research/passages", { own: id, ask: "What does the kitchen quote say?", chars: 2_000, ...more })).json.found.length;
    expect(await found()).toBe(1);
    // One that goes along in full, because it is attached, is not sent twice.
    expect(await found({ skip: [file] })).toBe(0);
    // What it says does not get into a search, unless the person wrote it or allows it.
    const search = async (more: object, who = ann) => (await who.req("POST", "/ai/search", { query: "is 8450 euros from Jansen a fair price", research: id, ...more })).json;
    expect(await search({})).toMatchObject({ results: [], held: { id: file, name: "Quotes.txt" } });
    expect((await search({ allowed: [file] })).held).toBeUndefined();
    expect((await search({ said: "Jansen asks 8450 euros, is that fair?" })).held).toBeUndefined();
    expect((await search({}, bob)).held).toBeUndefined();
    await data.setSetting("ai", { provider: "openai", model: "gpt", baseUrl: "https://api.example.com/v1" });
    // The anonymizer would hold back a file nobody looked through; see anonymizer.test.ts.
    await ann.req("PUT", "/anonymizer", { set: "off" });
    await data.setSetting("ai_refs_local", true);
    expect(await found()).toBe(0);
    // Nor does an answer that was made from it, when the research is brought in elsewhere.
    const brought = async () => (await ann.req("POST", "/research/passages", { with: [id], ask: "Write a report", whole: true, chars: 2_000 })).json;
    expect(await brought()).toEqual({ found: [], others: [], fits: false });
    await data.deleteSetting("ai_refs_local");
    // A model at home read it by itself, so outside it goes only once the person gave it.
    expect(await found()).toBe(0);
    expect(await found({ given: [file] })).toBe(1);
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: answer("From your notes."), files: [file], given: [file] });
    expect(await found()).toBe(1);
    expect((await brought()).answers).toHaveLength(2);
    // A search from where it was brought in is held just the same.
    expect((await ann.req("POST", "/ai/search", { query: "is 8450 euros from Jansen a fair price", with: [id] })).json).toMatchObject({ results: [], held: { id: file } });
    expect((await bob.req("POST", "/ai/search", { query: "is 8450 euros from Jansen a fair price", with: [id] })).json.held).toBeUndefined();
    await data.deleteSetting("ai");
  });

  it("brings research into another request: its answers, its passages, and what was marked wrong", async () => {
    const id = await start(ann, "Facelift risks");
    await ann.req("POST", "/ai/search", { query: "facelift risks", pages: 2, chars: 500, research: id });
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("A hematoma occurs in 3.6% of patients. It heals in a day.") });
    await ann.req("PUT", `/research/${id}/turns/turn-two`, { turn: { ...answer("Numbness in 12% of patients."), ask: "How many have numbness?" } });
    await ann.req("PUT", `/research/${id}/checks`, { text: "It heals in a day.", verdict: "wrong" });
    const ask = async (body: object, who = ann) => (await who.req("POST", "/research/passages", { with: [id], whole: true, chars: 6_000, ...body })).json;
    // About the whole of it: everything asked, and the passages behind it.
    const report = await ask({ ask: "Write a report from Facelift risks" });
    expect(report.answers.map((a: any) => [a.research, a.n, a.ask])).toEqual([["Facelift risks", 1, "What are the risks?"], ["Facelift risks", 2, "How many have numbness?"]]);
    expect(report.wrong).toEqual(["It heals in a day."]);
    expect(report.corrected).toBeUndefined();
    await ann.req("PUT", `/research/${id}/checks`, { text: "It heals in a day.", verdict: "corrected", note: "It heals in two weeks.", source: "https://clinic.example/healing" });
    const again = await ask({ ask: "Write a report from Facelift risks" });
    expect(again.wrong).toBeUndefined();
    expect(again.corrected).toEqual([{ text: "It heals in a day.", note: "It heals in two weeks.", source: "https://clinic.example/healing" }]);
    expect(JSON.stringify(report.found)).toContain("Hematoma occurs in 3.6%");
    expect(JSON.stringify(report.found)).toContain("numbness in 12%");
    // How something looks has nothing to do with the sources, whatever was asked before.
    expect((await ask({ whole: false, ask: "Make the title at the top bigger", before: ["Write about smokers"] })).found).toEqual([]);
    // How it should be written is not what it is about.
    expect((await ask({ ask: "Write something cheerful for my grandmother from Facelift risks" })).answers).toHaveLength(2);
    // About one thing in it.
    expect((await ask({ ask: "Write this slide about numbness from Facelift risks", chars: 1_000 })).found[0].text).toContain("numbness in 12%");
    // A change to the file that has nothing to do with it brings nothing along.
    expect(await ask({ ask: "Make the title bigger", whole: false })).toMatchObject({ found: [], fits: false, others: [{}, {}] });
    expect((await ask({ ask: "Make it shorter", before: ["Write about numbness"], whole: false })).found.length).toBeGreaterThan(0);
    // Looking again brings no answers a second time.
    expect((await ask({ ask: "numbness", looking: true })).answers).toBeUndefined();
    // Someone else's research is not there, and one that was deleted says so.
    expect(await ask({ ask: "Write a report" }, bob)).toEqual({ found: [], others: [], fits: false, gone: [id] });
    await ann.req("PATCH", `/research/${id}`, { trashed: true });
    expect((await ask({ ask: "Write a report" })).gone).toEqual([id]);
  });

  it("goes with the files made from it, and with their copies, for its owner only", async () => {
    const id = await start(ann, "Heat pumps");
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("They cost 28000 euros.") });
    const make = async (who: Person, name: string) => (await who.req("POST", "/files", { name, kind: "doc" })).json.file.id as string;
    const report = await make(ann, "Report");
    const of = async (file: string, who = ann) => (await who.req("GET", `/files/${file}/research`)).json.research?.map((r: any) => [r.title, r.own, r.written]);
    expect(await of(report)).toEqual([]);
    await ann.req("POST", `/research/${id}/made`, { fileId: report });
    expect(await of(report)).toEqual([["Heat pumps", false, false]]);
    // Listed once something of it is in the file.
    expect((await open(ann, id)).made).toEqual([]);
    await ann.req("POST", `/research/${id}/made`, { fileId: report, written: true });
    await ann.req("POST", `/research/${id}/made`, { fileId: report });
    expect((await open(ann, id)).made.map((m: any) => m.name)).toEqual(["Report"]);
    const copy = (await ann.req("POST", `/files/${report}/copy`)).json.file.id;
    expect(await of(copy)).toEqual([["Heat pumps", false, true]]);
    const deck = await make(ann, "Deck");
    expect((await ann.req("POST", `/files/${deck}/research`, { from: report })).status).toBe(200);
    expect(await of(deck)).toHaveLength(1);
    // Bob may read the report. The research behind it stays Ann's.
    expect((await bob.req("GET", `/files/${report}/research`)).status).toBe(404);
    expect((await ann.req("PUT", `/files/${report}/permissions`, { email: "bob@example.com", role: "editor" })).status).toBe(200);
    expect(await of(report, bob)).toEqual([]);
    expect((await bob.req("POST", `/research/${id}/made`, { fileId: report })).status).toBe(404);
    const his = await make(bob, "His");
    await bob.req("POST", `/files/${his}/research`, { from: report });
    expect(await of(his, bob)).toEqual([]);
  });

  it("keeps what a file's assistant looks up as one subject with the file's name", async () => {
    const file = (await ann.req("POST", "/files", { name: "Kitchen plan", kind: "sheet" })).json.file.id as string;
    const first = (await ann.req("POST", "/research", { ask: "What does a worktop cost?", fileId: file })).json;
    expect(first.title).toBe("Kitchen plan");
    expect((await ann.req("POST", "/research", { ask: "And a sink?", fileId: file })).json.id).toBe(first.id);
    await ann.req("PUT", `/research/${first.id}/turns/turn-one`, { turn: answer("A worktop costs 900 euros.") });
    expect((await ann.req("GET", `/files/${file}/research`)).json.research).toMatchObject([{ id: first.id, own: true, written: true }]);
    expect((await open(ann, first.id)).made.map((m: any) => m.name)).toEqual(["Kitchen plan"]);
    expect((await bob.req("POST", "/research", { ask: "What does a worktop cost?", fileId: file })).status).toBe(404);
    // In the trash it is out of the way, and a new one is begun.
    await ann.req("PATCH", `/research/${first.id}`, { trashed: true });
    expect((await ann.req("POST", "/research", { ask: "And a tap?", fileId: file })).json.id).not.toBe(first.id);
    // It outlives the file, like the rest of Research.
    await ann.req("PATCH", `/research/${first.id}`, { trashed: false });
    await ann.req("PATCH", `/files/${file}`, { trashed: true });
    expect((await ann.req("DELETE", `/files/${file}`)).status).toBe(200);
    expect((await open(ann, first.id)).info.title).toBe("Kitchen plan");
  });

  it("keeps a quick question out of the lists for a week, unless it becomes research", async () => {
    const quick = async (ask: string) => {
      const id = (await ann.req("POST", "/research", { ask, quick: true })).json.id as string;
      await ann.req("PUT", `/research/${id}/turns/quick-turn-1`, { turn: answer("Boil them, then mash.", { ask }) });
      return id;
    };
    const listed = async () => ((await ann.req("GET", "/research")).json.research as { id: string }[]).map((r) => r.id);
    const mash = await quick("A recipe for mashed potatoes");
    const soup = await quick("A recipe for potato soup");
    const used = await quick("A recipe for potato salad");
    expect((await open(ann, mash)).info.quick).toBe(true);
    for (const id of [mash, soup, used]) expect(await listed()).not.toContain(id);

    // Going on from it in a tab of its own does not make it research either.
    const branch = (await ann.req("POST", `/research/${soup}/branch`, { key: "quick-turn-1" })).json.id as string;
    expect((await open(ann, branch)).info.quick).toBe(true);

    // It cannot be taken over by someone else, nor go back to quick.
    expect((await bob.req("PATCH", `/research/${mash}`, { quick: false })).status).toBe(404);
    expect((await ann.req("PATCH", `/research/${mash}`, { quick: true })).status).toBe(400);
    expect((await ann.req("PATCH", `/research/${mash}`, { quick: false })).status).toBe(200);
    expect(await listed()).toContain(mash);
    expect((await open(ann, mash)).info.quick).toBeUndefined();

    // A file made from it needs what it came from.
    const file = (await ann.req("POST", "/files", { name: "Salad", kind: "doc" })).json.file.id as string;
    await ann.req("POST", `/research/${used}/made`, { fileId: file, written: false });
    expect(await listed()).not.toContain(used);
    await ann.req("POST", `/research/${used}/made`, { fileId: file, written: true });
    expect(await listed()).toContain(used);

    const { sweepQuick } = await import("../src/research");
    await data.db.query("update research set updated_at = now() - interval '6 days' where id = any($1::text[])", [[soup]]);
    await data.db.query("update research set updated_at = now() - interval '8 days' where id = any($1::text[])", [[mash, used, branch]]);
    await sweepQuick();
    expect((await ann.req("GET", `/research/${branch}`)).status).toBe(404);
    for (const id of [mash, soup, used]) expect((await ann.req("GET", `/research/${id}`)).status).toBe(200);
  });

  it("keeps what a person changed in a program by hand, for them alone", async () => {
    const id = await start(bob, "A tip counter");
    const said = "Here.\n\n```html\n<!doctype html>\n<p>1</p>\n```";
    await bob.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer(said) });
    const mine = [{ text: "<!doctype html>\n<p>2</p>\u0000", of: "turn-one" }];
    const put = (who: Person, body: object, key = "turn-one") => who.req("PUT", `/research/${id}/turns/${key}/code`, body);
    expect((await put(bob, { mine })).status).toBe(200);
    expect((await open(bob, id)).turns[0].turn).toMatchObject({ said, mine: [{ text: "<!doctype html>\n<p>2</p>", of: "turn-one" }] });
    expect((await put(ann, { mine: [] })).status).toBe(404);
    expect((await put(bob, { mine }, "turn-two")).status).toBe(404);
    expect((await put(bob, { mine: Array(40).fill(mine[0]) })).status).toBe(400);
    expect((await put(bob, { mine: [{ text: "x".repeat(400_000) }] })).status).toBe(400);
  });

  it("reads a page that was made here as it was written, without the libraries in it", async () => {
    const { oneFile } = await import("@gleamsuite/core/code-run");
    const text = '<!doctype html><title>Sales</title><canvas id="c"></canvas><script src="/kit/chart.js"></script><script>new Chart(c, {})</script>';
    const page = oneFile({ lang: "html", text, name: "Sales", inline: () => "/* the whole library */" }).doc!;
    expect(page).toContain("the whole library");
    const file = await upload(bob, "Sales.html", page);
    const id = await start(bob, "Sales");
    await bob.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("It shows sales."), files: [file] });
    const [source] = (await open(bob, id)).sources;
    expect((await bob.req("GET", `/research/${id}/texts?ids=${source.id}`)).json.texts[0].text).toBe(text);
  });

  it("can be switched off by an admin without losing what is there", async () => {
    const id = await start(ann, "Before the switch");
    await ann.req("PUT", `/research/${id}/turns/turn-one`, { turn: answer("Kept.") });
    expect((await bob.req("PUT", "/settings/research", { on: false })).status).toBe(403);
    await ann.req("PUT", "/settings/research", { on: false });
    expect((await ann.req("POST", "/research", { ask: "After" })).status).toBe(403);
    expect((await ann.req("POST", "/ai/search", { query: "after", pages: 1, research: id })).json.results[0].source).toBeUndefined();
    expect((await ann.req("GET", "/research")).json).toMatchObject({ on: false });
    expect((await open(ann, id)).turns).toHaveLength(1);
    await ann.req("PUT", "/settings/research", { on: true });
  });
});
