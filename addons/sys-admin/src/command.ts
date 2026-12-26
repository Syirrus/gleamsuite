import { randomUUID } from "node:crypto";
import { neverRead } from "./look.ts";
import type { Servers } from "./servers.ts";
import { quote, Trouble } from "./ssh.ts";
import type { Server } from "./vault.ts";

/*
 * Commands that the AI writes. None runs when it is asked for: it is kept here under a number of its own, the person
 * sees it word for word, and their yes brings that number back. What runs is what is kept here, once.
 */

export const MOST_COMMAND = 2_000;
const WAITS = 60 * 60_000;
const MOST_WAITING = 200;
export const MOST_MINUTES = 10;

/** What the person is shown before they say yes. */
export interface Asking {
  id: string;
  server: string;
  serverId: string;
  /** Who it runs as there. */
  user: string;
  command: string;
  /** Through sudo. */
  admin: boolean;
  /** Sudo wants the person's password, and it is not known at the moment. */
  password: boolean;
  why: string;
  warnings: string[];
}
interface Kept {
  owner: string;
  asking: Asking;
  shell: "bash" | "sh";
  way: "plain" | "free" | "password";
  minutes: number;
  until: number;
}

/** Nobody would see these, or they turn around what is seen: the person must be able to read what they agree to. */
const unseen = (c: string): boolean => (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Cn}\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u.test(c) && c !== "\n" && c !== "\t") || (/\p{Zs}/u.test(c) && c !== " ") || c === "\u2800";

export function commandOf(value: unknown): string {
  const command = String(value ?? "").replace(/\r\n?/g, "\n").trim();
  if (!command) throw new Trouble("Say which command.", 400);
  if (command.length > MOST_COMMAND) throw new Trouble(`A command has at most ${MOST_COMMAND} characters, so that a person can read it. Split it into steps.`, 400);
  if ([...command].some(unseen)) throw new Trouble("The command holds characters that a person cannot see. Write it in plain characters.", 400);
  // Spaces that push the rest out of sight.
  if (/[ \t]{40,}|\n\s*\n\s*\n\s*\n/.test(command)) throw new Trouble("The command holds long gaps. Write it without them.", 400);
  return command;
}

