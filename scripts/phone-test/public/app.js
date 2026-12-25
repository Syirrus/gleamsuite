/* global document, window, navigator, Notification, atob, caches, fetch, EventSource, MediaRecorder, Blob, URL, setTimeout, setInterval, performance, matchMedia, SimpleWebAuthnBrowser */
const $ = (s, root = document) => root.querySelector(s);
const wait = (ms) => new Promise((f) => setTimeout(f, ms));
const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let results = {};

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": body instanceof Blob ? "application/octet-stream" : "application/json" }, body: body instanceof Blob ? body : JSON.stringify(body) });
  const value = await res.json();
  if (!res.ok) throw Object.assign(new Error(value.error), { status: res.status });
  return value;
}
const say = (name, text) => ($(`#s-${name} output`).textContent = text);
function mark(name, value) {
  const box = $(`#s-${name}`);
  if (!box || value === undefined) return;
  box.dataset.state = value.ok ? "ok" : "bad";
  $("i", box).textContent = value.ok ? "✓" : "!";
  say(name, Object.entries(value).filter(([k]) => k !== "ok").map(([k, v]) => `${k}: ${v === true ? "yes" : v === false ? "no" : v}`).join("\n"));
}
async function result(name, value) {
  results[name] = value;
  mark(name, value);
  await api("result", { name, value }).catch(() => {});
}
const seconds = (ms) => Math.round(ms / 100) / 10;

/* ---------- being used, being away, being locked ---------- */

let away = 0;
let lockTest = false;
const back = [];
const use = () => document.visibilityState === "visible" && api("use", {}).catch((err) => err.status === 423 && showLock());
setInterval(use, 2500);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") return void (away = Date.now());
  const gone = away ? Date.now() - away : 0;
  away = 0;
  for (const f of back) f(gone);
  void use();
  void notes();
});

let lockShown = 0;
async function showLock() {
  if (!$("#lock").hidden) return;
  $("#lock").hidden = false;
  lockShown = Date.now();
  // Whether Face ID may open by itself, without a tap first.
  await unlock(true);
}
let unlocking = false;
async function unlock(alone) {
  if (unlocking) return;
  unlocking = true;
  try {
    const refused = await api("secret").then(() => false, (err) => err.status === 423);
    const options = await api("passkey/ask", {});
    await api("passkey/check", await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options }));
    const { secret } = await api("secret");
    $("#lock").hidden = true;
    if (lockTest || refused) await result("lock", { ok: refused && !!secret, "server refused while locked": refused, "Face ID opened by itself": alone, "seconds to unlock": seconds(Date.now() - lockShown) });
    lockTest = false;
  } catch (err) {
    $("#lock output").textContent = alone ? "" : err.message;
    if (alone) void api("result", { name: "lock, by itself", value: `${err.name}: ${err.message}` }).catch(() => {});
  } finally {
    unlocking = false;
  }
}

/* ---------- notifications ---------- */

