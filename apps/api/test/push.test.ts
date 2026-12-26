import "./own-data";
import { createECDH, randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EMPTY_VIEW, type RunState } from "@gleamsuite/core/agent";
import { buildApp } from "../src/app";
import { db } from "../src/db";
import { forgetKeys, isPushService, post, pushKeys, type PushMessage } from "../src/push";
import { sweepMail, tell, tellAsking } from "../src/tell";

/* Notifications: who is told, when, and what the message gives away. */

let app: FastifyInstance;
const sent: { to: string; message: PushMessage; o: Record<string, unknown> }[] = [];
let answer: () => void = () => {};

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.4 Mobile/15E148 Safari/604.1";
class Device {
  cookie = "";
  constructor(readonly agent = IPHONE) {}
  async req(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) {
    const res = await app.inject({ method, url: `/api${url}`, headers: { cookie: this.cookie, "user-agent": this.agent }, ...(payload ? { payload } : {}) });
    const set = res.cookies.find((c) => c.name === "gs_session");
    if (set) this.cookie = `gs_session=${set.value}`;
    return { status: res.statusCode, json: res.body ? res.json() : null };
  }
  async signIn(email: string, more: object = {}) {
    expect((await this.req("POST", "/auth/login", { email, password: "correct horse", ...more })).status).toBe(200);
    return this;
  }
  async notify(detail?: boolean, endpoint = `https://web.push.apple.com/${randomBytes(12).toString("hex")}`) {
    const r = await this.req("PUT", "/push", { address: addressAt(endpoint), ...(detail === undefined ? {} : { detail }) });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return endpoint;
  }
}
const addressAt = (endpoint: string) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
};

let people = 0;
async function person(): Promise<{ id: string; email: string }> {
  const email = `p${++people}@example.com`;
  await db.query("insert into users (id, email, name, password_hash, quota_bytes) select $1, $2, 'Pat', password_hash, 1000 from users where email = 'admin@example.com'", [`p${people}`, email]);
  return { id: `p${people}`, email };
}

let runs = 0;
/** A request of theirs that just ended. */
async function ended(userId: string, status: string, more: object = {}, age = "0 seconds"): Promise<string> {
  const id = `run-${++runs}`;
  await db.query("insert into ai_jobs (id, user_id, module, title, request, status) values ($1, $2, 'drive', 'Chat', 'ask', $3)", [`job-${runs}`, userId, status]);
  const view = {
    ...EMPTY_VIEW, id, job: `job-${runs}`, status, seconds: 200, next: null, chat: true, asked: { text: "Secret question", answering: null }, research: { id: `chat-${runs}`, title: "Secret plan" }, ended: status === "failed" ? "failed" : "done",
    turn: { said: "The **secret** answer" }, queue: [], ...more,
  };
  await db.query(
    `insert into ai_runs (id, job_id, user_id, client_key, turn_key, phase, request, view, n, updated_at) values ($1, $2, $3, $1, 't', 'ended', '{}'::jsonb, $4::jsonb, 1, now() - $5::interval)`,
    [id, `job-${runs}`, userId, JSON.stringify(view), age],
  );
  return id;
}

beforeAll(async () => {
  post.send = async (to, text, o) => {
    answer();
    sent.push({ to: to.endpoint, message: JSON.parse(text) as PushMessage, o: o as unknown as Record<string, unknown> });
    return { statusCode: 201 };
  };
  app = await buildApp();
  await app.ready();
  expect((await app.inject({ method: "POST", url: "/api/auth/register", payload: { name: "Admin", email: "admin@example.com", password: "correct horse" } })).statusCode).toBe(200);
});
afterAll(async () => {
  await app.close();
  await db.close();
});
beforeEach(() => {
  sent.length = 0;
  answer = () => {};
});

