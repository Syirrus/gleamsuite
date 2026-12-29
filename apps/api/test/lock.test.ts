import "./own-data";
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { FastifyInstance, RouteOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { buildApp } from "../src/app";
import { db } from "../src/db";

/* The lock, passkeys and signing in with a code. The phone here signs like a real one. */

let app: FastifyInstance;
const ORIGIN = "http://localhost:3000";

class Browser {
  cookie = "";
  constructor(readonly agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.4 Mobile/15E148 Safari/604.1") {}
  async req(method: string, url: string, payload?: object, ip = "10.0.0.1") {
    const res = await app.inject({ method: method as "GET", url: `/api${url}`, remoteAddress: ip, headers: { cookie: this.cookie, "user-agent": this.agent }, ...(payload ? { payload } : {}) });
    const set = res.cookies.find((c) => c.name === "gs_session");
    if (set) this.cookie = `gs_session=${set.value}`;
    const json = /json/.test(String(res.headers["content-type"])) && res.body ? res.json() : null;
    return { status: res.statusCode, json, body: res.body };
  }
  async signIn(email: string) {
    expect((await this.req("POST", "/auth/login", { email, password: "correct horse" })).status).toBe(200);
    return this;
  }
  /** As if so much time had gone by. */
  async later(seconds: number) {
    await db.query("update sessions set away_at = away_at - make_interval(secs => $2), front_at = front_at - make_interval(secs => $2), used_at = used_at - make_interval(secs => $2), sure_at = sure_at - make_interval(secs => $2) where id = $1", [this.session, seconds]);
  }
  get session() {
    return createHash("sha256").update(this.cookie.split("=")[1]!).digest("hex");
  }
}

/** What keeps passkeys on a device. */
class Keychain {
  readonly keys = new Map<string, { key: KeyObject; user: string }>();
  counter = 0;
  constructor(readonly origin = ORIGIN, readonly name = "localhost", readonly verifies = true) {}
  private data(more = Buffer.alloc(0)) {
    const n = Buffer.alloc(4);
    n.writeUInt32BE(this.counter);
    return Buffer.concat([createHash("sha256").update(this.name).digest(), Buffer.from([0x01 | (this.verifies ? 0x04 : 0) | (more.length ? 0x40 : 0)]), n, more]);
  }
  private client(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }
  create(o: { challenge: string; user: { id: string } }) {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const { x, y } = publicKey.export({ format: "jwk" });
    const id = randomBytes(16);
    const cose = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(x!, "base64url"), Buffer.from("225820", "hex"), Buffer.from(y!, "base64url")]);
    const data = this.data(Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]));
    this.keys.set(id.toString("base64url"), { key: privateKey, user: o.user.id });
    const attestation = Buffer.concat([Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746158", "hex"), Buffer.from([data.length]), data]);
    return { id: id.toString("base64url"), rawId: id.toString("base64url"), type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: this.client("webauthn.create", o.challenge).toString("base64url"), attestationObject: attestation.toString("base64url"), transports: ["internal"] } };
  }
  get(o: { challenge: string }, id = [...this.keys.keys()][0]!) {
    this.counter++;
    const data = this.data();
    const client = this.client("webauthn.get", o.challenge);
    const { key, user } = this.keys.get(id)!;
    const signature = createSign("SHA256").update(Buffer.concat([data, createHash("sha256").update(client).digest()])).sign(key);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: client.toString("base64url"), authenticatorData: data.toString("base64url"), signature: signature.toString("base64url"), userHandle: user } };
  }
}

let people = 0;
async function person() {
  const email = `p${++people}@example.com`;
  await db.query("insert into users (id, email, name, password_hash, quota_bytes) select $1, $2, 'Pat', password_hash, 1000000 from users where email = 'admin@example.com'", [`p${people}`, email]);
  return { id: `p${people}`, email };
}
/** Someone with a passkey on a phone that locks. */
async function locks(after = 300) {
  const who = await person();
  const phone = await new Browser().signIn(who.email);
  const chain = new Keychain();
  const made = await phone.req("POST", "/auth/passkeys", { passkey: chain.create((await phone.req("POST", "/auth/passkeys/new")).json) });
  expect(made.status, JSON.stringify(made.json)).toBe(200);
  expect((await phone.req("PUT", "/auth/lock", { after })).status).toBe(200);
  await phone.req("POST", "/auth/use", { touched: true });
  return { ...who, phone, chain };
}
const unlock = async (b: Browser, chain: Keychain) => b.req("POST", "/auth/unlock", { passkey: chain.get((await b.req("POST", "/auth/passkeys/ask", { to: "unlock" })).json) });

