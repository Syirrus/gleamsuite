import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* The service worker of the phone app, run as a browser would, with a network and windows of our own. */
const code = readFileSync(new URL("../../../apps/web/public/app-worker.js", import.meta.url), "utf8");
const HOME = "https://office.example";

function worker(fetch: () => Promise<Response>, windows: { url: string; visibilityState?: string }[] = []) {
  const on: Record<string, (e: any) => void> = {};
  const opened: string[] = [];
  const said: unknown[] = [];
  const clients = {
    matchAll: async () => windows.map((w) => ({ ...w, postMessage: (m: unknown) => said.push(m), focus: async () => {} })),
    openWindow: async (url: string) => void opened.push(url), claim: async () => {},
  };
  const self = { addEventListener: (name: string, fn: (e: any) => void) => (on[name] = fn), location: { origin: HOME }, clients, registration: {}, skipWaiting: () => {} };
  vm.runInNewContext(code, { self, fetch, caches: {}, navigator: {}, Response, URL, Promise, Date, setTimeout, clearTimeout });
  return {
    opened, said,
    open: (path: string) => new Promise<Response>((done) => on.fetch!({ request: { method: "GET", mode: "navigate", url: HOME + path }, respondWith: (r: Promise<Response>) => void r.then(done) })),
    tap: async (url: string) => {
      let work: Promise<unknown> = Promise.resolve();
      on.notificationclick!({ notification: { close: () => {}, data: { url } }, waitUntil: (p: Promise<unknown>) => (work = p) });
      await work;
    },
    hear: (data: object) => {
      const back: unknown[] = [];
      on.message!({ data, source: { postMessage: (m: unknown) => back.push(m) } });
      return back;
    },
  };
}

describe("a page of the phone app", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const never = () => new Promise<Response>(() => {});

  it("comes as the server sends it", async () => {
    expect(await (await worker(async () => new Response("the app")).open("/m")).text()).toBe("the app");
  });

  it("is never blank for long when no answer comes, and a slow one gets its time after that", async () => {
    let answer = never;
    const w = worker(() => answer());
    const first = w.open("/m/sys-admin/1");
    await vi.advanceTimersByTimeAsync(3_500);
    const page = await (await first).text();
    expect((await first).headers.get("cache-control")).toBe("no-store");
    expect(page).toContain("Connecting");
    expect(page).not.toContain('lang="en" data-away');
    answer = () => new Promise((done) => setTimeout(() => done(new Response("the app")), 10_000));
    const next = w.open("/m/sys-admin/1");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await (await next).text()).toBe("the app");
  });

  it("says at once that there is no connection", async () => {
    expect(await (await worker(() => Promise.reject(new TypeError("Failed"))).open("/m")).text()).toContain('lang="en" data-away');
  });
});

describe("a tap on a notification", () => {
  const to = "/m/sys-admin/1";
  it("opens the app where it leads, and tells it again when the phone opened another page", async () => {
    const w = worker(async () => new Response());
    expect(w.hear({ here: true })).toEqual([]);
    await w.tap(HOME + to);
    expect(w.opened).toEqual([HOME + to]);
    expect(w.hear({ here: true })).toEqual([{ go: to }]);
    w.hear({ went: to });
    expect(w.hear({ here: true })).toEqual([]);
  });
  it("goes to the app that is open, and never to another site", async () => {
    const w = worker(async () => new Response(), [{ url: `${HOME}/drive`, visibilityState: "visible" }, { url: `${HOME}/m` }]);
    await w.tap(HOME + to);
    expect([w.opened, w.said]).toEqual([[], [{ go: to }]]);
    const none = worker(async () => new Response());
    await none.tap("https://elsewhere.example/m/x");
    expect(none.opened).toEqual([`${HOME}/m/x`]);
  });
  it("is forgotten after a minute", async () => {
    vi.useFakeTimers();
    const w = worker(async () => new Response());
    await w.tap(HOME + to);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(w.hear({ here: true })).toEqual([]);
    vi.useRealTimers();
  });
});