describe("the push services", () => {
  it("are the known ones, and nothing else", async () => {
    for (const ok of ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/x:y", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-am3p.notify.windows.com/w/?token=x"]) expect(isPushService(ok), ok).toBe(true);
    for (const bad of [
      "http://web.push.apple.com/abc", "https://web.push.apple.com:8443/abc", "https://web.push.apple.com.evil.example/", "https://user:pass@web.push.apple.com/", "https://192.168.1.1/", "https://localhost/", "https://evil.example/web.push.apple.com",
      "https://fcm.googleapis.com.evil.example/", "file:///etc/passwd", "nonsense",
    ]) expect(isPushService(bad), bad).toBe(false);
    const { email } = await person();
    const phone = await new Device().signIn(email);
    expect((await phone.req("PUT", "/push", { address: addressAt("https://192.168.1.1/admin") })).status).toBe(400);
    expect((await phone.req("PUT", "/push", { address: { endpoint: "https://web.push.apple.com/x", keys: { p256dh: "AAAA", auth: "AAAA" } } })).status).toBe(400);
    expect((await phone.req("GET", "/push")).json.here).toBeNull();
  });

  it("get the server's own keys, which stay the same and are kept encrypted", async () => {
    const one = await pushKeys();
    forgetKeys();
    expect(await pushKeys()).toEqual(one);
    const [row] = await db.query<{ value: unknown }>("select value from settings where key = 'push_keys'");
    expect(JSON.stringify(row!.value)).not.toContain(one.privateKey);
  });

  it("are told who sends, but only by the project's address", async () => {
    const { id, email } = await person();
    await (await new Device().signIn(email)).notify();
    await tell(app, await ended(id, "done"));
    expect(sent[0]!.o).toMatchObject({ vapidDetails: { subject: "https://gleamsuite.cloud" }, urgency: "high" });
    expect(String(sent[0]!.o.topic)).toMatch(/^[0-9a-f]{32}$/);
  });

  it("addresses are kept encrypted", async () => {
    const { email } = await person();
    const to = await (await new Device().signIn(email)).notify();
    const rows = await db.query("select * from push_devices");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(to);
  });
});

