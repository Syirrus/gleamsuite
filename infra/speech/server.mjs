// Turns speech into text with whisper.cpp, for the microphone in GleamSuite.
// POST /v1/audio/transcriptions with the recording as the form field "file", as OpenAI's service of that name takes it.
// The answer is {"text": "…"}. A recording is kept only while it is being read. What was said is never logged.
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as wait } from "node:timers/promises";

const MAX_BYTES = 26 * 1024 * 1024;
const RATE = 16_000;
/** Even soft speech into a laptop peaks well above this (-50 dB). */
const QUIET = 104;
const ENGINE = "http://127.0.0.1:8081";
/** The engine reads in windows of 30 seconds, or 1500 steps. A sentence needs only as many as it lasts, and a few more. */
const [STEPS, STEPS_PER_SECOND, STEPS_MORE] = [1500, 50, 128];
/** Nobody dictates this long without a pause; more would only keep the others waiting. */
const LONGEST_SECONDS = 600;
/** More than this many threads makes it slower, not faster. */
const THREADS = Number(process.env.SPEECH_THREADS) || Math.min(8, os.availableParallelism());

// The engine keeps the model loaded, so each request only takes the reading itself. Without it this service is of no
// use: it stops too, and Docker starts both again.
const engine = spawn(
  "./whisper/whisper-server",
  ["-m", process.env.SPEECH_MODEL || "model.bin", "-l", "auto", "-t", String(THREADS), "--host", "127.0.0.1", "--port", "8081"],
  { stdio: ["ignore", "ignore", process.env.SPEECH_DEBUG ? "inherit" : "ignore"], env: { ...process.env, LD_LIBRARY_PATH: "/app/whisper" } },
);
engine.on("error", (err) => stop(`The speech engine did not start: ${err.message}`));
engine.on("exit", (code, signal) => stop(`The speech engine stopped (${signal ?? code})`));

function stop(why) {
  console.error(why);
  process.exit(1);
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    engine.removeAllListeners("exit");
    engine.kill();
    process.exit(0);
  });

let warm = false;
const engineReady = () => fetch(`${ENGINE}/health`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);

/** The recording as plain samples, whatever format the browser recorded in. */
async function samples(recording) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "speech-"));
  try {
    const file = path.join(dir, "in");
    await writeFile(file, recording, { mode: 0o600 });
    const args = ["-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", file, "-vn", "-t", String(LONGEST_SECONDS), "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"];
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
    const ended = new Promise((resolve, reject) => child.on("error", reject).on("close", resolve));
    const parts = [];
    for await (const part of child.stdout) parts.push(part);
    if ((await ended) !== 0) throw Object.assign(new Error("Not a recording that can be read"), { status: 400 });
    return Buffer.concat(parts);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function wav(pcm) {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return new Blob([head, pcm], { type: "audio/wav" });
}

/** What the engine hears in these samples. */
async function ask(pcm, signal) {
  const form = new FormData();
  form.append("file", wav(pcm), "speech.wav");
  form.append("response_format", "json");
  form.append("audio_ctx", String(Math.min(STEPS, Math.ceil((pcm.length / 2 / RATE) * STEPS_PER_SECOND) + STEPS_MORE)));
  const res = await fetch(`${ENGINE}/inference`, { method: "POST", body: form, signal: AbortSignal.any([signal, AbortSignal.timeout(110_000)]) });
  const data = await res.json();
  if (!res.ok || typeof data.text !== "string") throw new Error(`the engine answered ${res.status}`);
  return data.text;
}

async function read(recording, signal) {
  const pcm = await samples(recording);
  // The model makes up a word when it hears nothing, so a recording without any sound is not given to it.
  let loudest = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(i)));
  if (loudest < QUIET) return "";
  // Silence and noises come back as notes such as [BLANK_AUDIO] or (music).
  return (await ask(pcm, signal)).replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MAX_BYTES) throw Object.assign(new Error("The recording is too long"), { status: 413 });
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// One recording at a time: each uses all of the processor, so two at once would only make both late.
let line = Promise.resolve();

http
  .createServer(async (req, res) => {
    const answer = (status, data) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    try {
      if (req.method === "GET" && req.url === "/health") return answer(warm && (await engineReady()) ? 200 : 503, {});
      if (req.method !== "POST" || req.url !== "/v1/audio/transcriptions") return answer(404, { error: "Not found" });
      const form = await new Response(await body(req), { headers: { "content-type": req.headers["content-type"] ?? "" } }).formData().catch(() => null);
      const file = form?.get("file");
      if (!(file instanceof Blob) || !file.size) return answer(400, { error: "No recording" });
      const recording = Buffer.from(await file.arrayBuffer());
      // Nobody waits for it any more when its turn comes: leave it out.
      const turn = line.then(() => (gone.signal.aborted ? "" : read(recording, gone.signal)));
      line = turn.catch(() => {});
      answer(200, { text: await turn });
    } catch (err) {
      if (gone.signal.aborted) return;
      console.error(`A recording could not be read: ${err.message}`);
      answer(err.status ?? 500, { error: err.status ? err.message : "The recording could not be read" });
    }
  })
  .listen(8080, "0.0.0.0", async () => {
    while (!(await engineReady())) await wait(250);
    // The first reading is by far the slowest, so it is done before anyone waits for it.
    await ask(Buffer.alloc(RATE * 2), new AbortController().signal).catch(() => {});
    warm = true;
    console.log(`Ready to listen, with ${THREADS} threads`);
  });
