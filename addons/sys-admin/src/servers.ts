import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { Client } from "ssh2";
import { CHECKS, type Found, readChecks } from "./check.ts";
import { ABOUT, type Look, apart, together } from "./look.ts";
import { allowKey, askHostKey, fingerprintOf, keyFileOf, makeKey, quote, type Ran, readKey, run, signIn, Trouble } from "./ssh.ts";
import type { About, Server, ServerInfo, Vault } from "./vault.ts";

/* Adding servers, and the open connections to them. */

const MOST_SERVERS = 100;
/** A connection is kept this long after its last use, so a chat does not sign in for every look. */
const IDLE = 120_000;
/** The password for sudo is forgotten this long after its last use, as sudo itself does. */
const SUDO_KEPT = 15 * 60_000;
/** After the server refused the key it is left alone for a while. Many tries in a row get an address blocked. */
const REFUSED = 60_000;
/** At once on one server; SSH allows ten. */
const AT_ONCE = 4;

export const infoOf = ({ id, name, host, port, user, way, publicKey, about, ready, hostKey }: Server): ServerInfo => ({
  id, name, host, port, user, way, publicKey, about, ready, fingerprint: hostKey ? fingerprintOf(Buffer.from(hostKey, "base64")) : null,
});

const text = (value: unknown, most: number): string => (typeof value === "string" ? value.normalize("NFC") : "").trim().slice(0, most);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

export function placeOf(o: { host?: unknown; port?: unknown; user?: unknown }): { host: string; port: number; user: string } {
  let host = text(o.host, 300);
  let user = text(o.user, 64);
  let port = Number(o.port) || 22;
  // Copied from a terminal: ssh root@203.0.113.5 -p 2222
  host = host.replace(/^ssh:\/\//i, "").replace(/^ssh\s+/i, "");
  const flag = /\s-p\s*(\d{1,5})\b/.exec(` ${host}`);
  if (flag) {
    port = Number(flag[1]);
    host = ` ${host}`.replace(flag[0], "").trim();
  }
  const at = host.lastIndexOf("@");
  if (at > 0) {
    user ||= host.slice(0, at);
    host = host.slice(at + 1);
  }
  const own = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(host) ?? (host.split(":").length === 2 ? /^([^:]+):(\d{1,5})$/.exec(host) : null);
  if (own) {
    host = own[1]!;
    if (own[2]) port = Number(own[2]);
  }
  host = host.replace(/\.$/, "").toLowerCase();
  if (!host) throw new Trouble("Type in the server's address.", 400);
  if (!isIP(host) && !/^(?=.{1,253}$)[a-z0-9_](?:[a-z0-9_-]{0,62})(?:\.[a-z0-9_](?:[a-z0-9_-]{0,62}))*$/.test(host)) throw new Trouble("This is not an address. It is a name such as web.example.com, or a number such as 203.0.113.5", 400);
  if (!(port >= 1 && port <= 65_535)) throw new Trouble("The port is a number up to 65535.", 400);
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.@\\-]{0,63}\$?$/.test(user)) throw new Trouble("Type in the name of the user to sign in as, such as root or ubuntu.", 400);
  return { host, port, user };
}

interface Line {
  client: Promise<Client>;
  running: number;
  waiting: (() => void)[];
  idle?: NodeJS.Timeout;
}

/** What is known of a server is looked at again after this, and a server that did not answer after that. */
const ABOUT_LASTS = 24 * 3_600_000;
const RENEW_AFTER = 30 * 60_000;

export class Servers {
  private readonly vault: Vault;
  private readonly lines = new Map<string, Line>();
  private readonly refused = new Map<string, { until: number; why: Trouble }>();
  /** What a server showed when it was asked, until the person says that it is theirs. */
  private readonly shown = new Map<string, { host: string; port: number; user: string; key: Buffer; until: number }>();

  /** Passwords for sudo, in memory and nowhere else. */
  private readonly sudo = new Map<string, { password: string; timer: NodeJS.Timeout }>();

  /** When a server was last looked at again by itself, so that one that is off is not tried at every turn. */
  private readonly renewed = new Map<string, number>();

  constructor(vault: Vault) {
    this.vault = vault;
  }