async function arrived() {
  const log = await caches.open("arrived");
  const all = [];
  for (const key of await log.keys()) if (key.url.includes("/arrived/")) all.push(await (await log.match(key)).json());
  const tap = await log.match("/tapped");
  return { all: all.sort((a, b) => a.sent - b.sent), tapped: tap ? await tap.json() : null };
}
async function notes() {
  if (!("caches" in window)) return;
  const { all, tapped } = await arrived();
  const last = (kind) => all.filter((a) => a.kind === kind).at(-1);
  for (const [name, kind] of [["push", "test"], ["offnet", "offnet"]]) {
    const n = last(kind);
    if (!n) continue;
    const value = { ok: true, "seconds on the way": seconds(n.arrived - n.sent), "opened by tapping it": tapped?.kind === kind || results[name]?.["opened by tapping it"] === true };
    if (JSON.stringify(value) !== JSON.stringify(results[name])) await result(name, value);
  }
}
async function allowPush() {
  if (!("PushManager" in window)) throw new Error(apple && !installed ? "On iPhone this only works from the home screen. Do step 1 first." : "This browser has no push notifications.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error(`Notifications are ${permission}.`);
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  return api("push/on", sub.toJSON());
}

/* ---------- the answer ---------- */

let answer = null;
function watch() {
  const a = answer;
  a.source?.close();
  const from = performance.now();
  let first = true;
  a.source = new EventSource(`/api/events?id=${a.id}&after=${a.last}`);
  a.source.onmessage = (e) => {
    const n = Number(e.data);
    if (first && a.away) a.catchUp = seconds(performance.now() - from);
    first = false;
    if (n <= a.last) return void a.twice++;
    if (n !== a.last + 1) a.missing += n - a.last - 1;
    a.last = n;
    say("answer", `Word ${n} of ${a.words}`);
    if (n < a.words) return;
    a.source.close();
    void finish(a);
  };
  // The browser's own retry would ask from the old place: start again from the last word seen.
  a.source.onerror = () => {
    a.source.close();
    if (a.last < a.words && document.visibilityState === "visible") setTimeout(() => answer === a && watch(), 500);
  };
}
async function finish(a) {
  await wait(300);
  const { all, tapped } = await arrived();
  const note = all.find((n) => n.run === a.id);
  await result("answer", {
    ok: a.missing === 0 && a.away >= 5000, "words missing": a.missing, "words twice": a.twice, "seconds away": seconds(a.away), "app was closed meanwhile": !!a.restored,
    "seconds to catch up": a.catchUp ?? "-", "notification arrived": !!note, "opened by tapping it": tapped?.run === a.id, ...(a.away < 5000 ? { note: "Leave the app sooner to test this" } : {}),
  });
  window.localStorage.removeItem("answer");
}
const keep = () => answer && answer.last < answer.words && window.localStorage.setItem("answer", JSON.stringify({ id: answer.id, words: answer.words, last: answer.last, missing: answer.missing, twice: answer.twice, away: answer.away, left: Date.now() }));
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && keep());
back.push((gone) => {
  if (!answer || answer.last >= answer.words) return;
  answer.away += gone;
  watch();
});

/* ---------- the microphone ---------- */

let mic = null;
async function listen() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
  const part = { stream, recorder, pieces: [] };
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return;
    part.pieces.push(e.data);
    api("sound", new Blob([e.data])).then((r) => (mic.sent += r.size), () => mic.lost++);
  };
  stream.getTracks()[0].onended = () => mic.events.push("ended");
  stream.getTracks()[0].onmute = () => mic.events.push("muted");
  recorder.start(1000);
  mic.parts.push(part);
}
back.push(async () => {
  if (!mic?.on) return;
  await wait(400);
  const { stream, recorder, pieces } = mic.parts.at(-1);
  const track = stream.getTracks()[0];
  mic.kept = pieces.length;
  mic.after = `${recorder.state}, microphone ${track.readyState}${track.muted ? " and muted" : ""}`;
  if (recorder.state === "recording" && track.readyState === "live" && !track.muted) return;
  try {
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
    await listen();
    mic.again = "yes";
  } catch (err) {
    mic.again = err.name;
  }
});

/* ---------- buttons ---------- */

