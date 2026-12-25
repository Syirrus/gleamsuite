/* global self, caches, clients, Response */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  const p = e.data?.json() ?? {};
  e.waitUntil(
    (async () => {
      // Noted on the phone, so it also counts when this machine cannot be reached.
      const log = await caches.open("arrived");
      await log.put(`/arrived/${p.n}`, new Response(JSON.stringify({ ...p, arrived: Date.now() })));
      await self.registration.showNotification("GleamSuite test", { body: p.text ?? "Something arrived", tag: "answer", icon: "/icon-180.png", data: p });
    })(),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const p = e.notification.data ?? {};
  e.waitUntil(
    (async () => {
      const log = await caches.open("arrived");
      await log.put("/tapped", new Response(JSON.stringify({ kind: p.kind, run: p.run, at: Date.now() })));
      const [open] = await clients.matchAll({ type: "window", includeUncontrolled: true });
      if (!open) return clients.openWindow("/?tapped=1");
      await open.focus();
      open.postMessage("tapped");
    })(),
  );
});