  list(owner: string): ServerInfo[] {
    const all = this.vault.of(owner);
    for (const s of all) if (s.ready && Date.now() - (s.aboutAt ?? 0) > ABOUT_LASTS) this.renew(s);
    return all.map(infoOf);
  }
  private get(owner: string, id: string): Server {
    const server = this.vault.get(owner, id);
    if (!server) throw new Trouble("This server is not on your list any more.", 404);
    return server;
  }
  /** One that may be looked at, by its name as the AI writes it. */
  named(owner: string, name: unknown): Server {
    const all = this.vault.of(owner).filter((s) => s.ready);
    const want = text(name, 200).toLowerCase();
    const found = all.find((s) => s.id === want || s.name.toLowerCase() === want) ?? all.find((s) => s.host === want);
    if (found) return found;
    if (!all.length) throw new Trouble("No server is connected yet. The user adds one with “Add a server”.", 404);
    if (!want && all.length === 1) return all[0]!;
    throw new Trouble(`${want ? `There is no server called “${text(name, 60)}”.` : "Say which server is meant."} There are: ${all.map((s) => s.name).join(", ")}.`, 404);
  }

  private nameFor(owner: string, value: unknown, but?: string): string {
    const name = text(value, 60).replace(CONTROL, " ").replace(/\s+/g, " ").trim();
    if (!name) throw new Trouble("Give the server a name.", 400);
    if (this.vault.of(owner).some((s) => s.id !== but && s.name.toLowerCase() === name.toLowerCase())) throw new Trouble(`There is already a server called “${name}”.`, 409);
    return name;
  }

  /** A new one with its key. Without a key of the person's own, one is made here. */
  add(owner: string, o: { name?: unknown; key?: unknown; passphrase?: unknown }): ServerInfo {
    if (this.vault.of(owner).length >= MOST_SERVERS) throw new Trouble(`More than ${MOST_SERVERS} servers cannot be added.`, 409);
    const name = this.nameFor(owner, o.name);
    const own = typeof o.key === "string" && o.key.trim() ? `${o.key.replace(/\r\n?/g, "\n").trim()}\n` : null;
    if (own && own.length > 20_000) throw new Trouble("This is too long to be a key.", 400);
    const passphrase = typeof o.passphrase === "string" && o.passphrase ? o.passphrase.slice(0, 1_000) : undefined;
    const pair = own ? { key: own, publicKey: readKey(own, passphrase) } : makeKey();
    const id = randomUUID();
    const server: Server = {
      id, owner, name, host: "", port: 22, user: "", way: own ? "own" : "made", publicKey: pair.publicKey, sealed: this.vault.seal(id, JSON.stringify({ key: pair.key, ...(own && passphrase ? { passphrase } : {}) })),
      hostKey: null, about: null, ready: false, createdAt: new Date().toISOString(),
    };
    this.vault.put(server);
    return infoOf(server);
  }

  rename(owner: string, id: string, name: unknown): ServerInfo {
    this.get(owner, id);
    return infoOf(this.vault.set(id, { name: this.nameFor(owner, name, id) })!);
  }

  remove(owner: string, id: string): void {
    this.get(owner, id);
    this.vault.remove(owner, id);
    this.renewed.delete(id);
    this.refused.delete(id);
    this.shown.delete(id);
    this.forget(id);
    this.hangUp(id);
  }

  /** Asks the server who it is. Nobody signs in yet, and nothing is sent to it. */
  async knock(owner: string, id: string, o: { host?: unknown; port?: unknown; user?: unknown }): Promise<{ fingerprint: string; file: string; known: boolean }> {
    const server = this.get(owner, id);
    if (server.ready) throw new Trouble("This server is connected already.", 409);
    const place = placeOf(o);
    const key = await askHostKey(place);
    this.shown.set(id, { ...place, key, until: Date.now() + 30 * 60_000 });
    this.vault.set(id, place);
    const known = this.vault.of(owner).some((s) => s.ready && s.hostKey === key.toString("base64"));
    return { fingerprint: fingerprintOf(key), file: keyFileOf(key), known };
  }

