// Records the website's demo clips: GleamSuite driven in a real browser, with the demo model and search standing in
// for a real model and SearXNG. See README.md here for how to run it.
//
//   node record.mjs --theme dark            all clips in the dark look
//   node record.mjs --theme light --only doc,sheet
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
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
  light: { theme: { preset: "ocean" }, wallpaper: { kind: "preset", preset: "aurora" } },
};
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
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", "fps=30,scale=1920:-2:flags=lanczos", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24", "-preset", "slow", "-movflags", "+faststart", "-an", mp4]);
  // The poster is the clip's last frame, shown before the clip plays and to anyone who turned motion off.
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", frames.at(-1).file, "-vf", "scale=1920:-2:flags=lanczos", "-quality", "82", path.join(OUT, `${name}-${THEME}.webp`)]);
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

async function must(res) {
  const r = await res;
  if (!r.ok()) throw new Error(`${r.url()}: ${r.status()} ${await r.text()}`);
  return r.json();
}

async function person(browser, admin, clip) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: THEME });
  await ctx.addInitScript(CURSOR);
  const req = ctx.request;
  const email = `sam-${clip}-${THEME}-${run}@demo.local`;
  await must(admin.request.post(`${BASE}/api/users`, { data: { name: "Sam Rivera", email, password: PASSWORD } }));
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
    await ready(page, "/search", "text=What do you want to know?");
    await record(page, "research", async () => {
      await a.click(page.getByPlaceholder(/Ask anything/));
      await a.type("What should a beginner grow in a raised bed?");
      await a.wait(300);
      await a.press("Enter");
      await page.getByText("Square foot gardening", { exact: false }).last().waitFor({ timeout: 60_000 });
      await a.wait(2600);
      await a.click(page.getByPlaceholder(/Ask a follow-up/));
      await a.type("Save this as a document");
      await a.press("Enter");
      await review(page, a);
      await a.wait(1200);
      await a.click(page.getByRole("button", { name: /^Open Raised bed starter guide/ }));
      await page.waitForURL(/\/docs\//);
      await a.wait(3500);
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
};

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
    await a.click(page.getByPlaceholder(/Say what to change/));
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

const browser = await chromium.launch();
try {
  const admin = await workspace(browser);
  for (const [clip, act] of Object.entries(CLIPS)) {
    if (ONLY?.length && !ONLY.includes(clip)) continue;
    console.log(`${clip} (${THEME})`);
    const who = await person(browser, admin, clip);
    try {
      await act(who);
    } finally {
      await who.ctx.close();
    }
  }
} finally {
  await browser.close();
}
