/* global self, caches, fetch, navigator, Response, URL, setTimeout, clearTimeout */
/*
 * The service worker of the app on the phone. It keeps the app's own code, whose addresses change with every version,
 * and nothing else: no page, no chat, no file and no answer of the server is ever stored on the phone. And it shows
 * the notifications that the server sends.
 */
const CODE = "gleamsuite-code-1";
/** More than two versions of the app. The oldest go first. */
const MOST = 400;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith("gleamsuite-code-") && name !== CODE) await caches.delete(name);
      await self.clients.claim();
    })(),
  ),
);

async function code(request) {
  const cache = await caches.open(CODE);
  const kept = await cache.match(request);
  if (kept) return kept;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    await cache.put(request, res.clone());
    const all = await cache.keys();
    if (all.length > MOST) await Promise.all(all.slice(0, all.length - MOST).map((old) => cache.delete(old)));
  }
  return res;
}

/*
 * A page that gets no answer would stay blank for a minute and more: on a phone that just woke up, the network it is
 * reached over may not be there yet, or the old connection has died. So after a moment this takes its place, asks by
 * itself, and makes room as soon as there is an answer.
 */
const waiting = (away) => `<!doctype html><html lang="en"${away ? " data-away" : ""}><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Connecting</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;justify-items:center;gap:14px;min-height:100dvh;margin:0;padding:32px;box-sizing:border-box;text-align:center;font:17px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}i{width:26px;height:26px;margin-bottom:4px;border:2.5px solid;border-right-color:transparent;border-radius:50%;opacity:.55;animation:t .9s linear infinite}@keyframes t{to{transform:rotate(1turn)}}@media (prefers-reduced-motion:reduce){i{animation-duration:4s}}h1{margin:0;font-size:26px;letter-spacing:-.02em}p{max-width:32ch;margin:0;opacity:.75}button{margin-top:10px;padding:13px 28px;border:0;border-radius:26px;background:CanvasText;color:Canvas;font:inherit;font-weight:600}.a,[data-away] .w{display:none}[data-away] .a{display:block}</style>
<i aria-hidden="true"></i><h1 role="status"><span class="w">Connecting</span><span class="a">No connection yet</span></h1><p class="a">Your GleamSuite does not answer. If you reach it over a private network such as Tailscale, check that it is on. This page goes on trying.</p><button class="a" type="button">Try again</button>
<script>
const root = document.documentElement;
let line = null, timer = 0;
const ask = async () => {
  clearTimeout(timer);
  line?.abort();
  const mine = (line = new AbortController());
  const late = setTimeout(() => mine.abort(), 5000);
  try {
    await fetch("/m/app.webmanifest", { cache: "no-store", signal: mine.signal });
    location.reload();
  } catch {
    if (mine !== line) return;
    timer = setTimeout(ask, 1000);
  } finally {
    clearTimeout(late);
  }
};
setTimeout(() => (root.dataset.away = ""), 8000);
document.querySelector("button").onclick = ask;
document.addEventListener("visibilitychange", () => document.hidden || ask());
addEventListener("online", ask);
ask();
</script></html>`;
/** So long a page may take. Once there was an answer after a wait, a slow one gets its time. */
const [SOON_MS, SLOW_MS] = [3_500, 25_000];
let waitedAt = 0;
async function page(request) {
  let timer;
  const late = new Promise((done) => (timer = setTimeout(done, Date.now() - waitedAt < 60_000 ? SLOW_MS : SOON_MS)));
  const res = await Promise.race([fetch(request).catch(() => null), late]);
  clearTimeout(timer);
  waitedAt = res ? 0 : Date.now();
  return res || new Response(waiting(res === null), { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) return e.respondWith(code(request).catch(() => fetch(request)));
  if (request.mode === "navigate") e.respondWith(page(request));
});

/** A page of GleamSuite, whatever the message says. */
const own = (path) => (typeof path === "string" && /^\/(?!\/)/.test(path) ? new URL(path, self.location.origin).href : new URL("/m", self.location.origin).href);

self.addEventListener("push", (e) => {
  let news = {};
  try {
    news = e.data.json();
  } catch {
    // Something came that cannot be read. A phone takes the permission away from apps that then show nothing.
  }
  const shown = self.registration.showNotification(news.title || "GleamSuite", {
    body: news.body || "",
    // A new one about the same chat takes the place of the last one, and is heard all the same.
    tag: news.about || "news",
    renotify: true,
    icon: "/m/icon/192",
    data: { url: own(news.url) },
  });
  const count = news.count > 0 && navigator.setAppBadge ? navigator.setAppBadge(news.count).catch(() => {}) : null;
  e.waitUntil(Promise.all([shown, count]));
});

/**
 * Where the last tap leads. An iPhone may open the app at its first page instead, or wake it too late to hear of it,
 * so the app asks once it runs, and says when it got there.
 */
let tapped = null;
self.addEventListener("message", (e) => {
  if (e.data?.went) tapped = null;
  else if (e.data?.here && tapped && Date.now() - tapped.at < 60_000) e.source?.postMessage({ go: tapped.go });
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { pathname, search } = new URL(e.notification.data?.url || "/m", self.location.origin);
  const url = own(pathname + search);
  tapped = { go: pathname + search, at: Date.now() };
  e.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // The app itself, before a tab with a document in it.
      const page = open.find((c) => new URL(c.url).pathname.startsWith("/m")) ?? open.find((c) => c.visibilityState === "visible");
      if (!page) return self.clients.openWindow(url);
      page.postMessage({ go: pathname + search });
      return page.focus().catch(() => self.clients.openWindow(url));
    })(),
  );
});
