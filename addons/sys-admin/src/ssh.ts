import { createHash } from "node:crypto";
import ssh2, { type AuthHandlerMiddleware, type Client as SshClient, type ConnectConfig, type ServerHostKeyAlgorithm } from "ssh2";

const { Client, utils } = ssh2;

/*
 * Talking to a server. Commands go to a plain shell there as its input, so whichever shell the person uses never reads
 * them, and nothing has to be quoted twice.
 */

/** Something that a person can read and act on. */
export class Trouble extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

export interface Place {
  host: string;
  port: number;
}
export type SignIn = { key: string; passphrase?: string } | { password: string };

const PATIENCE = 15_000;

export const fingerprintOf = (hostKey: Buffer): string => `SHA256:${createHash("sha256").update(hostKey).digest("base64").replace(/=+$/, "")}`;

/** What kind of key it is, as its first field says: ssh-ed25519, ecdsa-sha2-nistp256, ssh-rsa. */
export const kindOf = (hostKey: Buffer): string => hostKey.subarray(4, 4 + hostKey.readUInt32BE(0)).toString("latin1");
/** The file on the server that this key is in, for comparing the fingerprint there. */
export const keyFileOf = (hostKey: Buffer): string => {
  const kind = kindOf(hostKey);
  return `/etc/ssh/ssh_host_${kind.includes("ed25519") ? "ed25519" : kind.includes("ecdsa") ? "ecdsa" : kind.includes("dss") ? "dsa" : "rsa"}_key.pub`;
};
/** A server with several keys must show the one that was confirmed. */
const algorithmsFor = (hostKey: Buffer): ServerHostKeyAlgorithm[] => {
  const kind = kindOf(hostKey);
  return (kind === "ssh-rsa" ? ["rsa-sha2-512", "rsa-sha2-256", "ssh-rsa"] : [kind]) as ServerHostKeyAlgorithm[];
};

const where = ({ host, port }: Place) => (port === 22 ? host : `${host}, port ${port}`);

/** What went wrong, in words that say what to do. */
function explain(err: Error & { level?: string; code?: string }, place: Place, user: string): Trouble {
  const at = where(place);
  if (err instanceof Trouble) return err;
  if (err.level === "client-authentication") return new Trouble(`${at} did not let “${user}” in. Check the user name, and that the key or password belongs to it.`, 422);
  switch (err.code) {
    case "ENOTFOUND":
    case "EAI_AGAIN":
      return new Trouble(`Nothing is known under the name ${place.host}. Check the spelling, or use its IP address. Names from Tailscale may need the full name or the 100.… address.`);
    case "ECONNREFUSED":
      return new Trouble(`${place.host} is there, but does not take SSH connections on port ${place.port}. Check that SSH is switched on, and its port.`);
    case "EHOSTUNREACH":
    case "ENETUNREACH":
    case "ETIMEDOUT":
      return new Trouble(`${at} did not answer. Check the address, that the server is on, and that a firewall lets SSH through.`);
  }
  if (err.level === "client-timeout") return new Trouble(`${at} did not answer in time. Check the address, that the server is on, and that a firewall lets SSH through.`);
  if (/no matching/i.test(err.message)) return new Trouble(`${at} only speaks an old kind of SSH that is not safe any more, so it was not used.`);
  if (err.level === "protocol" || /handshake|protocol|identification/i.test(err.message)) return new Trouble(`What answers at ${at} does not speak SSH as it should.`);
  if (err.level === "client-socket" || err.code === "ECONNRESET" || err.code === "EPIPE") return new Trouble(`The connection to ${at} broke off. Some servers block an address for a while after several tries.`);
  return new Trouble(`${at} could not be reached: ${err.message}`);
}

/** The key that a server shows, without signing in. */
export function askHostKey(place: Place): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let key: Buffer | null = null;
    const end = (err?: Error) => {
      client.removeAllListeners();
      client.on("error", () => {});
      client.end();
      if (key) resolve(key);
      else reject(explain(err ?? new Error("it closed the connection"), place, ""));
    };
    client.on("error", end).on("close", () => end());
    client.connect({
      ...place, username: "nobody", readyTimeout: PATIENCE,
      hostVerifier: (shown: Buffer) => {
        key = Buffer.from(shown);
        // Seen is enough: nothing is said to a server that nobody confirmed.
        return false;
      },
    });
  });
}

/** Tries a password in one way only. Every wrong one counts on the server, and a few of them get an address blocked. */
function once(username: string, password: string): AuthHandlerMiddleware {
  let step = 0;
  return (left, _partly, next) => {
    step++;
    if (step === 1) return next({ type: "none", username });
    const ways = (left ?? []) as unknown as string[];
    if (step === 2 && ways.includes("password")) return next({ type: "password", username, password });
    if (step === 2 && ways.includes("keyboard-interactive")) return next({ type: "keyboard-interactive", username, prompt: (_name, _about, _lang, asked, answer) => answer(asked.map((q) => (!q.echo && /pass/i.test(q.prompt) ? password : ""))) });
    // There is no other way: false ends it.
    (next as unknown as (way: false) => void)(false);
  };
}