describe("a notification", () => {
  it.each([
    ["done", "Your answer is ready"],
    ["review", "Something needs your OK"],
    ["asking", "The assistant has a question"],
    ["failed", "A task could not finish"],
  ])("about %s says nothing of what it is about, unless the person chose that for the device", async (status, words) => {
    const { id, email } = await person();
    const pocket = await (await new Device().signIn(email)).notify();
    const home = await (await new Device().signIn(email)).notify(true);
    await tell(app, await ended(id, status, { ...(status === "asking" ? { question: { text: "Which secret year?", options: [] } } : {}), ...(status === "review" ? { staged: [{ summary: 'Create folder "Secret"' }] } : {}) }));
    expect(sent).toHaveLength(2);
    const plain = sent.find((s) => s.to === pocket)!.message;
    expect(plain).toMatchObject({ title: words, body: "", url: `/m/c/chat-${runs}`, count: 1 });
    expect(JSON.stringify(plain)).not.toMatch(/secret/i);
    const full = sent.find((s) => s.to === home)!.message;
    expect(full.title).toBe("Secret plan");
    if (status !== "failed") expect(full.body).toMatch(/secret/i);
  });

  it("comes once, and not for a request that was stopped or goes on", async () => {
    const { id, email } = await person();
    await (await new Device().signIn(email)).notify();
    const run = await ended(id, "done");
    await Promise.all([tell(app, run), tell(app, run), tell(app, run)]);
    await tell(app, run);
    expect(sent).toHaveLength(1);
    await tell(app, await ended(id, "stopped"));
    await tell(app, await ended(id, "done", { next: "run-x" }));
    expect(sent).toHaveLength(1);
  });

  it("does not come to someone who looks, and comes when they are gone", async () => {
    const { id, email } = await person();
    const phone = await new Device().signIn(email);
    await phone.notify();
    expect((await phone.req("POST", "/auth/use", { touched: true })).status).toBe(200);
    const seen = await ended(id, "done");
    await tell(app, seen);
    expect(sent).toHaveLength(0);
    expect((await phone.req("POST", `/ai/runs/${seen}/seen`, {})).status).toBe(200);
    const missed = await ended(id, "done");
    const banner = await ended(id, "done");
    await tell(app, missed);
    // Its banner in the app was shown.
    await phone.req("POST", `/ai/runs/${banner}/seen`, { told: true });
    await phone.req("POST", "/auth/away");
    for (const r of [seen, missed, banner]) await tell(app, r);
    expect(sent.map((s) => s.message.url)).toEqual([`/m/c/chat-${missed.slice(4)}`]);
    // The banner was before they left: the number on the icon counts from there.
    expect(sent[0]!.message.count).toBe(1);
    await tell(app, await ended(id, "review"));
    expect(sent[1]!.message.count).toBe(2);
  });

  it("waits a minute for someone who is at another of their devices, and never goes to the one in front", async () => {
    const { id, email } = await person();
    const phone = await new Device().signIn(email);
    const pocket = await phone.notify();
    const tablet = await new Device().signIn(email);
    await tablet.notify();
    await tablet.req("POST", "/auth/use");
    const run = await ended(id, "done");
    await tell(app, run);
    expect(sent).toHaveLength(0);
    await db.query("update ai_runs set updated_at = now() - interval '61 seconds' where id = $1", [run]);
    await tell(app, run);
    expect(sent.map((s) => s.to)).toEqual([pocket]);
  });

  it("does not wait for a computer that was left on with nobody at it", async () => {
    const { id, email } = await person();
    const pocket = await (await new Device().signIn(email)).notify();
    const desk = await new Device().signIn(email);
    await desk.req("POST", "/auth/use", { touched: true });
    const seen = await ended(id, "done");
    await tell(app, seen);
    expect(sent).toHaveLength(0);
    await desk.req("POST", `/ai/runs/${seen}/seen`, {});
    // Its page is still on the screen and says so every minute, but nobody has touched it.
    await db.query("update sessions set used_at = now() - interval '4 minutes' where user_id = $1", [id]);
    await desk.req("POST", "/auth/use", { touched: false });
    await tell(app, await ended(id, "done"));
    expect(sent.map((s) => s.to)).toEqual([pocket]);
  });

  it("is made up for when the server stopped before it could go out, but old news stays untold", async () => {
    const { id, email } = await person();
    await (await new Device().signIn(email)).notify();
    const run = await ended(id, "done", {}, "20 seconds");
    await ended(id, "done", {}, "20 minutes");
    for (let i = 0; i < 80 && !sent.length; i++) await new Promise((r) => setTimeout(r, 100));
    expect(sent.map((s) => s.message.url)).toEqual([`/m/c/chat-${run.slice(4)}`]);
  }, 12_000);

  it("comes while a request waits to open a file, and names it only where details are wanted", async () => {
    const { id, email } = await person();
    const [plain, full] = [await (await new Device().signIn(email)).notify(), await (await new Device().signIn(email)).notify(true)];
    const state = { ...EMPTY_VIEW, id: "waits", asked: { text: "When is my appointment?" }, research: { id: "r", title: "Appointment" }, opening: [{ id: "f", name: "Letter from the clinic", kind: "doc" }] } as unknown as RunState;
    const quiet = tellAsking(app, id, () => state);
    for (let i = 0; i < 60 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 100));
    quiet();
    const words = (to: string) => JSON.stringify(sent.find((s) => s.to === to)!.message);
    expect(words(full)).toContain("May the AI open “Letter from the clinic”?");
    expect(words(plain)).not.toMatch(/clinic|appointment/i);
  });

  it("ends with the device: signed out, removed from afar, or gone for the push service", async () => {
    const { id, email } = await person();
    const phone = await new Device().signIn(email);
    await phone.notify();
    const other = await new Device("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36").signIn(email);
    const list = (await other.req("GET", "/auth/devices")).json.devices;
    expect(list).toMatchObject([{ name: "Windows computer", browser: "Chrome", current: true, push: null }, { name: "iPhone", browser: "Safari", current: false, push: { detail: false } }]);
    expect((await other.req("DELETE", `/auth/devices/${list[1].id}`)).status).toBe(200);
    expect((await phone.req("GET", "/auth/me")).status).toBe(401);
    await tell(app, await ended(id, "done"));
    expect(sent).toHaveLength(0);
    // The other device goes away at the push service.
    await other.notify();
    answer = () => {
      throw Object.assign(new Error("gone"), { statusCode: 410 });
    };
    await tell(app, await ended(id, "done"));
    expect((await other.req("GET", "/push")).json.here).toBeNull();
    expect((await other.req("DELETE", `/auth/devices/${list[1].id}`)).status).toBe(404);
  });

  it("goes to whoever uses the device now, not to whoever did before", async () => {
    const [a, b] = [await person(), await person()];
    const to = await (await new Device().signIn(a.email)).notify();
    await (await new Device().signIn(b.email)).notify(undefined, to);
    await tell(app, await ended(a.id, "done"));
    expect(sent).toHaveLength(0);
    await tell(app, await ended(b.id, "done"));
    expect(sent.map((s) => s.to)).toEqual([to]);
  });

  it("can be tried out, with words for what is wrong", async () => {
    const { email } = await person();
    const phone = await new Device().signIn(email);
    expect((await phone.req("POST", "/push/test")).status).toBe(400);
    await phone.notify();
    expect((await phone.req("POST", "/push/test")).status).toBe(200);
    expect(sent[0]!.message.title).toBe("Notifications work on this device");
    answer = () => {
      throw Object.assign(new Error("no"), { statusCode: 403 });
    };
    expect((await phone.req("POST", "/push/test")).json.error).toMatch(/clock/);
    // The person can read it afterwards too, until one gets through again.
    expect((await phone.req("GET", "/push")).json.here).toEqual({ detail: false, problem: expect.stringMatching(/\(403\).*clock/) });
    answer = () => {};
    expect((await phone.req("POST", "/push/test")).status).toBe(200);
    expect((await phone.req("GET", "/push")).json.here).toEqual({ detail: false });
  });
});

