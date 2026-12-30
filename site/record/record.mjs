// Records the website's demo clips: GleamSuite driven in a real browser, with the demo model and search standing in
// for a real model and SearXNG. See README.md here for how to run it.
//
//   node record.mjs --theme dark            all clips in the dark look
//   node record.mjs --theme light --only doc,sheet
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const sharp = createRequire(import.meta.url)("sharp");
const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const BASE = process.env.BASE || "http://localhost:3000";
const THEME = arg("theme", "dark");
const ONLY = arg("only", "")?.split(",").filter(Boolean);
const OUT = path.resolve(arg("out", path.join(here, "..", "media")));
const MODEL_URL = process.env.DEMO_MODEL_URL || "http://127.0.0.1:9921/v1";
const SEARCH_URL = process.env.DEMO_SEARCH_URL || "http://127.0.0.1:9922";

/** The two looks: each clip is recorded in both, and the website shows the one that matches its own. */
const LOOKS = {
  dark: { theme: { preset: "plum" }, wallpaper: { kind: "preset", preset: "midnight" } },
  light: { theme: { preset: "ocean" }, wallpaper: { kind: "none" } },
};
/** The picture the look clip puts behind the files. */
const PHOTO = path.join(here, "photos", THEME === "dark" ? "clouds.jpg" : "field.jpg");
/**
 * What is said in the speak clip. A computer voice speaks it into the browser's microphone, and a real speech service
 * writes it down, so the words arrive as they do for anyone. The clip has no sound.
 */
