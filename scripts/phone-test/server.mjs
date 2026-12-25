/* global process, console, URL, Buffer, setTimeout, clearInterval, setInterval */
/**
 * Checks on a real phone what the plan in docs/design/mobile-app.md counts on: installing, Face ID, a lock the
 * server enforces, notifications, the microphone, and an answer that goes on while the app is away.
 * Listens on this machine only; `tailscale serve` gives it an https address. See README.md here.
 */
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";
import * as webpush from "web-push";

const PORT = Number(process.env.PORT || 8787);
const LOCK_AFTER_MS = 15_000;
const WORDS = 160;
const WORD_MS = 250;
const here = new URL("./", import.meta.url);
const dataDir = process.env.DATA_DIR ? new URL(`file://${process.env.DATA_DIR}/`) : new URL("data/", here);
mkdirSync(dataDir, { recursive: true });
const dataFile = new URL("data.json", dataDir);

let data;
try {
  data = JSON.parse(readFileSync(dataFile, "utf8"));
} catch {
  data = { vapid: webpush.generateVAPIDKeys(), sessions: {}, passkeys: [], results: {} };
}
const save = () => writeFileSync(dataFile, JSON.stringify(data, null, 2), { mode: 0o600 });
save();
// The contact push services ask for: the project's website, never this machine's name.
webpush.setVapidDetails("https://gleamsuite.cloud", data.vapid.publicKey, data.vapid.privateKey);

const runs = new Map();
const watching = new Map();
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const id = () => randomBytes(18).toString("base64url");
const stamp = () => new Date().toLocaleTimeString();

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function push(session, payload) {
  if (!session.push) throw new Refused(400, "This device has no notifications yet");
  const n = (session.pushes = (session.pushes ?? 0) + 1);
  const res = await webpush.sendNotification(session.push, JSON.stringify({ ...payload, n, sent: Date.now() }), { TTL: 600, urgency: "high", topic: "answer" });
  console.log(`${stamp()}  notification ${n} handed to ${new URL(session.push.endpoint).host}: ${res.statusCode}`);
}
const later = (what) => what.catch((err) => console.log(`${stamp()}  notification failed: ${err.statusCode ?? ""} ${err.message} ${err.body ?? ""}`));

const locked = (s) => s.passkey && Date.now() - s.lastUse > LOCK_AFTER_MS;
const isLooking = (s) => Date.now() - (s.lastUse ?? 0) < 4000;

