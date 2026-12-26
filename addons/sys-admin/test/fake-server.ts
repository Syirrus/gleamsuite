import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";
import ssh2 from "ssh2";
import { makeKey } from "../src/ssh.ts";

/** An SSH server in this process. What is run on it runs in a real shell here, in a folder of the test. */
export interface FakeServer {
  port: number;
  /** The line of a public key that may sign in; more are added as `authorized_keys` would. */
  allowed: string[];
  password: string | null;
  /** Everything that signed in, or tried to. */
  tried: string[];
  hostKey: string;
  close(): Promise<void>;
}

export async function fakeServer(o: { home: string; password?: string; hostKey?: string; port?: number; env?: Record<string, string> }): Promise<FakeServer> {
  const hostKey = o.hostKey ?? makeKey().key;
  const self: FakeServer = { port: 0, allowed: [], password: o.password ?? null, tried: [], hostKey, close: async () => {} };
  const open = new Set<ssh2.Connection>();
  const { readFileSync } = await import("node:fs");
  const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    open.add(client);
    (client as unknown as { setNoDelay(on: boolean): void }).setNoDelay(true);
    client.on("close", () => open.delete(client)).on("error", () => {});
    client.on("authentication", (ctx) => {
      self.tried.push(`${ctx.username} ${ctx.method}`);
      if (ctx.method === "password" && self.password !== null && ctx.password === self.password) return ctx.accept();
      if (ctx.method === "publickey") {
        let lines = self.allowed;
        try {
          lines = [...lines, ...readFileSync(`${o.home}/.ssh/authorized_keys`, "utf8").split("\n")];
        } catch {
          /* there is none yet */
        }
        const line = lines.find((l) => l.split(" ")[1] === ctx.key.data.toString("base64"));
        const parsed = line ? ssh2.utils.parseKey(line) : null;
        if (parsed && !(parsed instanceof Error)) {
          const key = Array.isArray(parsed) ? parsed[0]! : parsed;
          if (!ctx.signature || !ctx.blob || key.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true) return ctx.accept();
        }
      }
      ctx.reject(["publickey", ...(self.password !== null ? (["password"] as const) : [])]);
    });
    client.on("session", (accept) => {
      accept().on("exec", (take, _no, info) => {
        const channel = take();
        const child = spawn("sh", ["-c", info.command], { cwd: o.home, env: { PATH: process.env.PATH, ...o.env, HOME: o.home } });
        channel.pipe(child.stdin).on("error", () => {});
        child.stdout.pipe(channel, { end: false });
        child.stderr.pipe(channel.stderr, { end: false });
        child.on("close", (code) => {
          channel.exit(code ?? 1);
          channel.end();
        });
        channel.on("close", () => child.kill("SIGKILL")).on("error", () => {});
      });
    });
  });
  await new Promise<void>((go) => server.listen(o.port ?? 0, "127.0.0.1", go));
  self.port = (server.address() as AddressInfo).port;
  self.close = () =>
    new Promise((done) => {
      for (const c of open) c.end();
      server.close(() => done());
    });
  return self;
}