  /** The person says it is theirs: signs in, puts the key there when a password was given, and looks what it is. */
  async confirm(owner: string, id: string, o: { fingerprint?: unknown; password?: unknown }): Promise<ServerInfo> {
    const server = this.get(owner, id);
    const seen = this.shown.get(id);
    if (!seen || seen.until < Date.now()) throw new Trouble("This took a while. Connect again, so that the server shows its fingerprint once more.", 409);
    if (o.fingerprint !== fingerprintOf(seen.key)) throw new Trouble("That is not the fingerprint this server showed.", 409);
    const place = { host: seen.host, port: seen.port };
    if (typeof o.password === "string" && o.password) {
      const first = await signIn(place, seen.user, { password: o.password.slice(0, 1_000) }, seen.key);
      try {
        const put = await run(first, allowKey(server.publicKey), { seconds: 20, bytes: 10_000 });
        if (put.code !== 0) throw new Trouble(`The password was right, but the key could not be put on the server${put.err ? `: ${put.err.trim().split("\n")[0]!.slice(0, 200)}` : "."}`);
      } finally {
        first.end();
      }
    }
    const client = await signIn(place, seen.user, this.keyOf(server), seen.key);
    let about: About;
    try {
      about = readAbout((await run(client, ABOUT, { seconds: 25, bytes: 20_000 })).out);
    } finally {
      client.end();
    }
    this.shown.delete(id);
    this.refused.delete(id);
    const next = this.vault.set(id, { ...place, user: seen.user, hostKey: seen.key.toString("base64"), about, aboutAt: Date.now(), ready: true });
    if (!next) throw new Trouble("This server was removed meanwhile.", 404);
    return infoOf(next);
  }

  private keyOf(server: Server): { key: string; passphrase?: string } {
    try {
      return JSON.parse(this.vault.open(server)) as { key: string; passphrase?: string };
    } catch {
      throw new Trouble("The key of this server does not open: SYSADMIN_SECRET is another one than when it was added. Set the old one again, or remove the server and add it anew.", 409);
    }
  }

  /** What it is may have changed, with an update for example, and the guide it gets goes by that. Nobody waits for this. */
  private renew(server: Server): void {
    if (Date.now() - (this.renewed.get(server.id) ?? 0) < RENEW_AFTER) return;
    this.renewed.set(server.id, Date.now());
    this.refresh(server.owner, server.id).catch(() => {});
  }

  /** Disk and memory as they are now. */
  async refresh(owner: string, id: string): Promise<ServerInfo> {
    const server = this.get(owner, id);
    if (!server.ready) return infoOf(server);
    const ran = await this.run(server, ABOUT, { seconds: 25, bytes: 20_000 });
    // A look that was cut off must not wipe what is known.
    if (!/^os=./m.test(ran.out)) return infoOf(server);
    return infoOf(this.vault.set(id, { about: readAbout(ran.out), aboutAt: Date.now() }) ?? server);
  }

  /** The look on a schedule. Everything in it is given up after a while, so it ends also where a disk hangs. */
  async check(owner: string, id: string): Promise<Found> {
    const server = this.get(owner, id);
    if (!server.ready) throw new Trouble("This server is not connected yet.", 409);
    return readChecks((await this.look(server, CHECKS, { seconds: 80, bytes: 400_000 })).parts);
  }

  /** The person types their password for sudo. It is tried at once, so that a wrong one is said where they type it. */
  async unlock(owner: string, id: string, password: unknown): Promise<void> {
    const server = this.get(owner, id);
    if (!server.ready) throw new Trouble("This server is not connected yet.", 409);
    // eslint-disable-next-line no-control-regex
    if (typeof password !== "string" || !password || password.length > 1_000 || /[\u0000\n\r]/.test(password)) throw new Trouble("Type in the password.", 400);
    const ran = await this.run(server, `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"\nprintf '%s\\n' ${quote(password)} | sudo -S -p '' -v 2>&1`, { seconds: 20, bytes: 4_000 });
    if (ran.code !== 0) {
      const said = ran.out.replaceAll(password, "").trim();
      if (ran.late) throw new Trouble("The server took too long to answer.");
      if (/not in the sudoers|may not run sudo|not allowed/i.test(said)) throw new Trouble(`“${server.user}” may not use sudo on ${server.name}.`, 403);
      if (/must have a tty/i.test(said)) throw new Trouble(`Sudo on ${server.name} takes a password only from a terminal (requiretty in its settings).`, 409);
      throw new Trouble(`This is not the password of “${server.user}” on ${server.name}.`, 422);
    }
    this.keep(id, password);
  }
  private keep(id: string, password: string): void {
    this.forget(id);
    const timer = setTimeout(() => this.sudo.delete(id), SUDO_KEPT);
    timer.unref();
    this.sudo.set(id, { password, timer });
  }
  private forget(id: string): void {
    clearTimeout(this.sudo.get(id)?.timer);
    this.sudo.delete(id);
  }
  /** The password for sudo there, while it is known. */
  sudoOf(server: Server): string | null {
    const known = this.sudo.get(server.id);
    if (known) this.keep(server.id, known.password);
    return known?.password ?? null;
  }

