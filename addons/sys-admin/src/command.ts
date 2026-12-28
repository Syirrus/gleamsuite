import { randomUUID } from "node:crypto";
import { Live, type Running } from "./live.ts";
import { neverRead } from "./look.ts";
import { disguised, onlyReads } from "./reads.ts";
import {
  backScript, changedOf, copyScript, type Door, doorsOf, dropScript, type Entry, filesOf, guardScript, type How, keepScript, lookScript, nowScript, pathsIn, readEntries, stopScript, thereScript, type Undo, Undos, undoScript, wakeScript, watchedBy, type Where,
  WINDOW,
} from "./safe.ts";
import type { Servers } from "./servers.ts";
import { quote, Trouble } from "./ssh.ts";
import type { Server } from "./vault.ts";

/*
 * Commands that the AI writes. None runs when it is asked for: it is kept here under a number of its own, the person
 * sees it word for word, and their yes brings that number back. What runs is what is kept here, once. What makes it
 * safe to try, copies and the way in, is in safe.ts and goes around it here.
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
  /** It deletes, or changes who comes in and how: the person shows that it is them first. */
  sure: boolean;
  /** Files it names, which are copied first, so that it can be taken back. */
  copies: string[];
  /** The server takes it back by itself when nobody can sign in after it. */
  guarded: boolean;
}
type Shell = "bash" | "sh";
type Way = "plain" | "free" | "password";
interface Kept {
  owner: string;
  asking: Asking;
  shell: Shell;
  way: Way;
  root: boolean;
  doors: Door[];
  paths: string[];
  folders: boolean;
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
/** What to look out for, and whether the person has to show that it is them. */
const RISKS: [RegExp, string, true?][] = [
  [word("rm|rmdir|unlink|shred|truncate"), "It can delete files.", true],
  [/\bfind\b[\s\S]*\s-delete\b|\brsync\b[\s\S]*\s--delete|\bgit\s+clean\b/, "It can delete files.", true],
  [new RegExp(`${word("mkfs(?:\\.\\w+)?|mke2fs|wipefs|fdisk|sfdisk|parted|sgdisk|dd|badblocks|cryptsetup|mdadm|lvremove|vgremove|pvremove").source}|>\\s*/dev/(?!null|std|tty|fd)`), "It can overwrite a disk.", true],
  [/\b(?:zfs|zpool)\s+(?:destroy|rollback|labelclear|create|remove|detach|replace|split|export)\b|\bbtrfs\s+subvolume\s+delete\b/, "It can delete or change storage pools, datasets or snapshots.", true],
  [/\bdrop\s+(?:database|table|schema|user)\b|\btruncate\s+table\b|\bdelete\s+from\b/i, "It can delete data in a database.", true],
  [/\b(?:docker|podman)\b[\s\S]*?\s(?:rm|rmi|prune|down)\b/, "It can stop or remove containers.", true],
  [/\b(?:docker|podman)\b[\s\S]*?\s(?:kill|stop)\b/, "It can stop or remove containers."],
  [word("reboot|shutdown|poweroff|halt|init"), "It can restart or switch off the server.", true],
  [/\bsystemctl\s+(?:[\w=-]+\s+)*(?:stop|restart|disable|mask|isolate|reboot|poweroff|kexec|halt)\b|\bservice\s+\S+\s+(?:stop|restart)\b/, "It can stop a service."],
  [new RegExp(`${word("userdel|deluser|usermod|passwd|chpasswd|visudo|gpasswd|adduser|useradd").source}|/etc/sudoers|authorized_keys`), "It can change who may sign in or what they may do.", true],
  [new RegExp(`${word("ufw|iptables|ip6tables|nft|firewall-cmd|ifconfig|nmcli|netplan").source}|\\bip\\s+(?:link|addr|route)\\s+(?:set|add|del|flush)|sshd?_config`), "It can change the network or the way in: a mistake can lock you out.", true],
  [/\b(?:chmod|chown|chgrp|setfacl)\b/, "It can change who may read or change files."],
  [/\b(?:curl|wget|fetch)\b[\s\S]*?\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b|\b(?:ba|z|da)?sh\b[\s\S]*?(?:<\(|\$\()\s*(?:curl|wget)\b/, "It runs a program straight from the internet.", true],
  [/StrictHostKeyChecking[= ]\s*(?:no|off)\b|\bsshpass\b/i, "It goes to another system without checking that it is the right one, or with a password that others there can read."],
  [/\btailscale\s+(?:up|down|logout|set|switch)\b|\bwg-quick\s+down\b|\bwg\s+(?:set|setconf|syncconf)\b|\b(?:systemctl|service|docker|podman)\b[^;&|\n]*\b(?:stop|disable|mask|kill|restart|rm|down)\b[^;&|\n]*\b(?:tailscale|wg-quick|wireguard|openvpn|zerotier)|\bservice\s+(?:tailscale|openvpn|zerotier)\S*\s+(?:stop|restart)\b/, "It can cut the VPN that you may reach the server over. The app cannot bring that back by itself.", true],
  [/\b(?:apt|apt-get|dnf|yum|zypper|pacman|apk|snap|pkg)\b[^;&|\n]*\s(?:remove|purge|autoremove|erase|rm|del|delete|-R\w*)\b[^;&|\n]*\b(?:openssh|dropbear|tailscale|wireguard|sudo)/, "It can remove the way in to the server. The app cannot bring that back by itself.", true],
  [/\b(?:base64|xxd|openssl)\b[\s\S]*?(?:-d|--decode|-r|enc)\b[\s\S]*?\|\s*(?:sudo\s+)?\w*sh\b|\beval\b/, "Part of it is hidden from you: it runs something that cannot be read here.", true],
];
/** Whether it takes more than a tap. One that only shows something never does. */
export const sureOf = (command: string): boolean => !onlyReads(command) && (doorsOf(command).length > 0 || disguised(command) || RISKS.some(([is, , sure]) => sure && is.test(command)));
/** What a person should know before a yes. It knows the usual dangers and not every one. */
export function warningsOf(command: string): string[] {
  const found = RISKS.filter(([is]) => is.test(command)).map(([, says]) => says);
  if (!onlyReads(command) && disguised(command)) found.push("What it runs is not written out plainly, so look closely.");
  const paths = command.match(/(?:~|\$HOME|\/)[\w./@+-]*/g) ?? [];
  if (paths.some((p) => neverRead(p.replace(/^(?:~|\$HOME)/, "/home/x")) && !/^\/dev\/(?:null|std\w+|tty|fd\/\d)$/.test(p) && !/^\/(?:proc|sys|dev)\//.test(p))) found.push("It can show passwords or keys, and what it shows goes to the AI.");
  return [...new Set(found)];
}

const PROBE = `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"
echo "uid=$(id -u)"; command -v bash >/dev/null 2>&1 && echo bash=yes
if command -v sudo >/dev/null 2>&1; then echo sudo=yes; sudo -n true >/dev/null 2>&1 && echo free=yes; fi; :`;

/** What a person can take back, and how it went when they did. */
export interface UndoShown {
  id: string;
  files: { path: string; how: How }[];
}
export interface CommandRan {
  asking: Asking;
  text: string;
  code: number | null;
  late: boolean;
  cut: boolean;
  undo?: UndoShown;
  /** Nobody could sign in after it: why, and whether the server is known to have taken it back. */
  shut?: { why: string; back: boolean };
}
export interface UndoRow extends UndoShown {
  ask?: string;
  at: string;
  undone: boolean;
  sure: boolean;
  /** Sudo wants the password first. */
  password: boolean;
}
export type Undone = { undone: true } | { others: string[] };

/** After it the server is off or starts anew, and the watcher with it. */
const GOES_DOWN = /(?:^|[\s;&|(/])(?:reboot|shutdown|poweroff|halt|init\s+[06])(?=$|[\s;&|)])|\bsystemctl\s+(?:[\w=-]+\s+)*(?:reboot|poweroff|kexec|halt)\b/;
/** Later than its own end: nobody would watch any more. */
const WAITS_FOR = /(?:^|[\s;&|(/])(?:at|batch|nohup|setsid|systemd-run|disown|screen|tmux)(?=$|[\s;&|)])|[^&>|]&\s*(?:$|[\n;)]|[^&>\s])/;
const PATHS = `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"; export PATH`;
const NO_COPY = 60 * 60_000;
const pause = (ms: number) => new Promise((go) => setTimeout(go, ms));

export class Commands {
  private readonly servers: Servers;
  private readonly undos: Undos;
  private readonly at: { window: number; base: string; etc: string };
  private readonly waiting = new Map<string, Kept>();
  /** Where copies could not be written the last time, and why. */
  private readonly full = new Map<string, { until: number; why: string }>();
  /** What runs at this moment, for whoever watches it. */
  private readonly live = new Live();
  /** One undo at a time for each thing that ran. */
  private readonly undoing = new Set<string>();
  constructor(servers: Servers, undos: Undos, at: { window?: number; base?: string; etc?: string } = {}) {
    this.servers = servers;
    this.undos = undos;
    this.at = { window: WINDOW, base: "/var/lib/sys-admin", etc: "/etc", ...at };
  }

  /** Keeps a command until its person has seen it. Nothing of it runs. */
  async ask(owner: string, server: Server, o: { command?: unknown; as_admin?: unknown; why?: unknown; minutes?: unknown }, signal?: AbortSignal): Promise<Asking> {
    const command = commandOf(o.command);
    const reads = onlyReads(command);
    const doors = doorsOf(command);
    if (doors.length && (GOES_DOWN.test(command) || WAITS_FOR.test(command))) {
      throw new Trouble("This changes the way in to the server, so the app checks right after it that one can still sign in, and takes it back if not. That needs a command of its own that is over when it ends: do not restart the server in it, nor leave a part for later or in the background. Split it into steps.", 400);
    }
    const { paths, folders } = reads ? { paths: [], folders: false } : pathsIn(command);
    const { out } = await this.servers.run(server, `${PROBE}${paths.length ? `\n${thereScript(paths)}` : ""}`, { seconds: 15, bytes: 60_000, signal });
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
    const there = [...new Set([...out.matchAll(/^there=(.+)$/gm)].map((m) => m[1]!))].filter((p) => ![...p].some(unseen)).map((p) => p.slice(0, 300)).slice(0, 20);
    const full = this.full.get(server.id);
    const noCopy = !!full && full.until > now;
    const asking: Asking = {
      id: randomUUID(), server: server.name, serverId: server.id, user: server.user, command, admin, password: way === "password" && !this.servers.sudoOf(server), why,
      warnings: [...warningsOf(command), ...(noCopy && there.length ? [`No copy can be made on ${server.name} at the moment, because ${full.why}. So this cannot be undone here.`] : [])],
      sure: sureOf(command), copies: noCopy ? [] : there, guarded: doors.length > 0,
    };
    this.waiting.set(asking.id, { owner, asking, shell: has("bash") ? "bash" : "sh", way, root: root || admin, doors, paths: noCopy ? [] : paths, folders, minutes: Math.min(MOST_MINUTES, Math.max(1, Math.round(Number(o.minutes) || 2))), until: now + WAITS });
    return asking;
  }

  /** A script as it goes to the server, with the rights it needs. */
  private wrap(server: Server, way: Way, shell: Shell, script: string): { script: string; password: string | null } {
    const password = way === "password" ? this.servers.sudoOf(server) : null;
    if (way === "password" && password === null) throw new Trouble("The password for sudo is not known any more, so the command did not run. Ask for it again.", 409);
    // Never a password as an argument, where others on the server could see it: the script comes in through SSH, and printf is a part of the shell.
    const start = way === "plain" ? "" : way === "free" ? "sudo -n -- " : `printf '%s\\n' ${quote(password!)} | sudo -S -p '' -- `;
    // Sudo may not have wanted the password. What runs must not find it on its input then.
    return { script: `${PATHS}\nexec 2>&1\n${start}${shell} -c ${quote(`exec </dev/null\n${script}`)}`, password };
  }
  /** One of the app's own scripts, with the same rights. */
  private async own(server: Server, way: Way, script: string, seconds = 40): Promise<string> {
    return (await this.servers.run(server, this.wrap(server, way, "sh", script).script, { seconds, bytes: 400_000 })).out;
  }

  /** Has the server take back what follows, unless somebody can sign in after it. */
  private async watch(server: Server, way: Way, w: Where, doors: Door[], minutes: number): Promise<void> {
    const out = await this.own(server, way, guardScript(w, { doors, user: server.user, minutes, window: this.at.window }));
    if (/^watched$/m.test(out)) return;
    const why = /^no\t(.*)$/m.exec(out)?.[1] ?? "nothing came back";
    throw new Trouble(`This changes the way in to ${server.name}, and the app could not make sure that it is taken back when nobody can sign in after it: ${why.slice(0, 200)}. So it did not run.`, 409);
  }

  /** Tries the way in with a connection of its own, the one that is open says nothing about it. */
  private async tryDoor(server: Server, way: Way, w: Where): Promise<CommandRan["shut"]> {
    let why: string;
    let no = 0;
    const patience = Date.now() + Math.min(45_000, this.at.window * 600);
    for (;;) {
      try {
        const said = await this.servers.fresh(server, this.wrap(server, way, "sh", keepScript(w)).script, 20);
        if (/^kept$/m.test(said)) return undefined;
        if (/^late$/m.test(said)) return { why: "it took too long", back: true };
        why = /^busy$/m.test(said) ? "the command did not end, so nothing could be said about what it leaves behind" : way === "plain" ? "signing in worked, but nothing could be run" : `signing in worked, but sudo did not let “${server.user}” work as administrator any more`;
        no++;
      } catch (err) {
        // By the name it has here: the address is not for the AI, which reads this too.
        why = err instanceof Trouble ? err.message.split(". ")[0]!.replace(/\.$/, "").replaceAll(server.host, server.name) : "the connection broke off";
        // A refused key is tried once more and not again: many in a row get an address blocked.
        if (err instanceof Trouble && err.status === 422) no++;
      }
      if (no >= 2 || Date.now() > patience) break;
      await pause(Math.min(3_000, this.at.window * 40));
    }
    // It need not wait for its time, if the connection that is still open can say so.
    await this.own(server, way, nowScript(w), 10).catch(() => "");
    for (const end = Date.now() + (this.at.window + 60) * 1000; Date.now() < end; ) {
      await pause(Math.min(3_000, this.at.window * 40));
      const said = await this.servers.fresh(server, this.wrap(server, way, "sh", backScript(w)).script, 15).catch(() => "");
      if (/^back$/m.test(said)) return { why, back: true };
    }
    return { why, back: false };
  }

  /** What a command wrote so far, for the person who said yes to it. Null once it is over. */
  running(owner: string, server: string, id: string): Running | null {
    this.servers.named(owner, server);
    return this.live.now(id, owner);
  }

  /** The person said yes: runs what they saw, and only once. */
  async run(owner: string, id: unknown, signal?: AbortSignal, next: readonly string[] = []): Promise<{ server: Server } & CommandRan> {
    // Those that follow got the same yes. They wait for this one, which may take longer than a yes or a password is good for.
    for (const later of next) {
      const kept = this.waiting.get(later);
      if (!kept || kept.owner !== owner || kept.until < Date.now()) continue;
      kept.until = Date.now() + WAITS;
      if (kept.asking.admin) this.servers.sudoOf(this.servers.named(owner, kept.asking.serverId));
    }
    // A second try with the same number is refused, and must not end what the first shows.
    const first = this.waiting.get(String(id))?.owner === owner;
    try {
      return await this.runs(owner, id, signal);
    } finally {
      if (first) this.live.end(String(id));
    }
  }
  private async runs(owner: string, id: unknown, signal?: AbortSignal): Promise<{ server: Server } & CommandRan> {
    const kept = this.waiting.get(String(id));
    if (!kept || kept.owner !== owner) throw new Trouble("This command is not waiting any more, so it did not run. Ask for it again.", 409);
    this.waiting.delete(kept.asking.id);
    if (kept.until < Date.now()) throw new Trouble("The yes came too late, so the command did not run. Ask for it again.", 409);
    const { asking, way, doors, root } = kept;
    const server = this.servers.named(owner, asking.serverId);
    const w: Where = { root, base: this.at.base, etc: this.at.etc, id: Undos.id() };
    // Said before anything is done for it.
    this.wrap(server, way, kept.shell, "");

    let before: Omit<Entry, "now">[] = [];
    if (kept.paths.length) {
      const out = await this.own(server, way, copyScript(w, kept));
      const no = /^no\t(.*)$/m.exec(out)?.[1];
      if (no !== undefined) {
        this.full.set(server.id, { until: Date.now() + NO_COPY, why: no.slice(0, 200) });
        // They were told that it can be undone, so it does not run without that.
        if (asking.copies.length) throw new Trouble(`No copy of the files could be made on ${server.name}: ${no.slice(0, 200)}. So the command did not run. If the user wants it anyway, ask for it again: they are then told that it cannot be undone.`, 409);
      } else before = readEntries(out);
    }
    const never = async (script: string) => void (await this.own(server, way, script, 15).catch(() => ""));
    if (doors.length) await this.watch(server, way, w, doors, kept.minutes).catch(async (err: unknown) => (await never(dropScript(w)), Promise.reject(err)));
    if (signal?.aborted) {
      await never(`${doors.length ? `${keepScript(w)}\n` : ""}${dropScript(w)}`);
      signal.throwIfAborted();
    }

    const { script, password } = this.wrap(server, way, kept.shell, `${doors.length ? `${watchedBy(w)}\n` : ""}${asking.command}`);
    // From here on it is seen through to its end, also when nobody waits for the answer any more.
    let ran: Awaited<ReturnType<Servers["run"]>>;
    let broke: unknown;
    this.live.begin(asking.id, owner, password);
    try {
      ran = await this.servers.run(server, script, { seconds: kept.minutes * 60, bytes: 400_000, signal, heard: (part) => this.live.hear(asking.id, part) });
    } catch (err) {
      if (!doors.length) throw err;
      broke = err;
      ran = { out: "", err: "", code: null, late: false, cut: false };
    }
    // Nobody waits any more, but on the server it may still be at it, and close the way in after it was tried.
    if (doors.length && ran.code === null) await this.own(server, way, stopScript(w), 15).catch(() => "");
    const shut = doors.length ? await this.tryDoor(server, way, w) : undefined;
    if (doors.length) this.servers.anew(server);
    if (broke && !shut) throw broke;
    const undo = before.length ? await this.note(owner, server, kept, w, before).catch(() => undefined) : undefined;
    if (!undo && (before.length || doors.length) && shut?.back !== false) await this.own(server, way, dropScript(w), 15).catch(() => "");
    const text = `${ran.out}${ran.err ? `\n${ran.err}` : ""}`;
    return { server, asking, text: password ? text.replaceAll(password, "[hidden]") : text, code: ran.code, late: ran.late, cut: ran.cut, ...(undo ? { undo } : {}), ...(shut ? { shut } : {}) };
  }

  /** Looks what the command changed of the files it named, and keeps that for an undo. */
  private async note(owner: string, server: Server, kept: Kept, w: Where, before: Omit<Entry, "now">[]): Promise<UndoShown | undefined> {
    const entries = changedOf(before, await this.own(server, kept.way, lookScript(w, before)));
    if (!entries.length) return undefined;
    this.undos.put({ id: w.id, ask: kept.asking.id, owner, serverId: server.id, root: kept.root, shell: kept.shell, way: kept.way, entries, doors: kept.doors, sure: kept.asking.sure, at: Date.now() });
    return { id: w.id, files: filesOf(entries).slice(0, 40) };
  }

  /* ---- taking back, only ever by the person's own hand ---- */

  private async wayOf(undo: Undo, server: Server): Promise<Way> {
    if (undo.way === "plain") return "plain";
    if (undo.way === "password") return "password";
    // Sudo may ask for a password by now.
    return /^free=yes$/m.test((await this.servers.run(server, PROBE, { seconds: 15, bytes: 2_000 })).out) ? "free" : "password";
  }
  undosOf(owner: string, serverId: string): UndoRow[] {
    const server = this.servers.named(owner, serverId);
    return this.undos
      .of(owner)
      .filter((u) => u.serverId === serverId)
      .reverse()
      .map((u) => ({ id: u.id, ...(u.ask ? { ask: u.ask } : {}), files: filesOf(u.entries).slice(0, 40), at: new Date(u.at).toISOString(), undone: !!u.undone, sure: u.sure, password: u.way === "password" && !this.servers.sudoOf(server) }));
  }

  /** Puts the files back. When one was changed since, it says which and does nothing, until they say so once more. */
  async undo(owner: string, serverId: string, id: unknown, anyway: boolean): Promise<Undone> {
    const server = this.servers.named(owner, serverId);
    const undo = this.undos.of(owner).find((u) => u.id === id && u.serverId === serverId);
    if (!undo) throw new Trouble("This cannot be undone any more. Copies are kept for 30 days.", 404);
    if (undo.undone) return { undone: true };
    if (this.undoing.has(undo.id)) throw new Trouble("This is being undone already.", 409);
    this.undoing.add(undo.id);
    try {
      const way = await this.wayOf(undo, server);
      if (way === "password" && this.servers.sudoOf(server) === null) throw new Trouble(`Type in the password of “${server.user}” first.`, 409);
      const w: Where = { root: undo.root, base: this.at.base, etc: this.at.etc, id: undo.id };
      const guard: Where = { ...w, id: Undos.id() };
      if (undo.doors.length) await this.watch(server, way, guard, undo.doors, 2);
      const back = undoScript(w, undo.entries, anyway);
      const wake = undo.doors.length || undo.entries.some((e) => e.path.startsWith("/etc/systemd/")) ? wakeScript(undo.doors) : "";
      const out = await this.own(server, way, undo.doors.length ? `${watchedBy(guard)}\nO=$(${back}\n)\nprintf '%s\\n' "$O"\ncase "$O" in *back*) ${wake || ":"};; esac` : `${back}\n${wake}`, 100).catch((err: unknown) => {
        if (!undo.doors.length) throw err;
        return "";
      });
      if (undo.doors.length) {
        const shut = await this.tryDoor(server, way, guard);
        this.servers.anew(server);
        if (shut) throw new Trouble(`With the old files nobody could sign in to ${server.name}: ${shut.why}. ${shut.back ? "So everything stays as it was before you tapped Undo." : "The server should put them away again by itself within a few minutes."}`, 409);
        await this.own(server, way, dropScript(guard), 15).catch(() => "");
      }
      const named = (what: string) => [...out.matchAll(new RegExp(`^${what}\\t(.+)$`, "gm"))].map((m) => m[1]!.slice(0, 900));
      if (/^gone$/m.test(out)) throw new Trouble(`The copies are not on ${server.name} any more, so this cannot be undone.`, 410);
      if (named("other").length) return { others: named("other").slice(0, 40) };
      if (named("left").length) throw new Trouble(`This could not be put back in full: ${named("left").slice(0, 5).join(", ")}. The copies are still there.`, 409);
      if (!/^back$/m.test(out)) throw new Trouble(`${server.name} did not say whether it worked. Look at the files before you try again.`);
      this.undos.done(undo.id);
      return { undone: true };
    } finally {
      this.undoing.delete(undo.id);
    }
  }
  forget(serverId: string): void {
    this.undos.forget(serverId);
    this.full.delete(serverId);
  }
}