const act = {
  async passkey() {
    const options = await api("passkey/new", {});
    const saved = await api("passkey/save", await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options }));
    await result("passkey", { ok: true, "made with": apple ? "iPhone" : "this device", "synced to your other devices": saved.synced });
  },
  async signin() {
    const options = await api("passkey/ask", {});
    await api("passkey/check", await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options }));
    await result("passkey", { ok: true, "signed in with an earlier one": true, installed });
  },
  async lock() {
    const { hasPasskey } = await api("start");
    if (!hasPasskey) throw new Error("Do step 2 first.");
    lockTest = true;
    say("lock", "Now go to your home screen for 20 seconds.");
  },
  unlock: () => unlock(false),
  async push() {
    const { service } = await allowPush();
    await api("push/send", { seconds: 10, kind: "test" });
    say("push", `Sent through ${service} in 10 seconds. Lock your phone now.`);
  },
  async offnet() {
    await allowPush();
    await api("push/send", { seconds: 20, kind: "offnet" });
    say("offnet", "Coming in 20 seconds. Turn Tailscale off now.");
  },
  async answer() {
    const run = await api("run", {});
    answer = { ...run, last: 0, missing: 0, twice: 0, away: 0 };
    watch();
  },
  async mic(button) {
    if (!mic?.on) {
      if (!navigator.mediaDevices) throw new Error("No microphone here: the address is not secure.");
      mic = { on: false, parts: [], sent: 0, lost: 0, events: [] };
      await listen();
      mic.on = true;
      button.textContent = "Stop";
      return void say("mic", "Recording. Talk, leave for 5 seconds, come back, talk, then stop.");
    }
    mic.on = false;
    button.textContent = "Start recording";
    const { recorder, stream, pieces } = mic.parts.at(-1);
    if (recorder.state !== "inactive") {
      const done = new Promise((f) => (recorder.onstop = f));
      recorder.stop();
      await done;
    }
    stream.getTracks().forEach((t) => t.stop());
    await wait(500);
    const player = $("#s-mic audio");
    player.src = URL.createObjectURL(new Blob(pieces, { type: recorder.mimeType }));
    player.hidden = false;
    $("#s-mic .two").hidden = false;
    mic.value = { format: recorder.mimeType, "pieces sent while talking": mic.parts.reduce((n, p) => n + p.pieces.length, 0), "bytes received": mic.sent, "pieces lost": mic.lost, "kept from before leaving": mic.kept ?? "did not leave", "after coming back": mic.after ?? "-", "started again by itself": mic.again ?? "not needed", events: mic.events.join(", ") || "none" };
    say("mic", "Play it. Do you hear yourself?");
  },
  heard: () => result("mic", { ok: true, ...mic.value }),
  silent: () => result("mic", { ok: false, ...mic.value }),
  async copy() {
    const text = JSON.stringify({ results, installed, screen: `${window.innerWidth}x${window.innerHeight}`, browser: navigator.userAgent }, null, 1);
    say("done", text);
    await navigator.clipboard.writeText(text);
    $("#s-done button").textContent = "Copied";
  },
};
document.addEventListener("click", async (e) => {
  const button = e.target.closest("[data-do]");
  if (!button) return;
  const name = button.dataset.do;
  const box = button.closest("section")?.id.slice(2);
  button.disabled = true;
  try {
    await act[name](button);
  } catch (err) {
    if (box) await result(box, { ok: false, problem: `${err.name}: ${err.message}` });
  } finally {
    button.disabled = false;
  }
});

/* ---------- start ---------- */

let publicKey = "";
let prompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  prompt = e;
  $("#install").hidden = installed;
});
$("#install").onclick = async () => {
  await prompt.prompt();
  await result("install", { ok: true, "asked by a button": true, answer: (await prompt.userChoice).outcome });
};

async function start() {
  $("#how").textContent = installed ? "You opened it from the home screen." : apple ? "In Safari, tap Share, then Add to Home Screen. Open “Gleam test” from your home screen and go on there." : "Tap Install, or choose Install app in the browser’s menu. Then open it from your home screen.";
  if ("serviceWorker" in navigator) {
    await navigator.serviceWorker.register("/sw.js");
    navigator.serviceWorker.addEventListener("message", () => void notes());
  }
  const now = await api("start");
  publicKey = now.publicKey;
  results = now.results;
  for (const [name, value] of Object.entries(results)) mark(name, value);
  if (installed && !results.install?.["opened from the home screen"]) await result("install", { ...results.install, ok: true, "opened from the home screen": true, "sign-in shared with the browser": !now.newVisitor });
  else if (apple && !installed) for (const s of document.querySelectorAll("section:not(#s-install)")) s.dataset.off = "";
  await use();
  // The phone may have closed the app while it was away.
  const left = JSON.parse(window.localStorage.getItem("answer") ?? "null");
  if (left) {
    answer = { ...left, away: left.away + Date.now() - left.left, restored: true };
    watch();
  }
  await notes();
}
start().catch((err) => ($("#intro").textContent = `This did not start: ${err.message}`));