const word = (list: string) => new RegExp(`(?:^|[\\s;&|(\`"'/])(?:${list})(?=$|[\\s;&|)\`"'])`);
const RISKS: [RegExp, string][] = [
  [word("rm|rmdir|unlink|shred|truncate"), "It can delete files."],
  [/\bfind\b[\s\S]*\s-delete\b|\brsync\b[\s\S]*\s--delete|\bgit\s+clean\b/, "It can delete files."],
  [new RegExp(`${word("mkfs(?:\\.\\w+)?|mke2fs|wipefs|fdisk|sfdisk|parted|sgdisk|dd|badblocks|cryptsetup|mdadm|lvremove|vgremove|pvremove").source}|>\\s*/dev/(?!null|std|tty|fd)`), "It can overwrite a disk."],
  [/\b(?:zfs|zpool)\s+(?:destroy|rollback|labelclear|create|remove|detach|replace|split|export)\b|\bbtrfs\s+subvolume\s+delete\b/, "It can delete or change storage pools, datasets or snapshots."],
  [/\bdrop\s+(?:database|table|schema|user)\b|\btruncate\s+table\b|\bdelete\s+from\b/i, "It can delete data in a database."],
  [/\b(?:docker|podman)\b[\s\S]*?\s(?:rm|rmi|prune|kill|down|stop)\b/, "It can stop or remove containers."],
  [word("reboot|shutdown|poweroff|halt|init"), "It can restart or switch off the server."],
  [/\bsystemctl\s+(?:[\w=-]+\s+)*(?:stop|restart|disable|mask|isolate|reboot|poweroff|kexec|halt)\b|\bservice\s+\S+\s+(?:stop|restart)\b/, "It can stop a service."],
  [new RegExp(`${word("userdel|deluser|usermod|passwd|chpasswd|visudo|gpasswd|adduser|useradd").source}|/etc/sudoers|authorized_keys`), "It can change who may sign in or what they may do."],
  [new RegExp(`${word("ufw|iptables|ip6tables|nft|firewall-cmd|ifconfig|nmcli|netplan").source}|\\bip\\s+(?:link|addr|route)\\s+(?:set|add|del|flush)|sshd?_config`), "It can change the network or the way in: a mistake can lock you out."],
  [/\b(?:chmod|chown|chgrp|setfacl)\b/, "It can change who may read or change files."],
  [/\b(?:curl|wget|fetch)\b[\s\S]*?\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:ba|z|da)?sh\b[\s\S]*?(?:<\(|\$\()\s*(?:curl|wget)\b/, "It runs a program straight from the internet."],
  [/StrictHostKeyChecking[= ]\s*(?:no|off)\b|\bsshpass\b/i, "It goes to another system without checking that it is the right one, or with a password that others there can read."],
  [/\b(?:base64|xxd|openssl)\b[\s\S]*?(?:-d|--decode|-r|enc)\b[\s\S]*?\|\s*(?:sudo\s+)?\w*sh\b|\beval\b/, "Part of it is hidden from you: it runs something that cannot be read here."],
];
/** What a person should know before a yes. It knows the usual dangers and not every one. */
export function warningsOf(command: string): string[] {
  const found = RISKS.filter(([is]) => is.test(command)).map(([, says]) => says);
  const paths = command.match(/(?:~|\$HOME|\/)[\w./@+-]*/g) ?? [];
  if (paths.some((p) => neverRead(p.replace(/^(?:~|\$HOME)/, "/home/x")) && !/^\/dev\/(?:null|std\w+|tty|fd\/\d)$/.test(p) && !/^\/(?:proc|sys|dev)\//.test(p))) found.push("It can show passwords or keys, and what it shows goes to the AI.");
  return [...new Set(found)];
}

const PROBE = `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"
echo "uid=$(id -u)"; command -v bash >/dev/null 2>&1 && echo bash=yes
if command -v sudo >/dev/null 2>&1; then echo sudo=yes; sudo -n true >/dev/null 2>&1 && echo free=yes; fi; :`;

export interface CommandRan {
  asking: Asking;
  text: string;
  code: number | null;
  late: boolean;
  cut: boolean;
}

export class Commands {
  private readonly servers: Servers;
  private readonly waiting = new Map<string, Kept>();
  constructor(servers: Servers) {
    this.servers = servers;
  }

  /** Keeps a command until its person has seen it. Nothing of it runs. */
  async ask(owner: string, server: Server, o: { command?: unknown; as_admin?: unknown; why?: unknown; minutes?: unknown }, signal?: AbortSignal): Promise<Asking> {
    const command = commandOf(o.command);
    const { out } = await this.servers.run(server, PROBE, { seconds: 15, bytes: 2_000, signal });
    const has = (name: string) => new RegExp(`^${name}=yes$`, "m").test(out);
    const root = /^uid=0$/m.test(out);
    // One that calls sudo itself would wait for a password that nobody can type there.
    const admin = !root && (o.as_admin === true || /(?:^|[\s;&|(])sudo\s/.test(command));
    if (admin && !has("sudo")) throw new Trouble(`There is no sudo on ${server.name}, so nothing can run as administrator over this account. The user can add the server again with an account that is an administrator.`, 409);
    const way = !admin ? "plain" : has("free") ? "free" : "password";
    const now = Date.now();
    for (const [id, k] of this.waiting) if (k.until < now) this.waiting.delete(id);
    if (this.waiting.size >= MOST_WAITING) this.waiting.delete(this.waiting.keys().next().value!);
    const why = [...String(o.why ?? "")].map((c) => (unseen(c) ? " " : c)).join("").replace(/\s+/g, " ").trim().slice(0, 300);
    const asking: Asking = { id: randomUUID(), server: server.name, serverId: server.id, user: server.user, command, admin, password: way === "password" && !this.servers.sudoOf(server), why, warnings: warningsOf(command) };
    this.waiting.set(asking.id, { owner, asking, shell: has("bash") ? "bash" : "sh", way, minutes: Math.min(MOST_MINUTES, Math.max(1, Math.round(Number(o.minutes) || 2))), until: now + WAITS });
    return asking;
  }

  /** The person said yes: runs what they saw, and only once. */
  async run(owner: string, id: unknown, signal?: AbortSignal): Promise<{ server: Server } & CommandRan> {
    const kept = this.waiting.get(String(id));
    if (!kept || kept.owner !== owner) throw new Trouble("This command is not waiting any more, so it did not run. Ask for it again.", 409);
    this.waiting.delete(kept.asking.id);
    if (kept.until < Date.now()) throw new Trouble("The yes came too late, so the command did not run. Ask for it again.", 409);
    const server = this.servers.named(owner, kept.asking.serverId);
    const { command } = kept.asking;
    const password = kept.way === "password" ? this.servers.sudoOf(server) : null;
    if (kept.way === "password" && password === null) throw new Trouble("The password for sudo is not known any more, so the command did not run. Ask for it again.", 409);
    // Never a password as an argument, where others on the server could see it: the script comes in through SSH, and printf is a part of the shell.
    const start = kept.way === "plain" ? "" : kept.way === "free" ? "sudo -n -- " : `printf '%s\\n' ${quote(password!)} | sudo -S -p '' -- `;
    // Sudo may not have wanted the password. What runs must not find it on its input then.
    const script = `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"; export PATH\nexec 2>&1\n${start}${kept.shell} -c ${quote(`exec </dev/null\n${command}`)}`;
    const ran = await this.servers.run(server, script, { seconds: kept.minutes * 60, bytes: 400_000, signal });
    const text = `${ran.out}${ran.err ? `\n${ran.err}` : ""}`;
    return { server, asking: kept.asking, text: password ? text.replaceAll(password, "[hidden]") : text, code: ran.code, late: ran.late, cut: ran.cut };
  }
}
