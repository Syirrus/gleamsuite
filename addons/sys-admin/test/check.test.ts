import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CHECKS, readChecks } from "../src/check.ts";
import { apart, together } from "../src/look.ts";

let dir = "";
let bin = "";
const put = (name: string, script: string) => (writeFileSync(path.join(bin, name), `#!/bin/sh\n${script}\n`), chmodSync(path.join(bin, name), 0o755));
const look = () => {
  // Only the tools of the test, and what a shell needs: nothing of the machine this runs on.
  const out = execFileSync("sh", ["-c", together(CHECKS).replaceAll('PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"', ":")], { env: { PATH: bin, LC_ALL: "C" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return readChecks(apart(out, CHECKS.length));
};

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sys-admin-check-"));
  bin = path.join(dir, "bin");
});
beforeEach(() => {
  rmSync(bin, { recursive: true, force: true });
  mkdirSync(bin);
  for (const tool of ["awk", "sed", "head", "sh", "cat"]) {
    const real = execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim();
    put(tool, `exec ${real} "$@"`);
  }
  put("id", 'echo 1000');
  put("df", `[ "$1" = --version ] && exit 0
cat <<'X'
Filesystem     1024-blocks      Used Available Capacity Mounted on
/dev/sda1         98304000  90304000   8000000      92% /
/dev/sdb1         98304000    304000  98000000       1% /mnt/my films
/dev/loop1             100       100         0     100% /snap/core/1
X`);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("the look on a schedule", () => {
  it("reads disks, pools, containers", () => {
    put("zpool", `printf 'tank\\t45%%\\tONLINE\\nold pool\\t91\\tDEGRADED\\n'`);
    put("docker", `case "$1" in
ps) [ "$2" = -a ] && printf 'jellyfin|Up 3 days (healthy)\\nadguard|Restarting (1) 5 seconds ago\\nbackup|Exited (0) 2 hours ago\\nnew|Created\\n' || printf 'a\\nb\\n';;
inspect) printf 'r|/jellyfin|0\\nr|/adguard|812\\nr|/backup|0\\n';; esac`);
    expect(look()).toMatchObject({
      disks: [{ at: "/", percent: 92 }, { at: "/mnt/my films", percent: 1 }],
      containers: [{ name: "jellyfin", state: "up", restarts: 0 }, { name: "adguard", state: "restarting", restarts: 812 }, { name: "backup", state: "stopped", restarts: 0 }, { name: "new", state: "other", restarts: null }],
    });
    expect(look().pools).toEqual(expect.arrayContaining([{ name: "tank", state: "online", ok: true, percent: 45 }, { name: "old pool", state: "degraded", ok: false, percent: 91 }]));
  });

  it("knows what it could not see from what is not there", () => {
    expect(look()).toMatchObject({ containers: [] });
    put("docker", "echo 'permission denied' >&2; exit 1");
    put("zpool", "echo 'Permission denied the ZFS utilities must be run as root.' >&2; exit 1");
    put("df", "exit 1");
    expect(look()).toMatchObject({ containers: null, pools: null, disks: null });
  });

  it("does not wait for a disk that hangs", () => {
    put("timeout", 'shift; case "$*" in df*) exit 124;; esac; exec "$@"');
    expect(look().disks).toBeNull();
  });

  it("takes nothing that a server made up for more than a name", () => {
    const found = readChecks(["999\t/\u001b[31mx\u202e\n=seen", `zfs\t${"n".repeat(900)}\t5000\tON\u0007LINE\n=seen`, "=seen\nnginx.service", "c|a|Up 1 second\nr|a|1e9\n=seen", null]);
    expect(found.disks).toEqual([{ at: "/x", percent: 999 }]);
    expect(found.pools![0]).toMatchObject({ state: "online", percent: null });
    expect(found.pools![0]!.name).toHaveLength(200);
    // The mark has to come last: what was cut off in the middle was not seen.
    expect(found.failed).toBeNull();
    expect(found.containers).toEqual([{ name: "a", state: "up", restarts: null }]);
    expect(found.restart).toBeNull();
  });
});

describe("arrays", () => {
  it("are read from the kernel's own list", () => {
    const text = `Personalities : [raid1] [raid0]
md0 : active raid1 sdb1[1] sda1[0]
      976630464 blocks super 1.2 [2/2] [UU]
md1 : active raid1 sdd1[1](F) sdc1[0]
      976630464 blocks super 1.2 [2/1] [U_]
md2 : inactive sde1[0](S)
      976630464 blocks
unused devices: <none>
`;
    const file = path.join(dir, "mdstat");
    writeFileSync(file, text);
    const [line] = /awk 'function out.*mdstat/.exec(CHECKS[1]!.script)!;
    const out = execFileSync("sh", ["-c", `${line.replace("/proc/mdstat", file)}; echo =seen`], { encoding: "utf8" });
    expect(readChecks([null, out, null, null, null]).pools).toEqual([{ name: "md0", state: "active", ok: true, percent: null }, { name: "md1", state: "degraded", ok: false, percent: null }, { name: "md2", state: "inactive", ok: false, percent: null }]);
  });
});
