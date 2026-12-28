import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server as HttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { doorKey, openDoor } from "../src/door.ts";
import { ABOUT, PARTS } from "../src/look.ts";
import { Undos } from "../src/safe.ts";
import { placeOf, readAbout, Servers } from "../src/servers.ts";
import { makeKey, readKey } from "../src/ssh.ts";
import { Vault } from "../src/vault.ts";
import { type FakeServer, fakeServer } from "./fake-server.ts";

const SECRET = "a-secret-that-is-only-for-this-test";
let dir: string;
let home: string;
let file: string;
let servers: Servers;
let door: HttpServer;
let base: string;
let fake: FakeServer;

const ask = async (method: string, at: string, body?: unknown, head: Record<string, string> = {}) => {
  const res = await fetch(`${base}${at}`, { method, headers: { authorization: `Bearer ${doorKey(SECRET)}`, "x-gleam-person": "ada", ...(body ? { "content-type": "application/json" } : {}), ...head }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const use = async (name: string, args: Record<string, unknown>, head?: Record<string, string>) => {
  const { body } = await ask("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, head);
  return { text: body.result?.content[0].text as string, bad: body.result?.isError === true, ...body.result?.structuredContent, error: body.error };
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "sys-admin-"));
  home = path.join(dir, "home");
  mkdirSync(home);
  file = path.join(dir, "data", "servers.json");
  servers = new Servers(new Vault(file, SECRET));
  door = openDoor(servers, new Undos(path.join(dir, "data", "undos.json")), SECRET);
  await new Promise<void>((go) => door.listen(0, "127.0.0.1", go));
  base = `http://127.0.0.1:${(door.address() as AddressInfo).port}`;
  fake = await fakeServer({ home, password: "correct horse" });
});
afterAll(async () => {
  servers.close();
  door.close();
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("the door", () => {
  it("answers nobody without the key made from the secret", async () => {
    for (const authorization of ["", "Bearer x", `Bearer ${SECRET}`, `Bearer ${doorKey("another secret that is long")}`]) expect((await ask("GET", "/servers", undefined, { authorization })).status).toBe(401);
    expect((await ask("GET", "/health", undefined, { authorization: "" })).body).toEqual({ ok: true });
  });
  it("wants to know who asks", async () => {
    expect((await ask("GET", "/servers", undefined, { "x-gleam-person": "" })).status).toBe(400);
  });
  it("offers its tools over MCP: those that read, and one that asks", async () => {
    const hello = await ask("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    expect(hello.body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "Sys:Admin" } });
    expect((await ask("POST", "/mcp", { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const { tools } = (await ask("POST", "/mcp", { jsonrpc: "2.0", id: 2, method: "tools/list" })).body.result;
    const said = JSON.parse(readFileSync(new URL("../addon.json", import.meta.url), "utf8"));
    expect(tools.filter((t: any) => t.annotations.readOnlyHint === true).map((t: any) => t.name)).toEqual(said.reads);
    expect(tools.filter((t: any) => t.annotations.readOnlyHint !== true).map((t: any) => t.name)).toEqual(["run_command"]);
    // Adding and removing servers is no tool, so the AI has no way to it.
    expect((await use("remove_server", {})).error.message).toContain("no tool");
  });
});

describe("adding a server", () => {
  it("never makes a key that does not open", () => {
    // Without the look at it, about one in 200 did not.
    for (let i = 0; i < 1_500; i++) {
      const pair = makeKey();
      expect(readKey(pair.key)).toBe(pair.publicKey);
    }
  }, 30_000);

  it("shows its fingerprint before anything is sent, puts the key there with the password, and forgets the password", async () => {
    const { server } = (await ask("POST", "/servers", { name: "web-01" })).body;
    expect(server).toMatchObject({ name: "web-01", way: "made", ready: false, about: null });
    expect(server.publicKey).toMatch(/^ssh-ed25519 \S+ sys-admin$/);

    const shown = (await ask("POST", `/servers/${server.id}/connect`, { host: `127.0.0.1:${fake.port}`, user: "root" })).body;
    expect(shown.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    expect(shown.file).toBe("/etc/ssh/ssh_host_ed25519_key.pub");
    expect(fake.tried).toEqual([]);

    expect((await ask("POST", `/servers/${server.id}/confirm`, { fingerprint: "SHA256:other", password: "correct horse" })).status).toBe(409);
    expect((await ask("POST", `/servers/${server.id}/confirm`, { fingerprint: shown.fingerprint, password: "wrong" })).status).toBe(422);
    writeFileSync(path.join(home, "before"), "");
    const done = await ask("POST", `/servers/${server.id}/confirm`, { fingerprint: shown.fingerprint, password: "correct horse" });
    expect(done.status).toBe(200);
    expect(done.body.server).toMatchObject({ ready: true, port: fake.port, user: "root", fingerprint: shown.fingerprint });
    expect(done.body.server.about.cpus).toBeGreaterThan(0);
    expect(readFileSync(path.join(home, ".ssh/authorized_keys"), "utf8")).toBe(`${server.publicKey}\n`);

    const kept = readFileSync(file, "utf8");
    expect(kept).not.toContain("PRIVATE KEY");
    expect(kept).not.toContain("correct horse");
    expect(JSON.stringify(done.body)).not.toContain("sealed");
  });

  it("does not mix up people", async () => {
    const [mine] = (await ask("GET", "/servers")).body.servers;
    const bob = { "x-gleam-person": "bob" };
    expect((await ask("GET", "/servers", undefined, bob)).body.servers).toEqual([]);
    for (const [method, at] of [["DELETE", ""], ["PATCH", ""], ["POST", "/connect"], ["POST", "/confirm"], ["POST", "/refresh"]] as const) expect((await ask(method, `/servers/${mine.id}${at}`, method === "DELETE" ? undefined : { name: "x", host: "h", user: "u" }, bob)).status).toBe(404);
    expect(await use("look_at_server", { server: "web-01", parts: ["overview"] }, bob)).toMatchObject({ bad: true, text: expect.stringContaining("No server is connected") });
  });

  it("takes a key of the person's own, and says what is wrong with one", async () => {
    const pair = makeKey();
    const { server } = (await ask("POST", "/servers", { name: "own", key: pair.key })).body;
    expect(server).toMatchObject({ way: "own" });
    expect(server.publicKey.split(" ")[1]).toBe(pair.publicKey.split(" ")[1]);
    expect((await ask("POST", "/servers", { name: "own2", key: pair.publicKey })).body.error).toContain("public half");
    expect((await ask("POST", "/servers", { name: "own2", key: "hello" })).body.error).toContain("not a private key");
    expect((await ask("POST", "/servers", { name: "OWN" })).body.error).toContain("already a server");
    const shown = (await ask("POST", `/servers/${server.id}/connect`, { host: "127.0.0.1", port: fake.port, user: "root" })).body;
    const no = await ask("POST", `/servers/${server.id}/confirm`, { fingerprint: shown.fingerprint });
    expect(no).toMatchObject({ status: 422, body: { error: expect.stringContaining("did not let “root” in") } });
    fake.allowed.push(pair.publicKey);
    expect((await ask("POST", `/servers/${server.id}/confirm`, { fingerprint: shown.fingerprint })).body.server.ready).toBe(true);
    expect((await ask("DELETE", `/servers/${server.id}`)).status).toBe(200);
    expect(readFileSync(file, "utf8")).not.toContain(server.id);
  });

  it("says in plain words why a server cannot be reached", async () => {
    const { server } = (await ask("POST", "/servers", { name: "gone" })).body;
    const knock = async (host: string, port = 22) => (await ask("POST", `/servers/${server.id}/connect`, { host, port, user: "root" })).body.error;
    expect(await knock("127.0.0.1", 1)).toContain("does not take SSH connections on port 1");
    expect(await knock("no-such-name.invalid")).toContain("Nothing is known under the name");
    expect(await knock("127.0.0.1", (door.address() as AddressInfo).port)).toContain("does not speak SSH");
    expect(await knock("not an address")).toContain("not an address");
    await ask("DELETE", `/servers/${server.id}`);
  });

  it("understands an address as people copy it", () => {
    expect(placeOf({ host: "ssh deploy@Web.Example.com -p 2222" })).toEqual({ host: "web.example.com", port: 2222, user: "deploy" });
    expect(placeOf({ host: "203.0.113.5:2200", user: "root" })).toEqual({ host: "203.0.113.5", port: 2200, user: "root" });
    expect(placeOf({ host: "[2001:db8::5]:22", user: "root" })).toEqual({ host: "2001:db8::5", port: 22, user: "root" });
    expect(placeOf({ host: "2001:db8::5", user: "root" })).toEqual({ host: "2001:db8::5", port: 22, user: "root" });
    for (const bad of [{ host: "-oProxyCommand=x", user: "root" }, { host: "a b", user: "root" }, { host: "a", user: "" }, { host: "a", user: "-x" }, { host: "a;b", user: "root" }, { host: "", user: "root" }]) expect(() => placeOf(bad)).toThrow();
  });
});

describe("looking", () => {
  it("looks at several parts in one trip and says what ran", async () => {
    const r = await use("look_at_server", { server: "WEB-01", parts: ["overview", "processes", "nonsense"] });
    expect(r.text).toMatch(/^## Overview\nSystem: /);
    expect(r.text).toContain("## Running programs");
    expect(r.ran).toEqual([
      { title: "Overview", command: expect.stringContaining("os-release"), wrote: { text: expect.stringMatching(/^System: /) } },
      { title: "Running programs", command: expect.stringContaining("ps -eo"), wrote: { text: expect.any(String) } },
    ]);
    // The person can read just what the AI was given.
    for (const { wrote } of r.ran) expect(r.text).toContain(wrote.text);
    expect(r.server).toBe("web-01");
  });

  it("knows the processor, the disks and the pools, without administrator rights", async () => {
    const r = await use("look_at_server", { server: "web-01", parts: ["hardware", "storage"] });
    expect(r.text).toMatch(/Processor: \S.*\nThreads: \d+/);
    expect(r.text).toMatch(/Memory: [\d.]+ GB/);
    expect(r.text).toContain("## Storage");
    expect((await use("read_server_file", { server: "web-01", path: "/proc/cpuinfo" })).text).toContain("processor");
    const no = await use("read_server_file", { server: "web-01", path: "/proc/1/environ" });
    expect(no).toMatchObject({ bad: true, text: expect.stringContaining("not a file on a disk") });
    expect(no.text).not.toContain("passwords");
  });

  it("hides passwords in a settings file, and what nobody would see", async () => {
    writeFileSync(path.join(home, "app.conf"), "listen 80;\nDB_PASSWORD=hunter2secret\nurl = postgres://app:s3cr3tpw@db/app\n# \u200bhi\u{e0041}\u001b[31mred\u001b[0m\n");
    const r = await use("read_server_file", { server: "web-01", path: path.join(home, "app.conf") });
    expect(r.text).toBe("Lines in all: 4\nlisten 80;\nDB_PASSWORD=[hidden]\nurl = postgres://app:[hidden]@db/app\n# hired");
    expect(await use("read_server_file", { server: "web-01", path: path.join(home, "app.conf"), from: 2, lines: 1 })).toMatchObject({ text: "Lines in all: 4\nDB_PASSWORD=[hidden]" });
    expect(await use("read_server_file", { server: "web-01", path: path.join(home, "app.conf"), contains: "LISTEN" })).toMatchObject({ text: "Lines in all: 4\n1:listen 80;" });
  });

  it("does not read what holds keys, not by its name and not through a link", async () => {
    writeFileSync(path.join(home, "server.pem"), "KEY");
    symlinkSync(path.join(home, "server.pem"), path.join(home, "notes.txt"));
    symlinkSync(path.join(home, ".ssh"), path.join(home, "folder"));
    writeFileSync(path.join(home, ".ssh/id_x"), "KEY");
    for (const p of ["/etc/shadow", "/etc/../etc/shadow", "/etc//shadow-", "/root/.ssh/id_ed25519", "/srv/app/.env", "/srv/app/.env.production", "/proc/1/environ", "/dev/sda", "/root/.bash_history", "/etc/ssh/ssh_host_rsa_key", "/etc/letsencrypt/live/x/privkey.pem", "/root/.aws/credentials", path.join(home, "notes.txt"), path.join(home, "folder/id_x"), path.join(home, "./x/../server.pem")]) {
      for (const [tool, args] of [["read_server_file", { path: p }], ["read_server_log", { path: p }], ["count_web_log", { path: p }]] as const) {
        const r = await use(tool, { server: "web-01", ...args });
        expect(r, `${tool} ${p}`).toMatchObject({ bad: true, text: expect.stringMatching(/^\/\S+ (?:may hold keys or passwords|is not a file on a disk), so Sys:Admin does not read it/) });
      }
    }
    for (const p of ["/etc/ssh/sshd_config", "/etc/nginx/nginx.conf", "/root/.ssh/authorized_keys", "/var/log/auth.log", "/etc/environment"]) expect((await use("read_server_file", { server: "web-01", path: p })).text).not.toContain("may hold keys");
  });

  it("runs nothing that is put into a name, a path or the words to look for", async () => {
    const mark = path.join(dir, "was-run");
    const bad = [`x; touch ${mark}`, `$(touch ${mark})`, `\`touch ${mark}\``, `x' ; touch ${mark} ; '`, `x\ntouch ${mark}`, `x" ; touch ${mark} ; "`, `-x --output=${mark}`, `x\u0000touch ${mark}`];
    for (const b of bad) {
      for (const [tool, args] of [
        ["read_server_log", { service: b }], ["read_server_log", { container: b }], ["read_server_log", { path: `/var/log/${b}` }], ["read_server_log", { service: "system", contains: b }], ["read_server_log", { service: "system", since: b }], ["read_server_log", { service: "system", lines: b }],
        ["read_server_file", { path: `/tmp/${b}` }], ["read_server_file", { path: "/etc/hostname", contains: b, from: b, lines: b }], ["list_server_folder", { path: `/tmp/${b}` }], ["count_web_log", { container: b }], ["count_web_log", { path: `/tmp/${b}` }], ["look_at_server", { parts: [b, "overview"] }],
      ] as const) await use(tool, { server: "web-01", ...args });
    }
    expect(() => readFileSync(mark)).toThrow();
  });

  it("reads the last lines of a log, narrowed down", async () => {
    const log = path.join(home, "app.log");
    writeFileSync(log, Array.from({ length: 1000 }, (_, i) => `line ${i} ${i % 100 === 7 ? "ERROR it's broken" : "fine"}`).join("\n") + "\n");
    expect((await use("read_server_log", { server: "web-01", path: log, lines: 2 })).text).toBe("line 998 fine\nline 999 fine");
    expect((await use("read_server_log", { server: "web-01", path: log, contains: "it's" })).text.split("\n")).toHaveLength(10);
    expect((await use("read_server_log", { server: "web-01", path: log, errors_only: true, lines: 1 })).text).toBe("line 907 ERROR it's broken");
    expect((await use("read_server_log", { server: "web-01", path: log, contains: "nothing like it" })).text).toBe("No lines like that.");
    expect((await use("read_server_log", { server: "web-01", path: path.join(home, "none.log") })).text).toContain("no such file");
  });

  it("counts a web server's log with its older parts", async () => {
    const at = path.join(home, "access.log");
    const line = (day: number, page: string, agent: string, status = 200, took = "0.120") => `203.0.113.${day} - - [${day}/Dec/2026:10:00:00 +0000] "GET ${page} HTTP/1.1" ${status} 512 "-" "${agent}" ${took}\n`;
    const FF = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
    writeFileSync(at, line(22, "/a?token=abcdef", FF) + line(22, "/a", "Googlebot/2.1") + "nonsense\n");
    writeFileSync(`${at}.1`, line(21, "/a", FF) + line(21, "/slow", FF, 200, "4.000").repeat(3) + line(21, "/b", FF, 502));
    const { gzipSync } = await import("node:zlib");
    writeFileSync(`${at}.2.gz`, gzipSync(line(15, "/b", FF)));
    const r = await use("count_web_log", { server: "web-01", path: at });
    expect(r.bad).toBe(false);
    expect(r.text).toContain("Counted by a program: 8 requests, from 2026-12-15 10:00 to 2026-12-22 10:00 UTC. Visitors 7, bots 1, server errors 1.");
    const table = (id: string) => r.tables.find((t: any) => t.id === id);
    expect(table("time").rows).toEqual([["15 Dec 10h", 1, 0, 0], ["21 Dec 10h", 5, 0, 1], ["22 Dec 10h", 1, 1, 0]]);
    expect(table("speed").rows[1]).toEqual(["21 Dec 10h", 4, 4]);
    expect(table("pages").rows[0]).toEqual(["/a", 3, 1, 0, 0.12]);
    expect(table("slow").rows[0].slice(0, 2)).toEqual(["/slow", 4]);
    expect(JSON.stringify(r)).not.toContain("abcdef");
    const some = await use("count_web_log", { server: "web-01", path: at, since: "2026-12-20", until: "2026-12-21" });
    expect(some.text).toContain("Counted by a program: 5 requests");
    expect((await use("count_web_log", { server: "web-01", path: path.join(home, "none.log") })).bad).toBe(true);
  });

  it("stops the look on the server when whoever asked has gone", async () => {
    const gone = new AbortController();
    const slow = servers.run(servers.named("ada", "web-01"), "sleep 30", { seconds: 40, bytes: 100, signal: gone.signal });
    setTimeout(() => gone.abort(), 200);
    const began = Date.now();
    await slow;
    expect(Date.now() - began).toBeLessThan(3_000);
  });
  it("gives up on a command that takes too long, and cuts what is too much", async () => {
    const on = servers.named("ada", "web-01");
    expect(await servers.run(on, "echo a; sleep 30", { seconds: 0.5, bytes: 100 })).toMatchObject({ out: "a\n", late: true });
    expect(await servers.run(on, "yes", { seconds: 10, bytes: 1000 })).toMatchObject({ cut: true, late: false, out: "y\n".repeat(500) });
    expect((await Promise.all(Array.from({ length: 12 }, (_, i) => servers.run(on, `echo ${i}`, { seconds: 10, bytes: 100 })))).map((r) => r.out.trim())).toEqual(Array.from({ length: 12 }, (_, i) => String(i)));
  });
});

describe("another server in its place", () => {
  it("is sent nothing", async () => {
    const { port, tried, hostKey } = fake;
    await fake.close();
    servers.close();
    const other = await fakeServer({ home, port, password: "correct horse" });
    const r = await use("look_at_server", { server: "web-01", parts: ["overview"] });
    expect(r).toMatchObject({ bad: true, text: expect.stringContaining("shows another key than the one you confirmed") });
    expect(other.tried).toEqual([]);
    await other.close();
    fake = await fakeServer({ home, port, hostKey, password: "x" });
    expect(tried.length).toBeGreaterThan(0);
  });

  it("does not open keys with another secret", async () => {
    const vault = new Vault(file, "another secret that is long enough");
    const server = vault.of("ada").find((s) => s.name === "web-01")!;
    expect(() => vault.open(server)).toThrow();
    await expect(new Servers(vault).run(server, "id", { seconds: 5, bytes: 100 })).rejects.toThrow("SYSADMIN_SECRET");
    const right = new Vault(file, SECRET);
    expect(right.open(server)).toContain("PRIVATE KEY");
    expect(() => right.open({ ...server, id: "someone-elses" })).toThrow();
  });
});

describe("what a server is", () => {
  /** Runs what is run on servers here, with another /etc/version and a midclt that does nothing. */
  const said = (script: string, version: string | null, midclt = true) => {
    const at = mkdtempSync(path.join(dir, "nas-"));
    if (version !== null) writeFileSync(path.join(at, "version"), version);
    if (midclt) writeFileSync(path.join(at, "midclt"), "#!/bin/sh\n", { mode: 0o755 });
    return execFileSync("sh", ["-c", script.replaceAll("/etc/version", path.join(at, "version"))], { env: { PATH: `${at}:${process.env.PATH}` }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  };
  it("knows TrueNAS by its own version, not by the Debian it is built on", () => {
    expect(readAbout(said(ABOUT, "25.10.3")).os).toBe("TrueNAS 25.10.3");
    expect(readAbout(said(ABOUT, "TrueNAS-SCALE-24.10.2.4\n")).os).toBe("TrueNAS 24.10.2.4");
    expect(readAbout(said(ABOUT, "25.10.3$(touch x); rm\n")).os).toBe("TrueNAS 25.10.3touchxrm");
    expect(said(PARTS.overview.script, "25.10.3")).toMatch(/^System: TrueNAS 25\.10\.3/);
  });
  it("takes no other system for it", () => {
    const own = readAbout(said(ABOUT, null, false)).os;
    expect(own).not.toContain("TrueNAS");
    expect(readAbout(said(ABOUT, "7.2", false)).os).toBe(own);
    expect(readAbout(said(ABOUT, "")).os).toBe(own);
    expect(said(PARTS.overview.script, null, false)).not.toContain("TrueNAS");
  });
  it("names what failed when systemd calls itself degraded, so that nobody has to guess", () => {
    const state = (word: string, script: string) => {
      const at = mkdtempSync(path.join(dir, "systemd-"));
      writeFileSync(path.join(at, "systemctl"), `#!/bin/sh\ncase "$*" in is-system-running) echo ${word}; [ ${word} = running ];; *--state=failed) echo "mnt-old.mount loaded failed failed /mnt/old";; esac\n`, { mode: 0o755 });
      return execFileSync("sh", ["-c", script.replaceAll("/run/systemd/system", at)], { env: { PATH: `${at}:${process.env.PATH}` }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    };
    const bad = state("degraded", PARTS.overview.script);
    expect(bad).toMatch(/^Services: degraded\nDegraded because of .*Containers and apps do not count for it:\nmnt-old\.mount - \/mnt\/old$/m);
    const well = state("running", PARTS.overview.script);
    expect(well).toContain("Services: running");
    expect(well).not.toContain("mnt-old");
    expect(state("degraded", PARTS.services.script)).toContain("Failed:\nmnt-old.mount - /mnt/old\nRunning:");
  });
});

describe("a server that was added before", () => {
  it("is looked at again by itself, and one that does not answer keeps what is known", async () => {
    const at = path.join(dir, "older", "servers.json");
    const vault = new Vault(at, SECRET);
    const older = new Servers(vault);
    try {
      const s = older.add("ada", { name: "old" });
      const known = { os: "Debian GNU/Linux 12", cpus: 1, memoryMb: 1, diskGb: 1, diskUsedGb: 1, admin: false };
      // Nothing listens there.
      vault.set(s.id, { host: "127.0.0.1", port: 1, user: "x", hostKey: "AAAA", about: known, ready: true });
      let looks = 0;
      const refresh = older.refresh.bind(older);
      older.refresh = (...a) => (looks++, refresh(...a));
      expect(older.list("ada")[0]!.about).toEqual(known);
      older.list("ada");
      await new Promise((go) => setTimeout(go, 300));
      expect(looks).toBe(1);
      expect(older.list("ada")[0]!.about).toEqual(known);
      vault.set(s.id, { aboutAt: Date.now() });
      older.list("ada");
      expect(looks).toBe(1);
    } finally {
      older.close();
    }
  });
});