describe("devices", () => {
  it("a window that is out of sight does not speak for the one in front", async () => {
    const { id, email } = await person();
    const phone = await new Device().signIn(email);
    await phone.notify();
    await phone.req("POST", "/auth/use", { page: "one" });
    await phone.req("POST", "/auth/use", { page: "two" });
    await phone.req("POST", "/auth/away", { page: "one" });
    await tell(app, await ended(id, "done"));
    expect(sent).toHaveLength(0);
    await phone.req("POST", "/auth/away", { page: "two" });
    await tell(app, await ended(id, "done"));
    expect(sent).toHaveLength(1);
  });

  it("the app on an iPhone gets a sign-in of its own, apart from the browser it was added from", async () => {
    const { email } = await person();
    const safari = await new Device().signIn(email);
    const home = new Device();
    home.cookie = safari.cookie;
    expect((await home.req("POST", "/auth/app", { apart: true })).status).toBe(200);
    expect(home.cookie).not.toBe(safari.cookie);
    const again = home.cookie;
    await home.req("POST", "/auth/app", { apart: true });
    expect(home.cookie).toBe(again);
    expect((await home.req("GET", "/auth/devices")).json.devices).toMatchObject([{ app: true, browser: "", current: true }, { app: false, browser: "Safari", current: false, source: true }]);
    // Elsewhere the app and the browser share one.
    const chrome = await new Device("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36").signIn(email);
    const before = chrome.cookie;
    await chrome.req("POST", "/auth/app", { apart: false });
    expect(chrome.cookie).toBe(before);
    expect((await chrome.req("GET", "/auth/devices")).json.devices[0]).toMatchObject({ name: "Android phone", app: true, current: true });
  });

  it("a person sees and signs out only their own", async () => {
    const [a, b] = [await person(), await person()];
    const mine = await new Device().signIn(a.email);
    const theirs = await new Device().signIn(b.email);
    const [one] = (await theirs.req("GET", "/auth/devices")).json.devices;
    expect((await mine.req("DELETE", `/auth/devices/${one.id}`)).status).toBe(404);
    expect((await mine.req("GET", "/auth/devices")).json.devices).toHaveLength(1);
    expect((await theirs.req("GET", "/auth/me")).status).toBe(200);
  });
});

describe("an email", () => {
  it("is for long work nobody came back for, only where it was asked for and no device can tell", async () => {
    process.env.SMTP_URL = "smtp://127.0.0.1:1";
    process.env.MAIL_FROM = "gleam@example.com";
    try {
      const { id, email } = await person();
      const phone = await new Device().signIn(email);
      const run = await ended(id, "done", {}, "11 minutes");
      const mailed = async (r: string) => (await db.query<{ at: Date | null }>("select mailed_at as at from ai_runs where id = $1", [r]))[0]!.at !== null;
      await sweepMail(app);
      expect(await mailed(run)).toBe(false);
      await phone.req("PATCH", "/auth/me", { prefs: { mailTasks: true } });
      await phone.notify();
      await sweepMail(app);
      expect(await mailed(run)).toBe(false);
      await phone.req("DELETE", "/push");
      const short = await ended(id, "done", { seconds: 30 }, "11 minutes");
      const early = await ended(id, "done", {}, "5 minutes");
      await sweepMail(app);
      expect([await mailed(run), await mailed(short), await mailed(early)]).toEqual([true, false, false]);
    } finally {
      delete process.env.SMTP_URL;
      delete process.env.MAIL_FROM;
    }
  });
});
