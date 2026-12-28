import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Commands } from "../src/command.ts";
import { lastLines, Live, wholeOutput } from "../src/live.ts";
import { Undos } from "../src/safe.ts";
import { Servers } from "../src/servers.ts";
import { call } from "../src/tools.ts";
import { Vault } from "../src/vault.ts";
import { type FakeServer, fakeServer } from "./fake-server.ts";

const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

describe("the whole output", () => {
  it("is what a terminal would show at the end", () => {
    expect(wholeOutput("\u001b[32mok\u001b[0m\n\n  indented\n10%\r55%\r100%\ndone")).toEqual({ text: "ok\n\n  indented\n100%\ndone", cut: false });
    expect(wholeOutput("")).toEqual({ text: "", cut: false });
    expect(wholeOutput("a\r\nb\r\n")).toEqual({ text: "a\nb", cut: false });
  });

  it("has no passwords or keys in it, also where a line was written over", () => {
    const key = `-----BEGIN OPENSSH PRIVATE KEY-----\n${"b3BlbnNzaC1rZXktdjEAAAAA\n".repeat(6)}-----END OPENSSH PRIVATE KEY-----`;
    const { text } = wholeOutput(`DB_PASSWORD=hunter2hunter2\nbefore\n${key}\nafter\nAPI_TOKEN=abcdef0123456789abcdef\rok\n`);
    expect(text).not.toMatch(/hunter2|b3Blbn|abcdef0123/);
    expect(text).toMatch(/before\n.*private key.*\nafter/);
  });

  it("keeps the end of very much, as whole lines", () => {
    const { text, cut } = wholeOutput(Array.from({ length: 40_000 }, (_, i) => `line ${i}`).join("\n"));
    expect(cut).toBe(true);
    expect(text.length).toBeLessThanOrEqual(100_000);
    expect(text).toMatch(/^line \d+\n/);
    expect(text.endsWith("line 39999")).toBe(true);
  });
});

describe("the last lines", () => {
  const of = (text: string, secret: string | null = null) => lastLines(text, secret);
  it("are whole ones only", () => {
    expect(of("one\ntwo\nthr")).toEqual(["one", "two"]);
    expect(of("one")).toEqual([]);
    expect(of("DB_PASSWORD=hun")).toEqual([]);
    expect(of(Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join(""))).toHaveLength(12);
    expect(of(`${"x".repeat(5_000)}\n`)[0]).toHaveLength(301);
  });

  it("show the newest of a line that is written over", () => {
    expect(of("get\n10%\r20%\r30%\r4")).toEqual(["get", "30%"]);
    expect(of("get\n10%\r100%\ndone\r\n")).toEqual(["get", "100%", "done"]);
    expect(of("\u001b[32mgreen\u001b[0m\n\u001b[2K10%\r\u001b[2K20%\r")).toEqual(["green", "20%"]);
  });

  it("hold no password and no part of a key, wherever they stand and however far it got", () => {
    const secret = "pass 'word$1";
    const key = ["-----BEGIN OPENSSH PRIVATE KEY-----", ...Array.from({ length: 6 }, (_, i) => `b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAt${i}zc2g`), "QyNTUxOQAA", "-----END OPENSSH PRIVATE KEY-----"];
    const all = [`start`, `DB_PASSWORD=hunter2hunter2`, `10%\r11% token=abcdefgh1234\r12%`, `it says ${secret} here`, `it says pass \u001b[1m'word$1 here`, "password:", "hunter3hunter3", ...key, "end"].join("\n");
    for (let n = 0; n <= all.length; n++) {
      const shown = of(all.slice(0, n), secret).join("\n");
      for (const no of ["hunter2", "hunter3", "abcdefgh", "word$1", "b3Blbn", "QyNTUx"]) expect(shown, `${n}`).not.toContain(no);
    }
    // Only the end of a key was asked for, so its first line never came.
    const rest = key.slice(3).join("\n") + "\n";
    for (let n = 0; n <= rest.length; n++) expect(of(rest.slice(0, n)).join("\n")).not.toMatch(/b3Blbn|QyNTUx/);
  });

  it("are read from the end of what is held, never from the middle of a line", () => {
    const live = new Live();
    live.begin("a", "ada", null);
    live.hear("a", Buffer.from("API_KEY="));
    for (let i = 0; i < 200; i++) live.hear("a", Buffer.from("s3cretpart".repeat(100)));
    expect(live.now("a", "ada")!.lines).toEqual([]);
    live.hear("a", Buffer.from("s3cretend\nplain\n"));
    expect(live.now("a", "ada")!.lines).toEqual(["plain"]);
    expect(live.now("a", "bob")).toBeNull();
    live.end("a");
    expect(live.now("a", "ada")).toBeNull();
  });
});

describe("a command at work", () => {
  let dir = "";
  let home = "";
  let servers: Servers;
  let commands: Commands;
  let fake: FakeServer;
  let id = "";
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "sys-admin-live-"));
    home = path.join(dir, "home");
    mkdirSync(home);
    servers = new Servers(new Vault(path.join(dir, "servers.json"), "a-secret-that-is-only-for-this-test"));
    commands = new Commands(servers, new Undos(path.join(dir, "undos.json")), { base: path.join(dir, "kept") });
    fake = await fakeServer({ home, password: "correct horse" });
    id = servers.add("ada", { name: "Terra" }).id;
    const { fingerprint } = await servers.knock("ada", id, { host: "127.0.0.1", port: fake.port, user: "ada" });
    await servers.confirm("ada", id, { fingerprint, password: "correct horse" });
  });
  afterAll(async () => {
    servers.close();
    await fake.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const asked = async (command: string) => (await call(servers, commands, "ada", "run_command", { server: "Terra", command, why: "To see it" })).structuredContent.asks!.id;
  const lines = async (ask: string) => {
    for (const end = Date.now() + 5_000; Date.now() < end; await pause(20)) {
      const now = commands.running("ada", id, ask);
      if (now?.lines.length) return now.lines;
    }
    return [];
  };

  it("shows its first lines before it ends, and nothing afterwards; the answer is what it always was", async () => {
    const ask = await asked("echo one; while [ ! -e go ]; do sleep 0.05; done; echo two");
    expect(commands.running("ada", id, ask)).toBeNull();
    const ran = call(servers, commands, "ada", "run_command", {}, undefined, ask);
    expect(await lines(ask)).toEqual(["one"]);
    expect(() => commands.running("bob", id, ask)).toThrow();
    // A stranger's try with the same number changes nothing.
    await expect(call(servers, commands, "bob", "run_command", {}, undefined, ask)).rejects.toThrow("did not run");
    await expect(call(servers, commands, "ada", "run_command", {}, undefined, ask)).rejects.toThrow("did not run");
    expect(await lines(ask)).toEqual(["one"]);
    writeFileSync(path.join(home, "go"), "");
    expect((await ran).content[0]!.text).toMatch(/^It ended well \(exit code 0\)\.\nIt wrote:\none\ntwo(?:\n|$)/);
    expect(commands.running("ada", id, ask)).toBeNull();
  });

  it("holds nothing any more once it was stopped", async () => {
    const ask = await asked("echo one; sleep 20");
    const stop = new AbortController();
    const ran = call(servers, commands, "ada", "run_command", {}, stop.signal, ask).catch(() => null);
    expect(await lines(ask)).toEqual(["one"]);
    stop.abort();
    await ran;
    expect(commands.running("ada", id, ask)).toBeNull();
  });
});