const routes: { method: string; url: string }[] = [];
beforeAll(async () => {
  app = await buildApp((r: RouteOptions) => [r.method].flat().forEach((method) => routes.push({ method, url: r.url })));
  await app.listen({ port: 0, host: "127.0.0.1" });
  const admin = new Browser();
  expect((await admin.req("POST", "/auth/register", { name: "Admin", email: "admin@example.com", password: "correct horse" })).status).toBe(200);
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe("the lock", () => {
  it("closes after the time that was set, and Face ID opens it", async () => {
    const { phone, chain } = await locks();
    await phone.req("POST", "/auth/away");
    await phone.later(290);
    expect((await phone.req("GET", "/auth/me")).status).toBe(200);
    await phone.later(15);
    const shut = await phone.req("GET", "/auth/me");
    expect(shut).toMatchObject({ status: 423, json: { error: "Locked" } });
    expect(shut.body).not.toMatch(/example\.com|Pat/);
    // Being in front, or touched, opens nothing.
    expect((await phone.req("POST", "/auth/use", { touched: true })).status).toBe(423);
    expect((await phone.req("GET", "/files")).status).toBe(423);
    expect((await phone.req("GET", "/auth/lock")).json).toEqual({ locked: true, after: 300, passkeys: true, origin: ORIGIN });
    expect((await unlock(phone, chain)).status).toBe(200);
    expect((await phone.req("GET", "/auth/me")).json).toMatchObject({ lock: 300 });
  });

  it("closes when the app falls silent, and when it lies open untouched", async () => {
    const silent = await locks(60);
    await silent.phone.later(75 + 61);
    expect((await silent.phone.req("GET", "/auth/me")).status).toBe(423);
    const idle = await locks(60);
    for (let i = 0; i < 5; i++) {
      await idle.phone.later(59);
      expect((await idle.phone.req("POST", "/auth/use", {})).status).toBe(200);
    }
    await idle.phone.later(10);
    expect((await idle.phone.req("POST", "/auth/use", { touched: true })).status).toBe(423);
  });

  it("stays closed when a silent app says late that it was left", async () => {
    const { phone } = await locks(60);
    await phone.later(75 + 61);
    await phone.req("POST", "/auth/away");
    expect((await phone.req("GET", "/auth/me")).status).toBe(423);
  });

  it("goes along when the browser's sign-in becomes the app's own", async () => {
    const { phone } = await locks(60);
    const browser = phone.cookie;
    expect((await phone.req("POST", "/auth/app", { apart: true })).status).toBe(200);
    expect(phone.cookie).not.toBe(browser);
    expect((await phone.req("GET", "/auth/me")).json).toMatchObject({ lock: 60 });
    await phone.req("POST", "/auth/away");
    await phone.later(61);
    expect((await phone.req("GET", "/auth/me")).status).toBe(423);
  });

  it("right away means ten seconds, enough to go to another page", async () => {
    const { phone } = await locks(0);
    await phone.req("POST", "/auth/away");
    await phone.later(8);
    expect((await phone.req("POST", "/auth/use")).status).toBe(200);
    await phone.req("POST", "/auth/away");
    await phone.later(11);
    expect((await phone.req("POST", "/auth/use")).status).toBe(423);
  });

  it("gives out nothing, whatever is asked", async () => {
    const { phone, id } = await locks();
    const { file } = (await phone.req("POST", "/files", { name: "Secret", kind: "doc" })).json;
    expect(file.id).toBeTruthy();
    expect((await phone.req("POST", "/auth/lock")).status).toBe(200);
    // What works without signing in, and what is needed to unlock or to sign out.
    const open = new Set([
      "GET /healthz", "GET /api/health", "GET /api/auth/status", "POST /api/auth/login", "POST /api/auth/register", "POST /api/auth/logout", "POST /api/auth/forgot", "POST /api/auth/reset", "GET /api/settings/branding",
      "POST /api/auth/use", "POST /api/auth/away", "GET /api/auth/lock", "POST /api/auth/unlock", "POST /api/auth/passkeys/ask", "POST /api/auth/passkeys/signin", "POST /api/auth/code/use", "POST /api/auth/code/wait",
      // The same for every visitor: the logo, whether this server makes PDFs, and whether a share link has a password.
      "GET /api/assets/:name", "GET /api/convert/status", "GET /api/links/:token", "POST /api/links/:token/access",
      // How far the music is, so that it goes on in a pocket: a number, for a song that has to be known. See music.test.ts.
      "PATCH /api/addons/music/now",
    ]);
    const answers: string[] = [];
    const seen = [...new Set(routes.filter((r) => !/^(HEAD|OPTIONS)$/.test(r.method)).map((r) => `${r.method} ${r.url}`))];
    expect(seen.length).toBeGreaterThan(120);
    for (const r of seen) {
      if (open.has(r) || /\/ws/.test(r)) continue;
      const [method, url] = r.split(" ") as [string, string];
      const res = await phone.req(method, url.replace(/^\/api/, "").replace(/:(\w+)/g, file.id).replace("*", "x"), /POST|PUT|PATCH/.test(method) ? {} : undefined);
      if (res.status !== 423) answers.push(`${r}: ${res.status} ${res.body.slice(0, 80)}`);
    }
    expect(answers).toEqual([]);
    // And nothing was changed on the way.
    expect(await db.query("select name, lock_after from files, sessions where files.owner_id = $1 and sessions.user_id = $1 and trashed_at is null", [id])).toMatchObject([{ name: "Secret", lock_after: 300 }]);
  });

  it("ends live documents, and a kept ticket opens them no more", async () => {
    const { phone } = await locks();
    const { file } = (await phone.req("POST", "/files", { name: "Live", kind: "doc" })).json;
    const { ticket } = (await phone.req("POST", `/files/${file.id}/ticket`)).json;
    const at = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws/${file.id}?ticket=${encodeURIComponent(ticket)}`;
    const ended = () => new Promise<number>((r) => {
      const ws = new WebSocket(at);
      ws.on("close", (code) => r(code));
    });
    const live = ended();
    await new Promise((r) => setTimeout(r, 300));
    await phone.req("POST", "/auth/lock");
    expect(await live).toBeGreaterThanOrEqual(4000);
    expect(await ended()).toBeGreaterThanOrEqual(4000);
  });

  it("opens with the password too, but not by trying them all", async () => {
    const { phone, chain } = await locks();
    await phone.req("POST", "/auth/lock");
    expect((await phone.req("POST", "/auth/unlock", { password: "wrong" })).status).toBe(401);
    expect((await phone.req("GET", "/auth/me")).status).toBe(423);
    expect((await phone.req("POST", "/auth/unlock", { password: "correct horse" })).status).toBe(200);
    await phone.req("POST", "/auth/lock");
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await phone.req("POST", "/auth/unlock", { password: `wrong ${i}` }, `10.0.1.${i}`)).status;
    expect(last).toBe(429);
    // Face ID still works then.
    expect((await unlock(phone, chain)).status).toBe(200);
  });

  it("opens as often as someone comes back", async () => {
    const { phone, chain } = await locks();
    for (let i = 0; i < 70; i++) {
      await phone.req("POST", "/auth/lock");
      expect((await (i % 5 ? unlock(phone, chain) : phone.req("POST", "/auth/unlock", { password: "correct horse" }))).status).toBe(200);
    }
  });

  it("cannot be taken off by someone who found the phone open", async () => {
    const { phone, chain } = await locks();
    await phone.req("POST", "/auth/lock");
    await unlock(phone, chain);
    for (const [method, url, body] of [["PUT", "/auth/lock", { after: null }], ["PUT", "/auth/lock", { after: 3600 }], ["POST", "/auth/passkeys/new"], ["DELETE", `/auth/passkeys/${[...chain.keys.keys()][0]}`], ["POST", "/auth/code"]] as const) {
      expect((await phone.req(method, url, body)).status, url).toBe(428);
    }
    expect((await phone.req("PUT", "/auth/lock", { after: 60 })).status).toBe(200);
    const ask = async () => (await phone.req("POST", "/auth/passkeys/ask", { to: "confirm" })).json;
    // An answer meant for something else does not count.
    expect((await phone.req("POST", "/auth/confirm", { passkey: chain.get((await phone.req("POST", "/auth/passkeys/ask", { to: "unlock" })).json) })).status).toBe(400);
    expect((await phone.req("POST", "/auth/confirm", { passkey: chain.get(await ask()) })).status).toBe(200);
    expect((await phone.req("PUT", "/auth/lock", { after: null })).status).toBe(200);
    expect((await phone.req("POST", "/auth/lock")).status).toBe(400);
  });

  it("is each device's own, and none where nobody asked for it", async () => {
    const { phone, email } = await locks();
    const other = await new Browser().signIn(email);
    await phone.req("POST", "/auth/lock");
    await other.req("POST", "/auth/away");
    await other.later(100_000);
    expect((await other.req("GET", "/auth/me")).json).toMatchObject({ lock: null });
    expect((await phone.req("GET", "/auth/me")).status).toBe(423);
    // A locked phone can still be signed out.
    expect((await phone.req("POST", "/auth/logout")).status).toBe(200);
  });
});

describe("a passkey", () => {
  const ask = async (b: Browser) => (await b.req("POST", "/auth/passkeys/ask", { to: "signin" })).json;
  it("signs in, once for each question", async () => {
    const { chain, id } = await locks();
    const fresh = new Browser();
    const answer = chain.get(await ask(fresh));
    expect((await fresh.req("POST", "/auth/passkeys/signin", { passkey: answer, app: true })).status).toBe(200);
    expect((await fresh.req("GET", "/auth/me")).json.user.id).toBe(id);
    expect((await fresh.req("GET", "/auth/devices")).json.devices[0]).toMatchObject({ app: true, current: true, name: "iPhone" });
    const thief = new Browser();
    expect((await thief.req("POST", "/auth/passkeys/signin", { passkey: answer })).status).toBe(400);
    expect((await thief.req("GET", "/auth/me")).status).toBe(401);
  });

  it("is refused from another address, without a face or finger, with a wrong signature, and once removed", async () => {
    const { chain, phone } = await locks();
    const id = [...chain.keys.keys()][0]!;
    const like = (origin: string, name: string, verifies = true) => {
      const k = new Keychain(origin, name, verifies);
      k.keys.set(id, chain.keys.get(id)!);
      k.counter = 50;
      return k;
    };
    const attempt = async (k: Keychain, change = (a: ReturnType<Keychain["get"]>) => a) => (await new Browser().req("POST", "/auth/passkeys/signin", { passkey: change(k.get(await ask(phone))) })).status;
    expect(await attempt(like("http://localhost.evil.example", "localhost"))).toBe(401);
    expect(await attempt(like(ORIGIN, "evil.example"))).toBe(401);
    expect(await attempt(like(ORIGIN, "localhost", false))).toBe(401);
    expect(await attempt(chain, (a) => ({ ...a, response: { ...a.response, signature: chain.get({ challenge: "AAAA" }).response.signature } }))).toBe(401);
    // Older than one that was used already: a copy.
    chain.counter = 100;
    expect(await attempt(chain)).toBe(200);
    chain.counter = 3;
    expect(await attempt(chain)).toBe(401);
    chain.counter = 200;
    expect((await phone.req("DELETE", `/auth/passkeys/${id}`)).status).toBe(200);
    expect(await attempt(chain)).toBe(401);
  });

  it("of someone else opens nothing", async () => {
    const [a, b] = [await locks(), await locks()];
    await a.phone.req("POST", "/auth/lock");
    const question = (await a.phone.req("POST", "/auth/passkeys/ask", { to: "unlock" })).json;
    expect(question.allowCredentials.map((c: { id: string }) => c.id)).toEqual([...a.chain.keys.keys()]);
    expect((await a.phone.req("POST", "/auth/unlock", { passkey: b.chain.get(question) })).status).toBe(401);
    // Nor does an answer to a question another device was asked.
    const theirs = (await b.phone.req("POST", "/auth/passkeys/ask", { to: "unlock" })).json;
    expect((await a.phone.req("POST", "/auth/unlock", { passkey: a.chain.get(theirs) })).status).toBe(400);
    expect((await a.phone.req("GET", "/auth/me")).status).toBe(423);
    expect((await a.phone.req("POST", "/auth/passkeys/ask", { to: "unlock" }, "10.0.2.2")).status).toBe(200);
    expect((await b.phone.req("DELETE", `/auth/passkeys/${[...a.chain.keys.keys()][0]}`)).status).toBe(200);
    expect((await unlock(a.phone, a.chain)).status).toBe(200);
  });

  it("is listed with a name of its own, and nothing secret", async () => {
    const { phone, chain } = await locks();
    const id = [...chain.keys.keys()][0]!;
    await phone.req("PATCH", `/auth/passkeys/${id}`, { name: "My phone" });
    const { json, body } = await phone.req("GET", "/auth/passkeys");
    expect(json).toMatchObject({ origin: ORIGIN, passkeys: [{ id, name: "My phone", synced: false }] });
    expect(body).not.toMatch(/public|counter/i);
  });
});

describe("a code from the computer", () => {
  it("signs a phone in once the computer has agreed", async () => {
    const { email, id } = await person();
    const computer = await new Browser("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15").signIn(email);
    const made = (await computer.req("POST", "/auth/code")).json;
    expect(made.code).toMatch(/^[2-9B-DF-HJKMNP-TV-XZ]{8}$/);
    expect(JSON.stringify(await db.query("select * from device_codes"))).not.toContain(made.code);
    const phone = new Browser();
    const { wait } = (await phone.req("POST", "/auth/code/use", { code: `${made.code.slice(0, 4).toLowerCase()}-${made.code.slice(4)}` }, "10.1.0.1")).json;
    expect((await computer.req("GET", `/auth/code/${made.id}`)).json).toEqual({ state: "asks", device: "iPhone", browser: "Safari" });
    // The code is used up, and does nothing without the computer.
    expect((await new Browser().req("POST", "/auth/code/use", { code: made.code }, "10.1.0.2")).status).toBe(400);
    expect((await phone.req("POST", "/auth/code/wait", { wait })).json).toEqual({ ok: false });
    expect((await phone.req("GET", "/auth/me")).status).toBe(401);
    expect((await computer.req("POST", `/auth/code/${made.id}`, { agree: true })).status).toBe(200);
    expect((await phone.req("POST", "/auth/code/wait", { wait, app: true })).json).toEqual({ ok: true });
    expect((await phone.req("GET", "/auth/me")).json.user.id).toBe(id);
    expect((await new Browser().req("POST", "/auth/code/wait", { wait })).status).toBe(410);
    expect((await computer.req("GET", `/auth/code/${made.id}`)).json).toEqual({ state: "done" });
  });

  it("does nothing when refused, too late, or guessed", async () => {
    const { email } = await person();
    const computer = await new Browser().signIn(email);
    const use = async (code: string, ip: string) => new Browser().req("POST", "/auth/code/use", { code }, ip);
    const no = (await computer.req("POST", "/auth/code")).json;
    const { wait } = (await use(no.code, "10.2.0.1")).json;
    await computer.req("POST", `/auth/code/${no.id}`, { agree: false });
    expect((await new Browser().req("POST", "/auth/code/wait", { wait })).status).toBe(410);
    const late = (await computer.req("POST", "/auth/code")).json;
    await db.query("update device_codes set expires_at = now() - interval '1 second' where id = $1", [late.id]);
    expect((await use(late.code, "10.2.0.2")).status).toBe(400);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await use("22222222", "10.2.0.3")).status;
    expect(last).toBe(429);
    // Someone else's computer cannot agree.
    const mine = (await computer.req("POST", "/auth/code")).json;
    await use(mine.code, "10.2.0.4");
    const other = await new Browser().signIn((await person()).email);
    expect((await other.req("POST", `/auth/code/${mine.id}`, { agree: true })).status).toBe(410);
  });
});

describe("an account", () => {
  it("is not handed out by an admin's open browser alone", async () => {
    const { id } = await person();
    const admin = await new Browser().signIn("admin@example.com");
    await admin.later(6 * 60);
    for (const body of [{ password: "another one" }, { isAdmin: true }]) expect((await admin.req("PATCH", `/users/${id}`, body)).status).toBe(428);
    expect((await admin.req("PATCH", `/users/${id}`, { quotaBytes: 5_000_000 })).status).toBe(200);
    expect((await admin.req("POST", "/auth/confirm", { password: "correct horse" })).status).toBe(200);
    expect((await admin.req("PATCH", `/users/${id}`, { isAdmin: true })).status).toBe(200);
  });

  it("loses its passkeys with its old password", async () => {
    const { id, chain, phone } = await locks();
    const admin = await new Browser().signIn("admin@example.com");
    expect((await admin.req("PATCH", `/users/${id}`, { password: "another one" })).status).toBe(200);
    expect((await phone.req("GET", "/auth/me")).status).toBe(401);
    const thief = new Browser();
    const question = (await thief.req("POST", "/auth/passkeys/ask", { to: "signin" })).json;
    expect((await thief.req("POST", "/auth/passkeys/signin", { passkey: chain.get(question) })).status).toBe(401);
  });

  it("leaves nothing in the browser when it signs out", async () => {
    const { phone } = await locks();
    const res = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { cookie: phone.cookie } });
    expect(res.headers["clear-site-data"]).toBe('"cache"');
    expect(res.cookies.filter((c) => !c.value).map((c) => c.name).sort()).toEqual(["gs_links", "gs_session"]);
  });

  it("counts tries by the address the proxy saw, not by one that was made up", async () => {
    const attempt = (forwarded: string) => app.inject({ method: "POST", url: "/api/auth/code/use", remoteAddress: "10.3.0.1", headers: { "x-forwarded-for": forwarded }, payload: { code: "22222222" } });
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await attempt(`1.2.3.${i}, 203.0.113.9`)).statusCode;
    expect(last).toBe(429);
    expect((await attempt("1.2.3.4, 203.0.113.10")).statusCode).toBe(400);
  });
});