/** Signs in. The server has to show the key that was confirmed, or nothing is sent to it. */
export function signIn(place: Place, user: string, by: SignIn, hostKey: Buffer): Promise<SshClient> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let other = false;
    const fail = (err: Error) => {
      client.removeAllListeners();
      client.on("error", () => {});
      client.end();
      reject(
        other
          ? new Trouble(`${where(place)} shows another key than the one you confirmed. Either it was set up anew, or something else answers in its place. Nothing was sent to it. Remove it here and add it again if you know why.`, 409)
          : explain(err, place, user),
      );
    };
    client.on("error", fail).on("close", () => fail(new Error("it closed the connection")));
    client.on("ready", () => {
      client.removeAllListeners("error").removeAllListeners("close");
      client.on("error", () => client.end());
      // Commands are small, and wait for each other: nothing is held back to be sent together.
      client.setNoDelay(true);
      resolve(client);
    });
    const config: ConnectConfig = {
      ...place, username: user, readyTimeout: PATIENCE, keepaliveInterval: 15_000, keepaliveCountMax: 3,
      algorithms: { serverHostKey: algorithmsFor(hostKey) },
      hostVerifier: (shown: Buffer) => {
        other = !shown.equals(hostKey);
        return !other;
      },
      ...("password" in by ? { authHandler: once(user, by.password) } : { privateKey: by.key, ...(by.passphrase ? { passphrase: by.passphrase } : {}) }),
    };
    try {
      client.connect(config);
    } catch (err) {
      fail(err as Error);
    }
  });
}

export interface Ran {
  out: string;
  err: string;
  code: number | null;
  /** There was more than was taken. */
  cut: boolean;
  late: boolean;
}

/** Runs a script on the server. Its output is given piece by piece to `take` when there is one, and kept otherwise. `heard` is told of it as well. */
export function run(client: SshClient, script: string, o: { seconds: number; bytes: number; signal?: AbortSignal; take?: (part: Buffer) => void; heard?: (part: Buffer) => void }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    client.exec("env LC_ALL=C sh -s", (err, channel) => {
      if (err) return reject(new Trouble(`The server did not let a command run: ${err.message}`));
      const out: Buffer[] = [];
      let size = 0;
      let said = "";
      let code: number | null = null;
      let [cut, late, over] = [false, false, false];
      const end = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", stop);
        resolve({ out: Buffer.concat(out).toString("utf8"), err: said, code, cut, late });
      };
      const stop = () => {
        try {
          channel.signal("KILL");
        } catch {
          /* not every server takes that */
        }
        channel.close();
        end();
      };
      const timer = setTimeout(() => {
        late = true;
        stop();
      }, o.seconds * 1000);
      if (o.signal?.aborted) return stop();
      o.signal?.addEventListener("abort", stop, { once: true });
      channel.on("data", (part: Buffer) => {
        if (over) return;
        const room = o.bytes - size;
        const taken = part.length > room ? part.subarray(0, room) : part;
        size += taken.length;
        o.heard?.(taken);
        if (o.take) o.take(taken);
        else out.push(taken);
        if (part.length > room) {
          cut = true;
          stop();
        }
      });
      channel.stderr.on("data", (part: Buffer) => {
        if (said.length < 4_000) said += part.toString("utf8");
      });
      channel.on("exit", (n: number | null) => (code = n));
      channel.on("close", end);
      channel.on("error", end);
      // All of it is read before any of it runs, and what runs cannot read the rest as its own input.
      channel.end(`main() {\n${script}\n}\nmain </dev/null\n`);
    });
  });
}

/** A word as the shell takes it, whatever is in it. */
export const quote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

export function makeKey(): { key: string; publicKey: string } {
  // About one in 200 comes out broken: ssh2 leaves out a zero that the key begins with. So each is read back first.
  for (let tries = 0; tries < 20; tries++) {
    const pair = utils.generateKeyPairSync("ed25519", { comment: "sys-admin" });
    const parsed = utils.parseKey(pair.private);
    const key = Array.isArray(parsed) ? parsed[0] : parsed;
    const shown = utils.parseKey(pair.public);
    const half = Array.isArray(shown) ? shown[0] : shown;
    if (!key || key instanceof Error || !half || half instanceof Error || !key.getPublicSSH().equals(half.getPublicSSH())) continue;
    return { key: pair.private, publicKey: pair.public.trim() };
  }
  throw new Trouble("No key could be made for this server. Try again.");
}

/** Checks a key that a person brought, and gives its public half. */
export function readKey(text: string, passphrase?: string): string {
  // Copied from a page, line breaks may have come along in another form.
  const parsed = utils.parseKey(text, passphrase);
  if (parsed instanceof Error) {
    if (/no passphrase given|encrypted.*passphrase/i.test(parsed.message)) throw new Trouble("This key has a passphrase. Type it in below the key.", 400);
    if (/bad passphrase|integrity|decrypt|bad decrypt/i.test(parsed.message)) throw new Trouble("The passphrase does not open this key.", 400);
    throw new Trouble("This is not a private key that can be read. It begins with a line such as -----BEGIN OPENSSH PRIVATE KEY-----", 400);
  }
  const key = Array.isArray(parsed) ? parsed[0]! : parsed;
  if (!key.isPrivateKey()) throw new Trouble("This is the public half of a key. Signing in takes the private one, usually the file without .pub at its end.", 400);
  return `${key.type} ${key.getPublicSSH().toString("base64")} sys-admin`;
}

/** Puts the public key on the server for this user, unless it is there. */
export const allowKey = (publicKey: string): string => {
  const line = quote(publicKey);
  return `umask 077
mkdir -p "$HOME/.ssh" && touch "$HOME/.ssh/authorized_keys" || exit 1
grep -qxF ${line} "$HOME/.ssh/authorized_keys" && exit 0
if [ -s "$HOME/.ssh/authorized_keys" ] && [ -n "$(tail -c 1 "$HOME/.ssh/authorized_keys")" ]; then echo >> "$HOME/.ssh/authorized_keys"; fi
printf '%s\\n' ${line} >> "$HOME/.ssh/authorized_keys"`;
};