const SPOKEN = `Okay, so, um, I want to write about why every town needs a community garden. The first thing is food. Fresh vegetables cost a lot, and, uh, one raised bed can give a family salad all summer. But honestly, the food isn't even the main thing. It's the people. At our garden I met neighbors I'd lived next to for ten years and never talked to. So yeah, if your town has an empty lot, start small. Three beds, no wait, four beds, a hose, and a sign that says everyone is welcome.`;
const look = LOOKS[THEME];
if (!look) throw new Error(`--theme is dark or light, not ${THEME}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASSWORD = "demo-password-123";
const run = Date.now().toString(36);

// ---- The pointer: headless Chrome draws none, so the page gets one that follows the mouse and shows clicks. ----
const CURSOR = `
addEventListener("DOMContentLoaded", () => {
  const c = document.createElement("div");
  c.id = "demo-cursor";
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3l14 8-6.5 1.5L9 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, { position: "fixed", left: "-40px", top: "-40px", zIndex: 2147483647, pointerEvents: "none", transform: "translate(-4px,-3px)", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))" });
  document.documentElement.appendChild(c);
  addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
  addEventListener("mousedown", (e) => {
    const r = document.createElement("div");
    Object.assign(r.style, { position: "fixed", left: e.clientX - 18 + "px", top: e.clientY - 18 + "px", width: "36px", height: "36px", borderRadius: "50%", border: "3px solid rgba(255,255,255,.9)", boxShadow: "0 0 0 2px rgba(0,0,0,.25)", zIndex: 2147483646, pointerEvents: "none", transition: "transform .45s ease-out, opacity .45s ease-out" });
    document.documentElement.appendChild(r);
    requestAnimationFrame(() => { r.style.transform = "scale(1.6)"; r.style.opacity = "0"; });
    setTimeout(() => r.remove(), 500);
  }, true);
});`;

/** Clips in which everything moves: they stay clear with less, and load twice as fast. */
const BUSY = new Set(["build", "music"]);

// ---- Recording: Chrome's screencast at full sharpness, put together at an even frame rate by ffmpeg. ----
async function record(page, name, act) {
  const cdp = await page.context().newCDPSession(page);
  const dir = mkdtempSync(path.join(tmpdir(), `clip-${name}-`));
  const frames = [];
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const file = path.join(dir, `${String(frames.length).padStart(5, "0")}.jpg`);
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, at: metadata.timestamp });
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 2560, maxHeight: 1600, everyNthFrame: 1 });
  await sleep(300);
  try {
    await act();
  } catch (err) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: path.join(OUT, `failed-${name}-${THEME}.png`) }).catch(() => {});
    throw err;
  }
  await sleep(1200);
  await cdp.send("Page.stopScreencast");
  const end = Date.now() / 1000;
  // Each frame lasts until the next; the screencast only sends a frame when something changed.
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1).file}'\n`;
  writeFileSync(path.join(dir, "list.txt"), list);
  mkdirSync(OUT, { recursive: true });
  const mp4 = path.join(OUT, `${name}-${THEME}.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", "fps=30,scale=1920:-2:flags=lanczos", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", BUSY.has(name) ? "29" : "24", "-preset", "slow", "-movflags", "+faststart", "-an", mp4]);
  // The poster is the clip's last frame, shown before the clip plays and to anyone who turned motion off.
  await sharp(frames.at(-1).file).resize(1920).webp({ quality: 82 }).toFile(path.join(OUT, `${name}-${THEME}.webp`));
  rmSync(dir, { recursive: true, force: true });
  console.log(`  ${path.relative(process.cwd(), mp4)}  ${frames.length} frames`);
}

// ---- Acting like a person: the pointer travels, typing has a rhythm. ----
function actor(page) {
  let at = { x: 640, y: 400 };
  const moveTo = async (target) => {
    const loc = typeof target === "string" ? page.locator(target) : target;
    await loc.waitFor({ state: "visible", timeout: 60_000 });
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const dist = Math.hypot(to.x - at.x, to.y - at.y);
    await page.mouse.move(to.x, to.y, { steps: Math.max(8, Math.round(dist / 18)) });
    at = to;
  };
  return {
    moveTo,
    click: async (target) => {
      await moveTo(target);
      await sleep(180);
      await page.mouse.down();
      await sleep(60);
      await page.mouse.up();
      await sleep(350);
    },
    type: async (text) => {
      for (const ch of text) {
        await page.keyboard.type(ch);
        await sleep(ch === " " ? 70 : 32 + Math.random() * 30);
      }
    },
    press: (key) => page.keyboard.press(key),
    /** Scrolls with the wheel, as a person would, until the target is well in view. */
    scrollTo: async (target) => {
      await target.waitFor({ state: "attached", timeout: 60_000 });
      const height = page.viewportSize().height;
      for (let i = 0; i < 60; i++) {
        const b = await target.boundingBox();
        if (b && b.y > 80 && b.y + b.height < height - 80) break;
        await page.mouse.wheel(0, b && b.y <= 80 ? -100 : 100);
        await sleep(30);
      }
      await sleep(300);
    },
    wait: sleep,
  };
}

// ---- Setting up: a workspace that uses the demo model, and one fresh person per clip. ----
async function workspace(browser) {
  const ctx = await browser.newContext();
  const req = ctx.request;
  let r = await req.post(`${BASE}/api/auth/register`, { data: { name: "Demo Admin", email: "admin@demo.local", password: PASSWORD } });
  if (!r.ok()) r = await req.post(`${BASE}/api/auth/login`, { data: { email: "admin@demo.local", password: PASSWORD } });
  if (!r.ok()) throw new Error(`Could not sign in as the demo admin: ${await r.text()}`);
  if (!(await r.json()).user.isAdmin) throw new Error("Record against a new, empty GleamSuite: the demo admin must be its first account.");
  await must(req.put(`${BASE}/api/settings/ai`, { data: { provider: "custom", model: "local-model", baseUrl: MODEL_URL } }));
  await must(req.put(`${BASE}/api/settings/ai/web`, { data: { url: SEARCH_URL, enabled: true } }));
  return ctx;
}

/** Switches an addon on, for this person. */
async function mayUse(admin, req, addon) {
  const { user } = await must(req.get(`${BASE}/api/auth/me`));
  await must(admin.request.put(`${BASE}/api/addons/${addon}`, { data: { on: true, who: "chosen", people: [user.id] } }));
}

async function must(res) {
  const r = await res;
  if (!r.ok()) throw new Error(`${r.url()}: ${r.status()} ${await r.text()}`);
  return r.json();
}

async function person(browser, admin, clip) {
  // Clips that move all over the screen are taken at the size they are shown, so no frame is missed.
  // The effects are in the letters, so that one is also closer.
  const [viewport, deviceScaleFactor] = clip === "effects" ? [{ width: 1184, height: 740 }, 1920 / 1184] : [{ width: 1280, height: 800 }, clip === "speak" || clip === "music" ? 1.5 : 2];
  const ctx = await browser.newContext({ viewport, deviceScaleFactor, colorScheme: THEME });
  await ctx.addInitScript(CURSOR);
  const req = ctx.request;
  // The look clip opens the account menu, which shows the address, so that one reads like a person's; recorded again
  // on the same server, it falls back to one made unique.
  let email = clip === "look" ? (THEME === "dark" ? "sam@example.org" : "sam.rivera@example.org") : `sam-${clip}-${THEME}-${run}@demo.local`;
  const made = await admin.request.post(`${BASE}/api/users`, { data: { name: "Sam Rivera", email, password: PASSWORD } });
  if (!made.ok()) {
    email = `sam.${THEME}.${run}@example.org`;
    await must(admin.request.post(`${BASE}/api/users`, { data: { name: "Sam Rivera", email, password: PASSWORD } }));
  }
  await must(req.post(`${BASE}/api/auth/login`, { data: { email, password: PASSWORD } }));
  await must(req.patch(`${BASE}/api/auth/me`, { data: look }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("  page error:", e.message));
  return { ctx, page, req };
}

/** Opens a page and lets it settle, before recording starts, so a clip never opens on a loading screen. */
async function ready(page, url, visible) {
  await page.goto(`${BASE}${url}`);
  await page.locator(visible).first().waitFor({ timeout: 60_000 });
  await sleep(1200);
}

// ---- The clips. ----
const CLIPS = {
  async research({ page }) {
    const a = actor(page);
    await ready(page, "/search", ".rs-dock textarea");
    await record(page, "research", async () => {
      await a.wait(700);
      await a.click(page.getByPlaceholder(/Ask anything/));
      await a.type("What should a beginner grow in a raised bed?");
      await a.wait(300);
      await a.press("Enter");
      await page.getByText("suit a spring bed", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(2200);
      // The quick answer becomes research, and goes on from there.
      await a.click(page.getByRole("button", { name: "Research this" }));
      await a.wait(900);
      await a.click(page.getByRole("button", { name: "Look further into it" }));
      await page.getByText("may not raise the harvest", { exact: false }).last().waitFor({ timeout: 90_000 });
      await a.wait(900);
      // The answer, with its sources beside it.
      await a.moveTo(page.getByText("The sources agree on the main points", { exact: false }).last());
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 60);
        await a.wait(40);
      }
      await a.wait(3600);
    });
  },

  async check({ ctx, page }) {
    await topics(ctx, ["How do I plan a raised bed for spring?"], "fun for children");
    const a = actor(page);
    await ready(page, "/search", "text=Your topics");
    await record(page, "check", async () => {
      await a.wait(700);
      await a.click(page.getByRole("region", { name: "Your topics" }).getByText("How do I plan a raised bed", { exact: false }).first());
      await page.getByText("fun for children", { exact: false }).last().waitFor({ timeout: 30_000 });
      await a.wait(1600);
      await a.click(page.getByRole("button", { name: /^Check the facts/ }).last());
      const check = page.locator("dialog[open]");
      await check.getByRole("progressbar").waitFor({ timeout: 30_000 });
      await a.wait(2600);
      // The wrong figure, put right with what the source says.
      await a.click(check.getByRole("button", { name: /^Sentence 3,/ }));
      await a.wait(2400);
      await a.click(check.getByRole("button", { name: "Add a correction" }).last());
      await a.click(check.getByRole("textbox").first());
      await a.type("Radishes mature in 3 to 4 weeks.");
      await a.wait(500);
      await a.click(check.getByRole("button", { name: "Save and check more" }).last());
      await a.wait(1100);
      // A still of the check for the page, on the sentence that was put right.
      await a.click(check.getByRole("button", { name: /^Sentence 3,/ }));
      await a.wait(1200);
      const still = await check.screenshot();
      await sharp(still).resize(1600).webp({ quality: 84 }).toFile(path.join(OUT, `check-still-${THEME}.webp`));
      for (let i = 0; i < 6 && !(await check.getByText(/All \d+ done/).count()); i++) {
        await a.click(check.getByRole("button", { name: "Next" }));
        await a.wait(1100);
        await a.click(check.getByRole("button", { name: "It is right" }).last());
        await a.wait(900);
      }
      await a.wait(900);
      await a.click(check.getByRole("button", { name: "Rewrite the answer" }).first());
      await page.getByText("3 to 4 weeks after sowing", { exact: false }).last().waitFor({ timeout: 60_000 });
      await page.getByText("fun for children", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(3200);
    });
  },

  async build({ page }) {
    const a = actor(page);
    await ready(page, "/search", "textarea");
    const box = page.locator(".rs-dock textarea");
    const version = (n) => page.locator(".code-pane header", { hasText: `Version ${n}` }).waitFor({ timeout: 60_000 });
    // The game, played with the mouse: from one flower that glows to the next.
    const play = async (seconds) => {
      const frame = page.locator(".code-frame").last();
      const f = await frame.boundingBox();
      const x = (v) => f.x + f.width * v;
      const y = (v) => f.y + f.height * v;
      await page.mouse.move(x(0.5), y(0.45), { steps: 24 });
      await a.wait(700);
      await page.mouse.down();
      await page.mouse.up();
      const until = Date.now() + seconds * 1000;
      for (let t = 0; Date.now() < until; t += 0.035) {
        // Along the height the flowers have, there and back.
        await page.mouse.move(x(0.5 + 0.44 * Math.sin(t * 1.5)), y(0.68 + 0.1 * Math.sin(t * 5.3)));
        await a.wait(16);
      }
    };
    await record(page, "build", async () => {
      await a.wait(500);
      await a.click(box);
      await a.type("Make a game where a bee collects pollen in a garden");
      await a.wait(250);
      await a.press("Enter");
      await version(1);
      await page.locator(".code-frame").last().waitFor({ timeout: 30_000 });
      await a.wait(1500);
      await play(5);
      await a.click(box);
      await a.type("Make it night, with fireflies");
      await a.press("Enter");
      await version(2);
      await a.wait(1600);
      await play(6);
    });
  },

  async servers({ page, req, admin }) {
    await mayUse(admin, req, "sys-admin");
    // Sys:Admin works on the server only. The other clips do not count on that.
    await must(admin.request.put(`${BASE}/api/settings/ai/mode`, { data: { serverRuns: true } }));
    const at = `${BASE}/api/addons/sys-admin/servers`;
    const { server } = await must(req.post(at, { data: { name: "garden-shop" } }));
    const { fingerprint } = await must(req.post(`${at}/${server.id}/connect`, { data: { host: "127.0.0.1", port: Number(process.env.DEMO_SERVER_PORT || 9923), user: "sam" } }));
    await must(req.post(`${at}/${server.id}/confirm`, { data: { fingerprint, password: PASSWORD } }));
    const a = actor(page);
    await ready(page, "/sys-admin", "text=garden-shop");
    await record(page, "servers", async () => {
      await a.wait(700);
      await a.click(page.locator("textarea").last());
      await a.type("Why is the shop so slow since Monday?");
      await a.wait(250);
      await a.press("Enter");
      const run = page.getByRole("form", { name: "A command waits for your yes" });
      await run.waitFor({ timeout: 60_000 });
      await a.wait(2600);
      await a.click(run.getByRole("button", { name: /^Run/ }).last());
      await page.getByText("Once a month is enough", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(3600);
    });
    await must(admin.request.put(`${BASE}/api/settings/ai/mode`, { data: { serverRuns: false } }));
  },

  async music({ page, req, admin }) {
    await mayUse(admin, req, "music");
    for (let i = 0; i < 60 && (await must(req.get(`${BASE}/api/addons/music/albums`))).total !== 8; i++) await sleep(500);
    // Listened to beforehand, so the light knows the song from its first beat.
    const { songs } = await must(req.get(`${BASE}/api/addons/music/search?q=Lantern%20Season`));
    for (let i = 0; i < 60 && (await req.get(`${BASE}/api/addons/music/songs/${songs[0].id}/light`)).status() !== 200; i++) await sleep(1000);
    const a = actor(page);
    await ready(page, "/music", "text=Lantern Season");
    await record(page, "music", async () => {
      await a.wait(900);
      await a.click(page.getByRole("button", { name: /Lantern Season/ }).first());
      await a.wait(1300);
      await a.click(page.getByRole("button", { name: "Play", exact: true }).first());
      await a.wait(1200);
      await a.click(page.getByRole("button", { name: /Open the player/ }).last());
      await a.wait(1100);
      await a.click(page.getByRole("button", { name: "Words of the song" }));
      await a.wait(4200);
      // The light: it moves with what is playing.
      await a.click(page.getByRole("button", { name: "What you see" }));
      await a.wait(700);
      await a.click(page.getByRole("radio", { name: "Tunnel" }));
      await a.wait(150);
      await page.mouse.move(1210, 690, { steps: 14 });
      await page.mouse.down();
      await page.mouse.up();
      await a.wait(9000);
    });
  },

  async doc({ page }) {
    await newFile(page, "doc", "Document", "Garden plan", "Write a one-page plan for our community garden: goals, a planting calendar and a tools checklist");
  },

  async sheet({ page }) {
    await newFile(page, "sheet", "Spreadsheet", "Garden budget", "Make a budget for four raised beds, with totals and a chart");
  },

  async slides({ page }) {
    await newFile(page, "slides", "Presentation", "Volunteer kickoff", "Make a kickoff deck for our volunteers", async (a) => {
      // A look at the title slide and the two-column one.
      const slides = page.getByRole("complementary", { name: "Slides" });
      await a.click(slides.getByLabel(/^Slide 1\b/).first());
      await a.wait(1600);
      await a.click(slides.getByLabel(/^Slide 3\b/).first());
    });
  },

  async speak({ page, req }) {
    const { file } = await must(req.post(`${BASE}/api/files`, { data: { name: "Why every town needs a garden", kind: "doc" } }));
    const a = actor(page);
    await ready(page, `/docs/${file.id}`, ".ProseMirror");
    const text = page.locator(".ProseMirror").first();
    // Closer, so the words can be read in a small window too.
    await page.getByLabel("Zoom", { exact: true }).selectOption("125");
    await text.click({ position: { x: 200, y: 20 } });
    await page.mouse.wheel(0, -2000);
    await sleep(600);
    await record(page, "speak", async () => {
      await a.wait(500);
      await a.click(page.getByRole("button", { name: "Dictate", exact: true }));
      await a.click(page.getByRole("button", { name: "Ramble", exact: true }));
      await page.mouse.move(1120, 640, { steps: 20 });
      await text.getByText(/everyone is welcome/i).waitFor({ timeout: 60_000 });
      await a.wait(700);
      await a.click(page.getByRole("button", { name: "Finish dictating" }).last());
      await page.mouse.move(1120, 640, { steps: 14 });
      await text.getByText(/^Every town needs a community garden/).waitFor({ timeout: 30_000 });
      await a.wait(3200);
    });
  },

  async draw({ page, req }) {
    const { file } = await must(req.post(`${BASE}/api/files`, { data: { name: "Open day", kind: "slides" } }));
    const a = actor(page);
    await ready(page, `/slides/${file.id}`, "[aria-label='AI assistant']");
    // The slide the drawing goes on, made before the recording starts.
    await page.getByRole("button", { name: "AI assistant" }).click();
    const box = page.getByPlaceholder(/Ask for a change|Say what to change/);
    await box.fill("Set up the open day slide");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: /^Apply \d/ }).click({ timeout: 60_000 });
    await sleep(1500);
    await page.getByRole("complementary", { name: "Slides" }).getByLabel(/^Slide 1\b/).first().click();
    await page.keyboard.press("Delete");
    await sleep(1500);
    for (const job of (await must(req.get(`${BASE}/api/ai/jobs`))).jobs) await req.delete(`${BASE}/api/ai/jobs/${job.id}`);
    await ready(page, `/slides/${file.id}`, "[aria-label='AI assistant']");
    if (!(await page.getByPlaceholder(/Ask for a change|Say what to change/).isVisible())) await page.getByRole("button", { name: "AI assistant" }).click();
    await sleep(900);
    await record(page, "draw", async () => {
      await a.wait(400);
      await a.click(page.getByPlaceholder(/Ask for a change|Say what to change/));
      await a.type("Draw an orange cat watering a sunflower, on the right");
      await a.press("Enter");
      await review(page, a);
      await a.wait(1600);
      await a.click(page.getByPlaceholder(/Say what|follow-up|Ask/).last());
      await a.type("Make the cat grey");
      await a.press("Enter");
      await review(page, a);
      await a.wait(2800);
    });
  },

  async effects({ page }) {
    const a = actor(page);
    await ready(page, "/settings/appearance", "text=Text effect");
    const pick = (name) => page.locator("label").filter({ hasText: new RegExp(`^${name}$`) });
    await page.locator("#answer-effect-heading").evaluate((el) => {
      el.style.scrollMarginTop = "90px";
      el.scrollIntoView({ block: "start" });
    });
    await sleep(800);
    await record(page, "effects", async () => {
      await a.wait(400);
      for (const name of ["Slot machine", "Rain", "Assemble", "Fire"]) {
        await a.click(pick(name));
        await a.wait(3000);
      }
      // And in a real answer, with the effect chosen last.
      await a.click(page.getByRole("link", { name: "Re:Search" }).first());
      await a.click(page.getByPlaceholder(/Ask anything/));
      await a.type("Which plants attract bees?");
      await a.press("Enter");
      await page.mouse.move(1130, 420, { steps: 16 });
      await page.getByText("will crop better", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(2600);
    });
  },

  async organize({ page, req }) {
    const messy = [
      ["garden notes FINAL (2)", "doc"],
      ["budget v3 copy", "sheet"],
      ["kickoff deck draft", "slides"],
      ["Copy of seed list", "doc"],
      ["tax stuff 2026", "sheet"],
      ["pasta recipe!!", "doc"],
    ];
    for (const [name, kind] of messy) await must(req.post(`${BASE}/api/files`, { data: { name, kind } }));
    const a = actor(page);
    await ready(page, "/drive", "text=pasta recipe!!");
    await record(page, "organize", async () => {
      await a.wait(600);
      await a.click(page.getByRole("button", { name: "Assistant", exact: true }));
      await a.wait(500);
      await a.click(page.getByPlaceholder(/Say what|Ask/).last());
      await a.type("Sort my files into folders and give them clear names");
      await a.press("Enter");
      await review(page, a);
      await a.wait(1500);
      await a.click(page.getByRole("button", { name: /Close/ }).last());
      await a.wait(900);
      await a.moveTo(page.getByText("Community garden", { exact: true }));
      await page.mouse.dblclick(...Object.values(await center(page.getByText("Community garden", { exact: true }))));
      await page.getByText("Garden budget", { exact: true }).waitFor();
      await a.wait(2600);
    });
  },

  async attach({ ctx, page, req }) {
    await seed(ctx, req);
    const a = actor(page);
    await ready(page, "/search", ".rs-dock textarea");
    await record(page, "attach", async () => {
      await a.click(page.getByPlaceholder(/Ask anything/));
      await a.type("Are the costs in @Gar");
      const offer = page.getByRole("listbox", { name: "Files to attach" }).getByText("Garden budget", { exact: true });
      await offer.waitFor();
      await a.wait(700);
      await a.click(offer);
      await a.type("in line with current prices?");
      await a.wait(400);
      await a.press("Enter");
      await page.getByText("worth keeping", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(1500);
      // The whole answer, down to its last line.
      await a.moveTo(page.getByText("Two lines are worth a second look", { exact: false }).last());
      for (let i = 0; i < 8; i++) {
        await page.mouse.wheel(0, 90);
        await a.wait(50);
      }
      await a.wait(3500);
    });
  },

  async translate({ ctx, page, req }) {
    const { plan } = await seed(ctx, req);
    const a = actor(page);
    await ready(page, `/docs/${plan}`, "text=Planting calendar");
    await record(page, "translate", async () => {
      await a.wait(600);
      await a.click(page.getByRole("button", { name: "AI assistant" }));
      await a.click(page.getByPlaceholder(/Ask for a change|Say what to change/));
      await a.type("Translate this into Spanish as a new document");
      await a.press("Enter");
      await review(page, a);
      await page.getByText("Calendario de siembra").first().waitFor({ timeout: 60_000 });
      await a.wait(2500);
      // Both languages stay linked: the menu lists the original beside the translation.
      await a.click(page.getByTitle("Other languages of this document"));
      await a.wait(2800);
      await a.press("Escape");
      await a.wait(1200);
    });
  },

  async across({ ctx, page, req }) {
    const { folder } = await seed(ctx, req);
    const a = actor(page);
    await ready(page, `/drive/folders/${folder}`, "text=Garden budget");
    await record(page, "across", async () => {
      await a.wait(600);
      await a.click(page.getByRole("button", { name: "Assistant", exact: true }));
      await a.wait(500);
      await a.click(page.getByPlaceholder(/Say what|Ask/).last());
      await a.type("Read the plan and the budget, then write a one-page summary for the town council and a volunteer sign-up sheet");
      await a.press("Enter");
      await review(page, a);
      await a.wait(1500);
      await a.click(page.getByRole("button", { name: /Close/ }).last());
      await a.wait(900);
      const summary = page.getByTitle("Council summary", { exact: true });
      await a.moveTo(summary);
      await page.mouse.dblclick(...Object.values(await center(summary)));
      await page.getByText("What it costs").first().waitFor();
      await a.wait(3500);
    });
  },

  /** Three stills of the app on a phone, side by side on the website: an answer coming in, a document, a spreadsheet. */
  async phone({ ctx, admin }) {
    await must(admin.request.put(`${BASE}/api/settings/ai/mode`, { data: { serverRuns: true } }));
    await must(admin.request.put(`${BASE}/api/settings/app`, { data: { on: true } }));
    const { deviceScaleFactor: _, ...device } = devices["iPhone 14"];
    const small = await ctx.browser().newContext({ ...device, viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, colorScheme: THEME, baseURL: BASE, storageState: await ctx.storageState() });
    try {
      const page = await small.newPage();
      const take = async (name) => {
        mkdirSync(OUT, { recursive: true });
        await sharp(await page.screenshot()).webp({ quality: 86 }).toFile(path.join(OUT, `phone-${name}-${THEME}.webp`));
        console.log(`  phone-${name}-${THEME}.webp`);
      };
      const send = async (text) => {
        await page.locator(".app-box textarea").last().fill(text);
        await page.getByRole("button", { name: "Send", exact: true }).last().tap();
      };
      for (const [name, kind, file, text] of [
        ["doc", "doc", "Garden plan", "Write a one-page plan for our community garden this spring"],
        ["sheet", "sheet", "Garden budget", "Make a budget for four raised beds, with a total and a chart"],
      ]) {
        const made = await must(small.request.post("/api/files", { data: { kind, name: file } }));
        await page.goto(`/m/file/${made.file.id}`);
        await page.getByPlaceholder("Ask for a change").waitFor();
        await sleep(900);
        await send(text);
        const yes = page.getByRole("button", { name: /^Make (this|\d+) change/ });
        await yes.waitFor({ timeout: 25_000 }).catch(async (err) => {
          await take(`failed-${name}`);
          throw err;
        });
        await sleep(600);
        await yes.tap();
        await sleep(2600);
        await take(name);
      }
      await page.goto("/m");
      await page.locator(".app-box textarea").waitFor();
      await sleep(900);
      await page.locator(".app-opts").tap();
      await sleep(700);
      await page.getByText("Web search", { exact: true }).tap();
      await sleep(300);
      await page.keyboard.press("Escape");
      await sleep(700);
      await send("What should a beginner grow in a raised bed?");
      // In the middle of the answer, with the counter where the message box was.
      await page.getByText("within a month", { exact: false }).last().waitFor({ timeout: 30_000 });
      await page.locator(".gs-place[data-counting]").waitFor({ timeout: 5000 });
      await take("chat");
    } finally {
      await small.close();
    }
  },

  async look({ page, req }) {
    for (const [name, kind] of [["Community garden", "folder"], ["Personal", "folder"], ["Garden budget", "sheet"], ["Kickoff deck", "slides"], ["Seed list", "doc"]]) {
      await must(req.post(`${BASE}/api/files`, { data: { name, kind } }));
    }
    const a = actor(page);
    page.on("filechooser", (chooser) => chooser.setFiles(PHOTO));
    await ready(page, "/settings/appearance", "text=Wallpaper");
    await record(page, "look", async () => {
      await a.wait(500);
      // A few colours, ending on the one the clip started with.
      for (const name of THEME === "dark" ? ["Slate", "Ocean", "Plum"] : ["Slate", "Plum", "Ocean"]) {
        await a.click(page.getByRole("button", { name, exact: true }));
        await a.wait(1100);
      }
      // A photo behind the files: sharp first, then softened.
      await a.scrollTo(page.getByRole("slider", { name: /^Blur/ }));
      await a.click(page.getByRole("button", { name: "Your picture", exact: true }));
      await page.getByText("Wallpaper set").first().waitFor({ timeout: 30_000 });
      await a.wait(1000);
      const slider = page.getByRole("slider", { name: /^Blur/ });
      await a.moveTo(slider);
      const box = await slider.boundingBox();
      const x = (v) => box.x + 8 + ((box.width - 16) * v) / 40;
      const y = box.y + box.height / 2;
      await page.mouse.move(x(18), y, { steps: 6 });
      await page.mouse.down();
      await page.mouse.move(x(3), y, { steps: 18 });
      await a.wait(900);
      await page.mouse.move(x(26), y, { steps: 30 });
      await page.mouse.up();
      await a.wait(1200);
      await a.click(page.getByRole("link", { name: "My Drive" }).first());
      await page.waitForURL(/\/drive/);
      await a.wait(2200);
      // Light or dark, from the menu under the initials, and back.
      const [other, own] = THEME === "dark" ? ["Light", "Dark"] : ["Dark", "Light"];
      for (const mode of [other, own]) {
        await a.click(page.getByRole("button", { name: "Account menu" }));
        await a.wait(600);
        await a.click(page.getByRole("menuitem", { name: new RegExp(`^${mode} theme`) }));
        await a.wait(2600);
      }
    });
  },
};

/**
 * Makes the garden plan and budget the way a person would, with the Drive assistant, in a tab that is not recorded.
 * The finished task is removed afterwards, so the clip's Tasks list starts empty.
 */
async function seed(ctx, req) {
  const page = await ctx.newPage();
  await ready(page, "/drive", "text=Nothing here yet");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  await page.getByPlaceholder(/Say what|Ask/).last().fill("Set up the demo files");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /^Apply \d/ }).click({ timeout: 60_000 });
  const find = async (q, kind) => (await must(req.get(`${BASE}/api/files?q=${encodeURIComponent(q)}&kind=${kind}`))).files.find((f) => f.name === q)?.id;
  let ids = {};
  for (let i = 0; i < 60 && !(ids.plan && ids.budget); i++) {
    await sleep(500);
    ids = { folder: await find("Community garden", "folder"), plan: await find("Community garden plan", "doc"), budget: await find("Garden budget", "sheet") };
  }
  if (!ids.plan || !ids.budget) throw new Error("The demo files were not made");
  await sleep(800);
  await page.close();
  for (const job of (await must(req.get(`${BASE}/api/ai/jobs`))).jobs) await req.delete(`${BASE}/api/ai/jobs/${job.id}`);
  return ids;
}

/** Research that is there already, asked in a tab that is not recorded. The tasks are removed afterwards. */
async function topics(ctx, questions, last) {
  const page = await ctx.newPage();
  for (const q of questions) {
    await ready(page, "/search", ".rs-dock textarea");
    await page.getByRole("button", { name: "Research", exact: true }).click();
    await page.getByPlaceholder(/Ask anything/).fill(q);
    await page.keyboard.press("Enter");
    await page.getByText(last, { exact: false }).last().waitFor({ timeout: 90_000 });
    // Until it is saved: the topic is listed then.
    await sleep(3000);
  }
  await page.getByRole("button", { name: "Back to your topics" }).click();
  await page.getByRole("region", { name: "Your topics" }).getByText(questions.at(-1).replace("?", ""), { exact: false }).first().waitFor({ timeout: 30_000 });
  await page.close();
  for (const job of (await must(ctx.request.get(`${BASE}/api/ai/jobs`))).jobs) await ctx.request.delete(`${BASE}/api/ai/jobs/${job.id}`);
}

/** From Drive: New, a name, and the file's own assistant fills it. */
async function newFile(page, clip, kind, name, ask, after) {
  const a = actor(page);
  await ready(page, "/drive", "text=Nothing here yet");
  await record(page, clip, async () => {
    await a.wait(500);
    await a.click(page.getByRole("button", { name: "New", exact: true }));
    await a.click(page.getByRole("menuitem", { name: new RegExp(kind) }).first());
    await page.getByRole("textbox").last().waitFor();
    await page.keyboard.press("ControlOrMeta+a");
    await a.type(name);
    await a.click(page.getByRole("button", { name: "Create", exact: true }));
    await page.waitForURL(/\/(docs|sheets|slides)\//);
    await a.wait(1500);
    await a.click(page.getByRole("button", { name: "AI assistant" }));
    await a.click(page.getByPlaceholder(/Ask for a change|Say what to change/));
    await a.type(ask);
    await a.press("Enter");
    await review(page, a);
    await a.wait(1200);
    await a.click(page.getByRole("button", { name: "Close assistant" }).or(page.getByRole("button", { name: /^Close/ })).last());
    await a.wait(600);
    // The last frames show the file from its top.
    await a.moveTo(page.locator("main, [role=main], body").first());
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -250);
      await a.wait(40);
    }
    if (after) await after(a);
    await a.wait(2400);
  });
}

async function center(loc) {
  const b = await loc.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Lets the proposed changes be read for a moment, then applies them. */
async function review(page, a) {
  const apply = page.getByRole("button", { name: /^Apply \d/ });
  await apply.waitFor({ timeout: 60_000 });
  await a.wait(700);
  await a.moveTo(apply);
  await a.wait(900);
  await a.click(apply);
}

/** The voice for the speak clip: a recording of your own (WAV) in DEMO_VOICE, or on a Mac one of its computer voices. */
function voice() {
  if (process.env.DEMO_VOICE) return process.env.DEMO_VOICE;
  const dir = mkdtempSync(path.join(tmpdir(), "demo-voice-"));
  const [aiff, wav] = [path.join(dir, "voice.aiff"), path.join(dir, "voice.wav")];
  try {
    execFileSync("say", ["-v", "Samantha", "-r", "230", "-o", aiff, SPOKEN]);
    // A moment of quiet first, for the click on Ramble.
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", aiff, "-af", "adelay=900,apad=pad_dur=30", "-ar", "48000", "-ac", "1", wav]);
  } catch {
    return null;
  }
  return existsSync(wav) ? wav : null;
}

const wanted = (clip) => !ONLY?.length || ONLY.includes(clip);
const spoken = wanted("speak") ? voice() : null;
const browser = await chromium.launch({
  // Another Chromium than the one this Playwright would download.
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  // The light of the music clip needs WebGL, here without a graphics card.
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", ...(spoken ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${spoken}%noloop`] : [])],
});
const failed = [];
try {
  const admin = await workspace(browser);
  for (const [clip, act] of Object.entries(CLIPS)) {
    if (!wanted(clip)) continue;
    if (clip === "speak" && !(spoken && process.env.STT_BASE_URL)) {
      console.log("speak: left out. It needs STT_BASE_URL and, away from a Mac, a recording in DEMO_VOICE.");
      continue;
    }
    console.log(`${clip} (${THEME})`);
    const who = { ...(await person(browser, admin, clip)), admin };
    try {
      await act(who);
    } catch (err) {
      // The others can still be recorded.
      failed.push(clip);
      console.log(`  not recorded: ${err.message.split("\n").slice(0, 4).join(" ")}`);
    } finally {
      await who.ctx.close();
    }
  }
} finally {
  await browser.close();
}
if (failed.length) {
  console.log(`Not recorded: ${failed.join(", ")}`);
  process.exitCode = 1;
}
