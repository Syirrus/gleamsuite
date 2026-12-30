// A stand-in for a server at home, for the Sys:Admin clip: a real SSH server on this machine, in which the programs that
// matter for the clip (docker, df, du and a few more) answer with made-up numbers. Nothing it says is about this
// machine, and nothing that is asked of it changes anything here outside its own temporary folder.
//
//   node demo-server.ts <folder> <port>
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fakeServer } from "../../addons/sys-admin/test/fake-server.ts";

const home = path.resolve(process.argv[2] ?? ".");
const bin = path.join(home, "bin");
mkdirSync(bin, { recursive: true });
const program = (name: string, script: string) => {
  writeFileSync(path.join(bin, name), `#!/bin/sh\nF="${home}/pruned"\n${script}\n`);
  chmodSync(path.join(bin, name), 0o755);
};

program("uname", `case "$1" in -s) echo Linux;; -r) echo 6.12.48;; *) echo "Linux 6.12.48 x86_64";; esac`);
program("hostname", "echo garden-shop");
program("nproc", "echo 4");
program("uptime", `echo " 09:41:07 up 63 days,  2:14,  1 user,  load average: 3.92, 3.71, 3.55"`);
program("free", `printf '%s\\n' "               total        used        free      shared  buff/cache   available" "Mem:           15872        6210        1204         310        8458        9351" "Swap:           2047         112        1935"`);
// Emptied by the command, and full again two minutes later, for the next recording.
program("df", `if [ -n "$(find "$F" -mmin -2 2>/dev/null)" ]; then U=52; S=48; P=52%; else U=96; S=4; P=96%; fi
printf '%s\\n' "Filesystem     Size  Used Avail Use% Mounted on" "/dev/sda2      100G   \${U}G   \${S}G  $P /"`);
program("du", `printf '%s\\n' "96G	/" "71G	/var" "68G	/var/lib" "62G	/var/lib/docker" "14G	/srv" "9.1G	/srv/shop" "3.0G	/var/log" "4.2G	/usr"`);
program("systemctl", `case "$*" in *is-system-running*) echo running;; *failed*) ;; *) printf '%s\\n' "docker.service loaded active running Docker Application Container Engine" "ssh.service loaded active running OpenBSD Secure Shell server";; esac`);
program("journalctl", `echo "Dec 28 03:10:22 garden-shop dockerd[812]: write /var/lib/docker: disk almost full"`);
program("docker", `case "$1" in
  ps) case "$*" in *format*) printf '%s\\n' "shop | garden-shop:24 | Up 2 days | 0.0.0.0:443->3000/tcp" "shop-db | postgres:17 | Up 63 days | 5432/tcp" "newsletter | listmonk:5 | Up 63 days | 9000/tcp";; esac;;
  stats) printf '%s\\n' "shop | processor 12.40% | memory 512MiB / 15.5GiB" "shop-db | processor 71.20% | memory 1.9GiB / 15.5GiB" "newsletter | processor 0.30% | memory 88MiB / 15.5GiB";;
  system) printf '%s\\n' "TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE" "Images          26        3         49.1GB    44.2GB (90%)" "Containers      3         3         212MB     0B (0%)" "Local Volumes   4         4         12.6GB    0B (0%)";;
  image) echo "Deleted Images:"
    for n in 23 22 21 20 19 18 17 16 15 14 13 12; do echo "untagged: garden-shop:$n"; sleep 0.28; done
    echo "deleted: 23 old images"; echo; echo "Total reclaimed space: 44.2GB"; touch "$F";;
esac`);

const server = await fakeServer({ home, port: Number(process.argv[3] ?? 9923), password: "demo-password-123", env: { PATH: `${bin}:${process.env.PATH}` } });
console.log(`demo server on ${server.port}`);