const routes = {
  "GET /api/start": ({ s, fresh }) => ({ newVisitor: fresh, publicKey: data.vapid.publicKey, hasPasskey: s.passkey ?? false, anyPasskey: data.passkeys.length > 0, hasPush: !!s.push, results: data.results[s.id] ?? {} }),

  /** Real use of the page. Once locked, being used no longer counts: only a passkey opens it. */
  "POST /api/use": ({ s }) => {
    if (locked(s)) throw new Refused(423, "Locked");
    s.lastUse = Date.now();
    return {};
  },
  "GET /api/secret": ({ s }) => {
    if (locked(s)) throw new Refused(423, "Locked");
    return { secret: "This text only comes out when the app is unlocked." };
  },

  "POST /api/passkey/new": async ({ s, host }) => {
    const options = await generateRegistrationOptions({
      rpName: "GleamSuite phone test", rpID: host, userName: "phone-test", userID: Buffer.from(s.id),
      attestationType: "none", authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    s.challenge = { value: options.challenge, until: Date.now() + 120_000 };
    return options;
  },
  "POST /api/passkey/save": async ({ s, host, origin, body }) => {
    const { verified, registrationInfo } = await verifyRegistrationResponse({ response: body, expectedChallenge: take(s), expectedOrigin: origin, expectedRPID: host, requireUserVerification: true });
    if (!verified) throw new Refused(400, "The passkey could not be checked");
    const { credential, credentialDeviceType } = registrationInfo;
    data.passkeys.push({ id: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"), counter: credential.counter, transports: credential.transports });
    s.passkey = true;
    s.lastUse = Date.now();
    save();
    return { synced: credentialDeviceType === "multiDevice" };
  },
  "POST /api/passkey/ask": async ({ s, host }) => {
    const options = await generateAuthenticationOptions({ rpID: host, userVerification: "required" });
    s.challenge = { value: options.challenge, until: Date.now() + 120_000 };
    return options;
  },
  "POST /api/passkey/check": async ({ s, host, origin, body }) => {
    const key = data.passkeys.find((k) => k.id === body.id);
    if (!key) throw new Refused(400, "This passkey is not known here");
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: body, expectedChallenge: take(s), expectedOrigin: origin, expectedRPID: host, requireUserVerification: true,
      credential: { ...key, publicKey: new Uint8Array(Buffer.from(key.publicKey, "base64url")) },
    });
    if (!verified) throw new Refused(400, "That did not match");
    key.counter = authenticationInfo.newCounter;
    s.passkey = true;
    s.lastUse = Date.now();
    save();
    return {};
  },

  "POST /api/push/on": ({ s, body }) => {
    const url = new URL(String(body.endpoint));
    if (url.protocol !== "https:" || url.port || !PUSH_HOSTS.some((h) => h.test(url.hostname))) throw new Refused(400, `Not a known push service: ${url.hostname}`);
    s.push = { endpoint: url.href, keys: { p256dh: String(body.keys.p256dh), auth: String(body.keys.auth) } };
    save();
    return { service: url.hostname };
  },
  "POST /api/push/send": ({ s, body }) => {
    if (!s.push) throw new Refused(400, "Turn notifications on first");
    const seconds = Math.min(60, Math.max(0, Number(body.seconds) || 0));
    setTimeout(() => later(push(s, { kind: String(body.kind ?? "test").slice(0, 20), text: "This is a test" })), seconds * 1000);
    return { seconds };
  },

  /** An "answer" that is written whether or not anyone is watching. */
  "POST /api/run": ({ s }) => {
    const run = { id: id(), owner: s.id, n: 0, done: false };
    runs.set(run.id, run);
    const timer = setInterval(() => {
      run.n++;
      run.done = run.n >= WORDS;
      for (const send of watching.get(run.id) ?? []) send(run.n);
      if (!run.done) return;
      clearInterval(timer);
      console.log(`${stamp()}  answer finished, ${isLooking(s) ? "app is open: no notification" : "app is away"}`);
      if (s.push && !isLooking(s)) later(push(s, { kind: "answer", text: "Your answer is ready", run: run.id }));
    }, WORD_MS);
    return { id: run.id, words: WORDS };
  },

  /** How many bytes of sound arrived. They are thrown away at once. */
  "POST /api/sound": ({ size }) => ({ size }),

  "POST /api/result": ({ s, body }) => {
    const all = (data.results[s.id] ??= {});
    all[String(body.name).slice(0, 40)] = body.value;
    save();
    console.log(`${stamp()}  ${body.name}: ${JSON.stringify(body.value)}`);
    return {};
  },
};

/** A challenge works once, for two minutes. */
function take(s) {
  const c = s.challenge;
  s.challenge = null;
  if (!c || c.until < Date.now()) throw new Refused(400, "That took too long. Try again.");
  return c.value;
}

function events(req, res, s, url) {
  const run = runs.get(url.searchParams.get("id"));
  if (!run || run.owner !== s.id) throw new Refused(404, "No such answer");
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no" });
  const send = (n) => res.write(`data: ${n}\n\n`);
  // Everything missed first, then live.
  for (let n = Number(url.searchParams.get("after") || 0) + 1; n <= run.n; n++) send(n);
  const set = watching.get(run.id) ?? new Set();
  watching.set(run.id, set.add(send));
  req.on("close", () => set.delete(send));
}

const umd = new URL("node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js", here);
const files = {
  "/": ["public/index.html", "text/html; charset=utf-8"],
  "/sw.js": ["public/sw.js", "text/javascript"],
  "/app.js": ["public/app.js", "text/javascript"],
  "/manifest.webmanifest": ["public/manifest.webmanifest", "application/manifest+json"],
  "/icon-180.png": ["public/icon-180.png", "image/png"],
  "/icon-512.png": ["public/icon-512.png", "image/png"],
  "/webauthn.js": [umd, "text/javascript"],
};

async function read(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 2_000_000) throw new Refused(413, "Too large");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  res.setHeader("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src blob:; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  const json = (status, value) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(value));
  };
  try {
    const file = req.method === "GET" && files[url.pathname];
    if (file) {
      res.writeHead(200, { "content-type": file[1], "cache-control": "no-cache" });
      return res.end(readFileSync(new URL(file[0], here)));
    }
    if (!url.pathname.startsWith("/api/")) throw new Refused(404, "Not here");
    const name = String(req.headers["x-forwarded-host"] || req.headers.host);
    const host = name.replace(/:\d+$/, "");
    const origin = `${host === "localhost" ? "http" : "https"}://${name}`;
    if (req.method === "POST" && req.headers.origin !== origin) throw new Refused(403, `Asked from ${req.headers.origin}, expected ${origin}`);
    let key = /(?:^|; )pt=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    const fresh = !key || !data.sessions[key];
    if (fresh) {
      key = id();
      data.sessions[key] = { id: id(), lastUse: Date.now() };
      save();
      res.setHeader("set-cookie", `pt=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${host === "localhost" ? "" : "; Secure"}`);
    }
    const s = data.sessions[key];
    if (req.method === "GET" && url.pathname === "/api/events") return events(req, res, s, url);
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) throw new Refused(404, "Not here");
    const raw = req.method === "POST" ? await read(req) : Buffer.alloc(0);
    const body = req.headers["content-type"] === "application/json" && raw.length ? JSON.parse(raw.toString()) : {};
    json(200, await route({ s, fresh, host, origin, body, size: raw.length }));
  } catch (err) {
    if (!(err instanceof Refused)) console.log(`${stamp()}  ${req.method} ${url.pathname}: ${err.message}`);
    if (res.headersSent) res.end();
    else json(err.status ?? 400, { error: err.message });
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Phone test on http://localhost:${PORT}\nNow give it an https address:  tailscale serve --bg --https=8443 ${PORT}\n`));
