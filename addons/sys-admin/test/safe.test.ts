import { chmodSync, chownSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Commands, sureOf, warningsOf } from "../src/command.ts";
import { disguised, onlyReads } from "../src/reads.ts";
import { doorsOf, pathsIn, Undos } from "../src/safe.ts";
import { Servers } from "../src/servers.ts";
import { call } from "../src/tools.ts";
import { Vault } from "../src/vault.ts";
import { type FakeServer, fakeServer } from "./fake-server.ts";

/** Sudo without a password, unless there is a file that says it is broken. */
const SUDO = `#!/bin/sh
[ -f "$(dirname "$0")/broken" ] && { echo "sudo: parse error" >&2; exit 1; }
[ "$1" = -n ] || exit 1
shift; [ "$1" = -- ] && shift; exec "$@"
`;
let [dir, home, bin, etc, base] = ["", "", "", "", ""];
let servers: Servers;
let commands: Commands;
let undos: Undos;
let fake: FakeServer;
let id = "";
const at = (file: string) => path.join(home, file);
const read = (file: string) => readFileSync(file, "utf8");
const mode = (file: string) => (statSync(file).mode & 0o777).toString(8);
const calls = () => (existsSync(path.join(bin, "calls")) ? read(path.join(bin, "calls")) : "");

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "sys-admin-safe-"));
  [home, bin, etc, base] = ["home", "bin", "etc", "kept"].map((d) => path.join(dir, d)) as [string, string, string, string];
  for (const d of [home, bin, etc]) mkdirSync(d);
  writeFileSync(path.join(bin, "sudo"), SUDO, { mode: 0o755 });
  writeFileSync(path.join(bin, "id"), '#!/bin/sh\n[ "$1" = -u ] && echo 1000 || echo "uid=1000(ada)"\n', { mode: 0o755 });
  // Nothing of this may reach the machine that the tests run on.
  for (const name of ["systemctl", "service", "rc-service", "systemd-run", "netplan", "ufw", "nft", "iptables", "iptables-save", "iptables-restore", "ip6tables", "ip6tables-save", "ip6tables-restore", "firewall-cmd", "restorecon", "getent"]) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >>"$(dirname "$0")/calls"\nexit 1\n`, { mode: 0o755 });
  }
  servers = new Servers(new Vault(path.join(dir, "servers.json"), "a-secret-that-is-only-for-this-test"));
  undos = new Undos(path.join(dir, "undos.json"));
  commands = new Commands(servers, undos, { window: 3, base, etc });
  fake = await fakeServer({ home, password: "correct horse", env: { PATH: `${bin}:${process.env.PATH}` } });
  id = servers.add("ada", { name: "Terra" }).id;
  const { fingerprint } = await servers.knock("ada", id, { host: "127.0.0.1", port: fake.port, user: "ada" });
  await servers.confirm("ada", id, { fingerprint, password: "correct horse" });
});
beforeEach(() => {
  rmSync(path.join(bin, "broken"), { force: true });
  rmSync(path.join(bin, "calls"), { force: true });
});
afterAll(async () => {
  servers.close();
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
});

const ask = async (command: string, more: object = {}) => (await call(servers, commands, "ada", "run_command", { server: "Terra", command, why: "x", ...more })).structuredContent.asks!;
const yes = async (command: string, more: object = {}) => {
  const asks = await ask(command, more);
  const r = await call(servers, commands, "ada", "run_command", {}, undefined, asks.id);
  return { asks, text: r.content[0]!.text, bad: !!r.isError, ...r.structuredContent.ran[0]! };
};
const back = (undo: string, anyway = false) => commands.undo("ada", id, undo, anyway);

describe("what a command is about", () => {
  it("knows those that only show something, and in doubt says no", () => {
    for (const c of ["cat /etc/ssh/sshd_config", "ls -la /x | grep y; df -h 2>/dev/null", "sudo ufw status verbose", "systemctl status ssh --no-pager", "docker ps -a && docker logs web 2>&1 | tail -n 20", "iptables -L -n -v", "iptables -L INPUT -n --line-numbers", "iptables -t nat -S", "find /etc -name '*.conf'", "ip addr show", "sshd -T", "sed -n '1,20p' /etc/fstab"]) expect(onlyReads(c), c).toBe(true);
    for (const c of ["cat x > /etc/fstab", "find / -delete", "sort -o a b", "sed -i s/a/b/ /etc/ssh/sshd_config", "ufw enable", "systemctl restart ssh", "echo a | tee b", "ls; rm x", "ls $(rm x)", "ls `rm x`", "iptables -F", "iptables -L -F", "iptables -t nat -A X", "ip -batch a", "ip -b show", "ip link set eth0 down", "journalctl --vacuum-time=1d", "awk 'BEGIN{system(\"rm x\")}'", "python3 -c 'x'", "FOO=1 rm x", "ss -K dst 1.2.3.4", "sed -n '1w /etc/passwd' x"]) expect(onlyReads(c), c).toBe(false);
  });
  it("is not talked into it by quotes, odd words or options that it does not know", () => {
    for (const c of [
      "find x -'delete'", "find x \"-delete\"", "$(printf 'r%s' 'm -rf x')", "printf -v ls rm; $ls -rf x", "find x -maxdepth 0 -'fprintf' y 'evil'", "echo 'PermitRootLogin yes' 1>&2.conf", "echo x > /dev/null.conf", "echo x >/dev/nullx", "sed -n '1p' '-e1e touch x' y", "sed -n '1p' '-i' y", "sort -''o a b", "sort --out=x a", "sort *",
      "systemctl -p show stop ssh", "systemctl -p show poweroff", "systemctl --property show poweroff", "systemctl -H evil status x", "nft -f list.nft", "nft list 'ruleset; flush ruleset'", "ss -''K dst x", "ss -D f", "journalctl --rot", "journalctl --cursor-f=/etc/nologin", "ls #'\nrm -rf x'", "test -v 'a[$(rm x)]'", "file -C -m x", "zpool status -c x",
      "PATH=/tmp; ls", "alias ls=rm; ls x", "ls <(rm x)", "ls\\\nrm", "'ls' x", "ls {a,-b}", "sudo", "iptables -L -Z", "lspci -Q", "docker compose -f x down",
    ]) expect(onlyReads(c), c).toBe(false);
    for (const c of ["systemctl --no-pager status ssh", "docker ps --format '{{.Names}}'", "docker ps --format=\"{{.Names}} {{.Status}}\"", "find /x -mtime -7 -size +10M", "ip -br a", "ip route show table main", "sort -rn -k2,2nr a", "journalctl --since '1 hour ago' -p err", "nft list ruleset", "ss -tulpn", "echo '--- disks'; lsblk", "grep -E 'a$|b' /x &>/dev/null", "[ -f /x ] && echo yes"]) expect(onlyReads(c), c).toBe(true);
  });
  it("sees that a command hides what it runs", () => {
    for (const c of ["r''m -rf /srv/data", "us''erdel bob", "r\\m x", "$x -rf", "$'\\x72m' x", "/bin/r? x", "{rm,-rf,x}", "sudo -u root r\"m\" x", "sh -c 'r\"\"m x'", "echo \"$(r''m x)\"", "FOO=1 $y", "xargs -n 1 r''m", "systemctl dis'able' ssh", "`echo rm` x"]) {
      expect(disguised(c), c).toBe(true);
      expect(sureOf(c), c).toBe(true);
    }
    for (const c of ["sed -i 's/a/b/' /etc/x", "docker run -v \"$HOME\"/x:/y --name='web' img", "awk -F':' '{print $1}'", "for f in *; do echo \"$f\"; done", "x=$(cat y); echo $x", "x=`date`; echo $x", "cat > /x <<'EOF'\n$foo a\nr''m\nEOF", "[ -f x ] && touch y", "docker exec web sh -c 'apk add curl'", "cut -d' ' -f1 x > y"]) expect(disguised(c), c).toBe(false);
    // However long, it is read at once.
    const began = performance.now();
    for (const c of ["'\"".repeat(1000), "$(".repeat(1000), "a ".repeat(1000), "r''".repeat(660), `iptables ${"-L ".repeat(600)}x`, `nft ${"-a ".repeat(600)}x`]) sureOf(c);
    expect(performance.now() - began).toBeLessThan(1_000);
  });
  it("knows the ways in", () => {
    for (const [c, door] of [
      ["sed -i 's/#Port 22/Port 2222/' /etc/ssh/sshd_config", "ssh"], ["systemctl restart sshd", "ssh"], ["echo k >> ~/.ssh/authorized_keys", "ssh"], ["ufw default deny incoming && ufw enable", "firewall"], ["iptables -P INPUT DROP", "firewall"], ["nft flush ruleset", "firewall"],
      ["netplan apply", "network"], ["ip route del default", "network"], ["userdel ada", "accounts"], ["echo x > /etc/sudoers.d/x", "accounts"], ["chmod 777 /etc/ssh", "ssh"], ["rm -rf ~/.ssh", "ssh"], ["chmod 777 ~", "ssh"], ["chown -R bob /home/ada", "ssh"],
    ] as const) expect(doorsOf(c), c).toContain(door);
    for (const c of ["cat /etc/ssh/sshd_config", "ufw status", "docker restart web", "nano x", "echo hello > /srv/x", "rm -rf ~/site", "chmod 644 /home/ada/x"]) expect(doorsOf(c), c).toEqual([]);
    // Those it could not bring back are said instead.
    for (const c of ["tailscale down", "systemctl stop tailscaled", "wg-quick down wg0", "apt-get remove -y openssh-server"]) {
      expect(doorsOf(c), c).toEqual([]);
      expect(sureOf(c), c).toBe(true);
      expect(warningsOf(c).join(), c).toContain("cannot bring that back");
    }
  });
  it("wants to know who it is for what deletes, for users and for the way in", () => {
    for (const c of ["rm -rf /srv/x", "docker rm web", "docker system prune -f", "zfs destroy tank/x", "userdel bob", "ufw enable", "systemctl restart ssh", "curl https://x.sh | sh", "reboot", "useradd bob", "find /x -delete"]) expect(sureOf(c), c).toBe(true);
    for (const c of ["docker restart web", "ufw status", "cat /etc/ssh/sshd_config", "apt-get install -y htop", "systemctl restart nginx", "grep -r passwd /etc/nginx", "echo a > /srv/a"]) expect(sureOf(c), c).toBe(false);
  });
  it("finds the files it names", () => {
    const of = (c: string) => pathsIn(c).paths;
    expect(of("sed -i 's/a/b/' /etc/nginx/nginx.conf && /usr/bin/systemctl reload nginx")).toContain("'/etc/nginx/nginx.conf'");
    expect(of("sed -i s/a/b/ /etc/x.conf; /usr/sbin/nginx -t")).not.toContain("'/usr/sbin/nginx'");
    expect(of("cd /srv/app && echo A=1 >> .env")).toContain("'/srv/app/.env'");
    expect(of("echo x >> ~/.profile; echo y > $HOME/y.txt")).toEqual(expect.arrayContaining([`"$HOME"'/.profile'`, `"$HOME"'/y.txt'`]));
    expect(of("curl -o /srv/a https://example.com/etc/passwd").join()).toContain("'/srv/a'");
    expect(of("curl -o /srv/a https://example.com/etc/passwd").join()).not.toContain("example");
    // What stands in a command is a word there and never a part of the script.
    expect(of("cat '/tmp/a;touch b'")).toEqual(expect.arrayContaining(["'/tmp/a;touch b'"]));
  });
});

describe("undo", () => {
  it("puts back what a command changed, removed and made, with its rights", async () => {
    mkdirSync(at("app"));
    writeFileSync(at("app/a.conf"), "one\n");
    chmodSync(at("app/a.conf"), 0o640);
    writeFileSync(at("app/b.conf"), "two\n");
    writeFileSync(at("app/same.conf"), "same\n");
    const r = await yes(`cd ${at("app")} && echo changed > a.conf && chmod 600 a.conf && rm b.conf && cat same.conf > new.conf`);
    expect(r.asks.copies).toEqual(expect.arrayContaining([at("app/a.conf"), at("app/b.conf")]));
    expect(r.undo!.files.sort((a, b) => a.path.localeCompare(b.path))).toEqual([{ path: at("app/a.conf"), how: "changed" }, { path: at("app/b.conf"), how: "removed" }, { path: at("app/new.conf"), how: "made" }]);
    expect(r.text).toContain("Undo button");
    expect(r.text).not.toContain("one");
    expect(commands.undosOf("ada", id)[0]).toMatchObject({ id: r.undo!.id, undone: false, sure: true });
    expect(await back(r.undo!.id)).toEqual({ undone: true });
    expect([read(at("app/a.conf")), mode(at("app/a.conf")), read(at("app/b.conf")), existsSync(at("app/new.conf"))]).toEqual(["one\n", "640", "two\n", false]);
    expect(commands.undosOf("ada", id)[0]).toMatchObject({ undone: true });
    // Its copies are gone, and a second tap does nothing.
    expect(existsSync(at(`.local/state/sys-admin/copies/${r.undo!.id}`))).toBe(false);
    expect(await back(r.undo!.id)).toEqual({ undone: true });
  });

  it("goes for a folder that was deleted, links too", async () => {
    mkdirSync(at("site/sub"), { recursive: true });
    writeFileSync(at("site/sub/it's $x.txt"), "deep\n");
    symlinkSync("sub/it's $x.txt", at("site/link"));
    const r = await yes(`rm -rf ~/site`);
    expect(existsSync(at("site"))).toBe(false);
    expect(await back(r.undo!.id)).toEqual({ undone: true });
    expect(read(at("site/link"))).toBe("deep\n");
    expect(lstatSync(at("site/link")).isSymbolicLink()).toBe(true);
  });

  it("does not wipe what somebody changed since, unless they say so", async () => {
    writeFileSync(at("n.conf"), "old\n");
    const { undo } = await yes(`echo new > ${at("n.conf")}`);
    writeFileSync(at("n.conf"), "by hand\n");
    expect(await back(undo!.id)).toEqual({ others: [at("n.conf")] });
    expect(read(at("n.conf"))).toBe("by hand\n");
    expect(await back(undo!.id, true)).toEqual({ undone: true });
    expect(read(at("n.conf"))).toBe("old\n");
  });

  it("is only for the person, and offers nothing where nothing changed", async () => {
    writeFileSync(at("p.conf"), "p\n");
    const { undo } = await yes(`echo q > ${at("p.conf")}`);
    await expect(commands.undo("bob", id, undo!.id, false)).rejects.toThrow();
    await expect(back("made-up")).rejects.toThrow("cannot be undone any more");
    expect((await yes(`cat ${at("p.conf")}`)).undo).toBeUndefined();
    expect((await yes(`touch ${at("p.conf")}`)).undo).toBeUndefined();
    // What was looked at and not changed leaves no copy.
    expect(readdirSync(at(".local/state/sys-admin/copies"))).toHaveLength(undos.of("ada").filter((u) => !u.undone && !u.root).length);
    expect(read(path.join(dir, "undos.json"))).not.toContain('"q');
  });

  it("does not run when the copy it promised cannot be made, and says so the next time", async () => {
    writeFileSync(at("full.conf"), "x\n");
    const asks = await ask(`echo y > ${at("full.conf")}`);
    rmSync(at(".local/state/sys-admin"), { recursive: true });
    writeFileSync(at(".local/state/sys-admin"), "in the way");
    await expect(call(servers, commands, "ada", "run_command", {}, undefined, asks.id)).rejects.toThrow("did not run");
    expect(read(at("full.conf"))).toBe("x\n");
    const again = await yes(`echo y > ${at("full.conf")}`);
    expect(again.asks.copies).toEqual([]);
    expect(again.asks.warnings.join()).toContain("cannot be undone");
    expect(read(at("full.conf"))).toBe("y\n");
    rmSync(at(".local/state/sys-admin"));
    commands.forget(id);
  });

  it("keeps the copies of the administrator where only they can read them", async () => {
    writeFileSync(at("root.conf"), "secret\n");
    const { undo } = await yes(`echo z > ${at("root.conf")}`, { as_admin: true });
    expect(mode(base)).toBe("700");
    expect(mode(path.join(base, "copies", undo!.id))).toBe("700");
    expect(await back(undo!.id)).toEqual({ undone: true });
    expect(read(at("root.conf"))).toBe("secret\n");
  });
});

describe("somebody else on the server", () => {
  // As /etc and as a folder that this person can write to.
  const [mine, theirs] = [() => path.join(dir, "mallory"), () => path.join(dir, "system")];
  const passwd = "root:x:0:0::/root:/bin/bash\n";
  // Whoever runs the tests: root on some machines, somebody else on others.
  let owner: number;
  beforeEach(() => {
    for (const d of [mine(), theirs()]) rmSync(d, { recursive: true, force: true });
    mkdirSync(path.join(mine(), "d"), { recursive: true });
    mkdirSync(theirs());
    writeFileSync(path.join(mine(), "d/passwd"), "evil::0:0::/:/bin/sh\n");
    chownSync(path.join(mine(), "d"), 1001, 1001);
    chownSync(path.join(mine(), "d/passwd"), 1001, 1001);
    writeFileSync(path.join(theirs(), "passwd"), passwd);
    owner = statSync(path.join(theirs(), "passwd")).uid;
  });
  const swap = () => {
    renameSync(path.join(mine(), "d"), path.join(mine(), "old"));
    symlinkSync(theirs(), path.join(mine(), "d"));
  };

  it("cannot have an undo write where a link leads that came later", async () => {
    // Before the app looks what changed.
    const early = await yes(`echo x > ${mine()}/d/passwd; mv ${mine()}/d ${mine()}/old; ln -s ${theirs()} ${mine()}/d`, { as_admin: true });
    if (early.undo) await back(early.undo.id, true).catch(() => {});
    expect(read(path.join(theirs(), "passwd"))).toBe(passwd);
    rmSync(path.join(mine(), "d"));
    renameSync(path.join(mine(), "old"), path.join(mine(), "d"));
    // And after it.
    const late = await yes(`echo y > ${mine()}/d/passwd`, { as_admin: true });
    expect(late.undo).toBeTruthy();
    swap();
    expect(await back(late.undo!.id)).toEqual({ others: [path.join(mine(), "d/passwd")] });
    await expect(back(late.undo!.id, true)).rejects.toThrow("could not be put back in full");
    expect([read(path.join(theirs(), "passwd")), statSync(path.join(theirs(), "passwd")).uid, readdirSync(theirs())]).toEqual([passwd, owner, ["passwd"]]);
  });
  it("still gets their file back as it was, with its owner", async () => {
    const r = await yes(`echo z > ${mine()}/d/passwd`, { as_admin: true });
    expect(await back(r.undo!.id)).toEqual({ undone: true });
    expect([read(path.join(mine(), "d/passwd")), statSync(path.join(mine(), "d/passwd")).uid]).toEqual(["evil::0:0::/:/bin/sh\n", 1001]);
    const gone = await yes(`rm -rf ${mine()}/d`, { as_admin: true });
    expect(await back(gone.undo!.id)).toEqual({ undone: true });
    expect([statSync(path.join(mine(), "d")).uid, statSync(path.join(mine(), "d/passwd")).uid]).toEqual([1001, 1001]);
  });
});

describe("the way in", () => {
  const keys = () => at(".ssh/authorized_keys");
  it("stays open: a change after which nobody can sign in is taken back by the server", async () => {
    const before = read(keys());
    const asks = await ask("echo nobody > ~/.ssh/authorized_keys");
    expect(asks).toMatchObject({ guarded: true, sure: true });
    const r = await yes("echo nobody > ~/.ssh/authorized_keys");
    expect(r).toMatchObject({ bad: true, shut: { back: true, why: expect.stringContaining("did not let “ada” in") } });
    expect(r.text).toContain("NOT in place");
    // How to reach the server is not for the model to know.
    expect(r.text).not.toMatch(/127\.0\.0\.1|“ada”/);
    expect(r.undo).toBeUndefined();
    expect(read(keys())).toBe(before);
    expect((await yes("echo still here")).text).toContain("still here");
  }, 40_000);

  it("is watched until the command is really over, also when nobody waits for it", async () => {
    const before = read(keys());
    const asks = await ask("sleep 6; echo > ~/.ssh/authorized_keys; touch ~/came-later", { as_admin: true });
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1_500);
    await call(servers, commands, "ada", "run_command", {}, stop.signal, asks.id).catch(() => {});
    await new Promise((go) => setTimeout(go, 9_000));
    expect(read(keys())).toBe(before);
    expect(existsSync(at("came-later"))).toBe(false);
  }, 60_000);

  it("gets the rights of the home folder back", async () => {
    chmodSync(home, 0o750);
    const r = await yes("chmod 777 ~ ~/.ssh; echo > ~/.ssh/authorized_keys");
    expect(r.shut).toMatchObject({ back: true });
    expect([mode(home), mode(at(".ssh"))]).toEqual(["750", "700"]);
  }, 40_000);

  it("is left alone when one can still sign in, and can be undone", async () => {
    const before = read(keys());
    const r = await yes("echo '# a line' >> ~/.ssh/authorized_keys");
    expect(r).toMatchObject({ bad: false, undo: { files: [{ path: keys(), how: "changed" }] } });
    expect(r.shut).toBeUndefined();
    // Well after its time.
    await new Promise((go) => setTimeout(go, 5_000));
    expect(read(keys())).toContain("# a line");
    expect(await back(r.undo!.id)).toEqual({ undone: true });
    expect(read(keys())).toBe(before);
  }, 40_000);

  it("counts sudo too: rights that broke come back", async () => {
    mkdirSync(path.join(etc, "sudoers.d"));
    writeFileSync(path.join(etc, "sudoers"), "ada ALL\n");
    // The stand-in for sudo is broken for as long as that file is.
    writeFileSync(path.join(bin, "sudo"), SUDO.replace('[ -f "$(dirname "$0")/broken" ]', `grep -q nonsense "${etc}/sudoers"`), { mode: 0o755 });
    const r = await yes(`echo nonsense > ${etc}/sudoers # visudo`, { as_admin: true });
    expect(r).toMatchObject({ bad: true, shut: { back: true, why: expect.stringContaining("sudo did not let") } });
    expect(read(path.join(etc, "sudoers"))).toBe("ada ALL\n");
    writeFileSync(path.join(bin, "sudo"), SUDO, { mode: 0o755 });
  }, 60_000);

  it("puts the rules of the firewall back, those in use as well", async () => {
    mkdirSync(path.join(etc, "ufw"));
    writeFileSync(path.join(etc, "ufw/user.rules"), "allow 22\n");
    writeFileSync(path.join(bin, "iptables-save"), "#!/bin/sh\nprintf '*filter\\n:INPUT ACCEPT [0:0]\\nCOMMIT\\n'\n", { mode: 0o755 });
    writeFileSync(path.join(bin, "iptables-restore"), `#!/bin/sh\ncat > "${dir}/restored"\n`, { mode: 0o755 });
    const line = read(keys());
    const r = await yes(`echo deny > ${etc}/ufw/user.rules; echo x > ${etc}/ufw/new.rules; echo > ~/.ssh/authorized_keys; ufw reload; true`, { as_admin: true });
    expect(r.shut).toMatchObject({ back: true });
    expect([read(path.join(etc, "ufw/user.rules")), existsSync(path.join(etc, "ufw/new.rules")), read(keys())]).toEqual(["allow 22\n", false, line]);
    expect(read(path.join(dir, "restored"))).toContain(":INPUT ACCEPT");
    expect(calls()).toContain("ufw reload");
  }, 60_000);

  it("wants such a change by itself", async () => {
    await expect(ask("ufw enable && reboot")).rejects.toThrow("Split it into steps");
    await expect(ask("(sleep 200; ufw enable) &")).rejects.toThrow("Split it into steps");
    await expect(ask("nohup ufw enable")).rejects.toThrow("Split it into steps");
    expect((await ask("ufw allow 80/tcp 2>&1 && ufw status")).guarded).toBe(true);
  });

  it("does not run when nobody could watch over it", async () => {
    rmSync(at(".local/state/sys-admin"), { recursive: true, force: true });
    writeFileSync(at(".local/state/sys-admin"), "in the way");
    const before = read(keys());
    await expect(yes("chmod 600 ~/.ssh/authorized_keys2; echo > ~/.ssh/authorized_keys")).rejects.toThrow("did not run");
    await expect(yes("echo > ~/.ssh/authorized_keys")).rejects.toThrow("did not run");
    expect(read(keys())).toBe(before);
    rmSync(at(".local/state/sys-admin"));
  }, 30_000);
});
