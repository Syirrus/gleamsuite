/* global self, caches, fetch, navigator, Response, URL */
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

const AWAY = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>No connection</title>
<style>:root{color-scheme:light dark}body{display:grid;place-content:center;gap:14px;min-height:100dvh;margin:0;padding:32px;box-sizing:border-box;text-align:center;font:17px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}h1{margin:0;font-size:26px;letter-spacing:-.02em}p{max-width:32ch;margin:0 auto;opacity:.75}a{justify-self:center;margin-top:10px;padding:13px 28px;border-radius:26px;background:CanvasText;color:Canvas;text-decoration:none;font-weight:600}</style>
<h1>No connection</h1><p>Your GleamSuite did not answer. If you reach it over a private network such as Tailscale, check that it is on.</p><a href="">Try again</a></html>`;

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) return e.respondWith(code(request).catch(() => fetch(request)));
  if (request.mode === "navigate") e.respondWith(fetch(request).catch(() => new Response(AWAY, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })));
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

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { pathname, search } = new URL(e.notification.data?.url || "/m", self.location.origin);
  const url = own(pathname + search);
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