  /** Runs a script over the connection of this server, which is made when there is none. */
  async run(server: Server, script: string, o: Parameters<typeof run>[2]): Promise<Ran> {
    const line = await this.lineTo(server);
    if (line.running >= AT_ONCE) await new Promise<void>((go) => line.waiting.push(go));
    else line.running++;
    clearTimeout(line.idle);
    try {
      return await run(await line.client, script, o);
    } finally {
      const next = line.waiting.shift();
      if (next) next();
      else if (--line.running === 0) {
        line.idle = setTimeout(() => this.lines.get(server.id) === line && this.hangUp(server.id), IDLE);
        line.idle.unref();
      }
    }
  }

  /** Several looks in one trip, each with what came of it. */
  async look(server: Server, looks: Look[], o: Parameters<typeof run>[2]): Promise<{ parts: (string | null)[]; cut: boolean; late: boolean }> {
    const ran = await this.run(server, together(looks), o);
    const parts = apart(ran.out, looks.length);
    if (parts.every((p) => p === null)) throw new Trouble(ran.late ? "The server took too long to answer." : `Nothing came back from the server${ran.err ? `: ${ran.err.trim().split("\n")[0]!.slice(0, 200)}` : "."}`);
    return { parts, cut: ran.cut, late: ran.late };
  }

  private async lineTo(server: Server): Promise<Line> {
    const no = this.refused.get(server.id);
    if (no && no.until > Date.now()) throw no.why;
    const open = this.lines.get(server.id);
    if (open) {
      await open.client;
      return open;
    }
    const client = signIn(server, server.user, this.keyOf(server), Buffer.from(server.hostKey!, "base64"));
    const line: Line = { client, running: 0, waiting: [] };
    this.lines.set(server.id, line);
    try {
      (await client).once("close", () => this.lines.get(server.id) === line && this.lines.delete(server.id));
      // It was removed while the connection was made.
      if (!this.vault.get(server.owner, server.id)) {
        this.hangUp(server.id);
        throw new Trouble("This server is not on your list any more.", 404);
      }
      return line;
    } catch (err) {
      if (this.lines.get(server.id) === line) this.lines.delete(server.id);
      if (err instanceof Trouble && (err.status === 422 || err.status === 409)) this.refused.set(server.id, { until: Date.now() + REFUSED, why: err });
      throw err;
    }
  }

  /** Signs in anew and runs one script there. What is open already says nothing about whether one still gets in. */
  async fresh(server: Server, script: string, seconds: number): Promise<string> {
    const client = await signIn(server, server.user, this.keyOf(server), Buffer.from(server.hostKey!, "base64"));
    try {
      return (await run(client, script, { seconds, bytes: 4_000 })).out;
    } finally {
      client.end();
    }
  }
  /** The next look makes a connection of its own: this one may be from before a change to the network. */
  anew(server: Server): void {
    if (!this.lines.get(server.id)?.running) this.hangUp(server.id);
  }

  private hangUp(id: string): void {
    const line = this.lines.get(id);
    if (!line) return;
    this.lines.delete(id);
    clearTimeout(line.idle);
    line.client.then((c) => c.end(), () => {});
  }
  close(): void {
    for (const id of [...this.lines.keys()]) this.hangUp(id);
    for (const id of [...this.sudo.keys()]) this.forget(id);
  }
}

export function readAbout(out: string): About {
  const of = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(out)?.[1]?.replace(CONTROL, "").trim() ?? "";
  const n = (name: string) => Math.max(0, Number(of(name)) || 0);
  return { os: of("os").slice(0, 80) || "Unknown system", cpus: n("cpus"), memoryMb: n("memory"), diskGb: n("disk"), diskUsedGb: Math.round(n("used") * 10) / 10, admin: of("admin") === "yes" };
}
