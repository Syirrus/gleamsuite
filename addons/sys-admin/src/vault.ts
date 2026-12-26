import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";

/*
 * The servers people added, in one file of this container. The private keys in it are encrypted with SYSADMIN_SECRET,
 * which is not in that file: a copy of the volume alone opens nothing.
 */

/** What is known of a server from the last time it was looked at. */
export interface About {
  os: string;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  diskUsedGb: number;
  /** Reads what only the administrator may: signed in as root, or with sudo that asks for no password. */
  admin: boolean;
}

export type KeyWay = "made" | "own";

export interface Server {
  id: string;
  /** The person who added it. Nobody else sees it. */
  owner: string;
  name: string;
  host: string;
  port: number;
  user: string;
  way: KeyWay;
  publicKey: string;
  /** The private key and its passphrase, encrypted. */
  sealed: string;
  /** The server's own key, as it was when the person confirmed it. */
  hostKey: string | null;
  about: About | null;
  /** When that was. */
  aboutAt?: number;
  /** Nothing is looked at before it was connected once. */
  ready: boolean;
  createdAt: string;
}

/** What may be told of a server. Never its key. */
export type ServerInfo = Pick<Server, "id" | "name" | "host" | "port" | "user" | "way" | "publicKey" | "about" | "ready"> & { fingerprint: string | null };

export const derive = (secret: string, what: string): Buffer => Buffer.from(hkdfSync("sha256", secret, "gleamsuite/sys-admin", what, 32));

export class Vault {
  private servers: Server[];
  private readonly key: Buffer;
  private readonly file: string;

  constructor(file: string, secret: string) {
    this.file = file;
    this.key = derive(secret, "keys");
    mkdirSync(path.dirname(file), { recursive: true });
    let text: string | null = null;
    try {
      text = readFileSync(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
    this.servers = text ? (JSON.parse(text) as { servers: Server[] }).servers : [];
  }

  /** Written beside it first, so a power cut never leaves half a file. */
  private save(next: Server[]): void {
    const beside = `${this.file}.new`;
    writeFileSync(beside, JSON.stringify({ v: 1, servers: next }), { mode: 0o600 });
    chmodSync(beside, 0o600);
    renameSync(beside, this.file);
    this.servers = next;
  }

  /** Bound to its server: moved to another entry of the file, it does not open. */
  seal(id: string, text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv).setAAD(Buffer.from(id));
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
  }
  open(server: Pick<Server, "id" | "sealed">): string {
    const all = Buffer.from(server.sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.key, all.subarray(0, 12)).setAAD(Buffer.from(server.id));
    decipher.setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString("utf8");
  }

  of(owner: string): Server[] {
    return this.servers.filter((s) => s.owner === owner);
  }
  get(owner: string, id: string): Server | undefined {
    return this.servers.find((s) => s.owner === owner && s.id === id);
  }
  put(server: Server): void {
    this.save([...this.servers.filter((s) => s.id !== server.id), server].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)));
  }
  /** Changes a part of it, unless it was removed meanwhile. */
  set(id: string, part: Partial<Server>): Server | undefined {
    const now = this.servers.find((s) => s.id === id);
    if (!now) return undefined;
    const next = { ...now, ...part };
    this.save(this.servers.map((s) => (s.id === id ? next : s)));
    return next;
  }
  remove(owner: string, id: string): boolean {
    if (!this.get(owner, id)) return false;
    this.save(this.servers.filter((s) => s.id !== id));
    return true;
  }
}
