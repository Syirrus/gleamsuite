import { clean } from "./clean.ts";
import type { Look } from "./look.ts";

/*
 * A look on a schedule: few things, always the same, and only facts. Whether something is wrong, and whether anybody
 * is told, GleamSuite decides by comparing with the look before. Nothing here changes anything on the server.
 */

/** What was found. A part is null when this user could not see it, which is not the same as nothing being there. */
export interface Found {
  /** Each disk and how full it is, in percent. */
  disks: { at: string; percent: number }[] | null;
  /** Pools and arrays. */
  pools: { name: string; state: string; ok: boolean; percent: number | null }[] | null;
  /** Services that failed. */
  failed: string[] | null;
  containers: { name: string; state: "up" | "stopped" | "restarting" | "other"; restarts: number | null }[] | null;
  /** Whether a restart is needed to finish updates. */
  restart: boolean | null;
}

/** At the end of a part that was seen. Without it, nothing is known. */
const SEEN = "echo =seen";
const has = (name: string) => `command -v ${name} >/dev/null 2>&1`;
/** A disk on the network that is away lets programs wait forever. */
const T = `T=''; ${has("timeout")} && T='timeout 15'`;

const DISKS: Look = {
  title: "Disks", shown: "df -lP",
  // Pools are asked themselves: each folder of a pool would say something else about the same space.
  script: `${T}; X=''; ${has("zpool")} && $T $A zpool list -H -o name >/dev/null 2>&1 && X='-x zfs'
if df --version >/dev/null 2>&1; then R=$($T df -lP -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs -x iso9660 -x udf -x fuse.lxcfs $X 2>/dev/null); [ $? = 124 ] || L=1; else R=$($T df -P 2>/dev/null) && L=1; fi
# One that nothing can be written to cannot run full, such as an image.
RO=$(awk '$4 ~ /^ro(,|$)/ {print $2}' /proc/mounts 2>/dev/null)
printf '%s\\n' "$R" | RO="$RO" awk 'BEGIN {n = split(ENVIRON["RO"], r, "\\n"); for (i = 1; i <= n; i++) {gsub(/\\\\040/, " ", r[i]); ro[r[i]] = 1}} NR > 1 && $1 !~ /^(tmpfs|devtmpfs|overlay|shm|none|udev)$/ && $5 ~ /^[0-9]+%$/ {p = $5; sub(/%/, "", p); m = $6; for (i = 7; i <= NF; i++) m = m " " $i; if (!(m in ro)) print p "\\t" m}' | head -n 200
[ -n "$L" ] && ${SEEN}`,
};
const POOLS: Look = {
  title: "Pools and arrays", shown: "zpool list; cat /proc/mdstat; btrfs filesystem show",
  script: `${T}; L=1
if ${has("zpool")}; then if P=$($T $A zpool list -H -o name,cap,health 2>/dev/null); then printf '%s\\n' "$P" | awk -F '\\t' 'NF == 3 {print "zfs\\t" $0}'; else L=''; fi; fi
if [ -r /proc/mdstat ]; then awk 'function out() {if (n) print "md\\t" n "\\t\\t" s} /^md/ {out(); n = $1; s = $3} /\\[[U_]*_[U_]*\\]/ {s = "degraded"} END {out()}' /proc/mdstat; fi
if ${has("btrfs")} && { [ "$(id -u)" = 0 ] || [ -n "$A" ]; }; then $T $A btrfs filesystem show 2>/dev/null | awk '/uuid:/ {u = $NF} /[Mm]issing/ {print "btrfs\\t" u "\\t\\tdegraded"}'; fi
[ -n "$L" ] && ${SEEN}`,
};
const SERVICES: Look = {
  title: "Failed services", shown: "systemctl list-units --type=service --state=failed",
  script: `${T}; if [ -d /run/systemd/system ]; then O=$($T systemctl --no-pager --plain --no-legend list-units --type=service --state=failed 2>/dev/null) && { printf '%s\\n' "$O" | awk 'NF {print $1}' | head -n 100; ${SEEN}; }
elif ${has("rc-status")}; then $T rc-status --nocolor --crashed 2>/dev/null | awk 'NF {print $1}' | head -n 100; ${SEEN}; fi`,
};
const CONTAINERS: Look = {
  title: "Containers", shown: "docker ps -a; docker inspect",
  script: `${T}; D=''; for c in docker podman; do ${has('"$c"')} || continue
# Asking a Docker that somebody stopped would start it again, by way of its socket.
if [ "$c" = docker ] && [ -d /run/systemd/system ] && systemctl is-active --quiet docker.socket 2>/dev/null && ! systemctl is-active --quiet docker.service 2>/dev/null; then D=no; break; fi
if $T "$c" ps >/dev/null 2>&1; then D="$c"; elif [ -n "$A" ] && $T $A "$c" ps >/dev/null 2>&1; then D="$A $c"; else D=no; fi; break; done
if [ -z "$D" ]; then ${SEEN}; elif [ "$D" != no ] && O=$($T $D ps -a --format '{{.Names}}|{{.Status}}' 2>/dev/null); then printf '%s\\n' "$O" | head -n 300 | sed 's/^/c|/'
I=$($T $D ps -aq 2>/dev/null | head -n 300); [ -z "$I" ] || $T $D inspect --format 'r|{{.Name}}|{{.RestartCount}}' $I 2>/dev/null; ${SEEN}; fi`,
};
const RESTART: Look = {
  title: "Restart", shown: "ls /var/run/reboot-required",
  script: `${T}; if [ -f /var/run/reboot-required ]; then echo yes; elif ${has("needs-restarting")}; then $T needs-restarting -r >/dev/null 2>&1; [ $? = 1 ] && echo yes; fi; ${SEEN}`,
};
export const CHECKS: Look[] = [DISKS, POOLS, SERVICES, CONTAINERS, RESTART];

/** Short: it stands in notifications, and a server may call things whatever it likes. */
const NAME = 80;
const nameOf = (text: string | undefined) => clean(text ?? "").replace(/\s+/g, " ").trim().slice(0, NAME);

/** What came back for each of `CHECKS`, as facts. */
export function readChecks(parts: (string | null)[]): Found {
  const seen = parts.map((part) => {
    if (!part || !/(?:^|\n)=seen\s*$/.test(part)) return null;
    return part.split("\n").map((l) => l.trimEnd()).filter((l) => l && l !== "=seen");
  });
  const [disks, pools, failed, containers, restart] = seen;
  const each = <T,>(lines: string[] | null | undefined, one: (line: string) => T | null): T[] | null => (lines ? lines.map(one).filter((x) => x !== null) : null);
  const counted = new Map<string, number>();
  for (const line of containers ?? []) {
    const [kind, name, n] = line.split("|");
    if (kind === "r" && /^\d{1,9}$/.test(n ?? "")) counted.set(nameOf(name).replace(/^\//, ""), Number(n));
  }
  return {
    disks: each(disks, (line) => {
      const [percent, at] = line.split("\t");
      return at && !/^\/(?:snap|run|proc|sys|dev|var\/lib\/(?:docker|containers|kubelet))\//.test(at) && /^\d{1,3}$/.test(percent!) ? { at: nameOf(at), percent: Number(percent) } : null;
    }),
    pools: each(pools, (line) => {
      const [kind, name, cap, state] = line.split("\t");
      if (!nameOf(name)) return null;
      const full = /^(\d{1,3})%?$/.exec(cap ?? "");
      const said = nameOf(state).toLowerCase().slice(0, 40) || "unknown";
      return { name: nameOf(name), state: said, ok: kind === "zfs" ? said === "online" : said === "active", percent: full ? Number(full[1]) : null };
    }),
    failed: each(failed, (line) => nameOf(line).replace(/\.service$/, "") || null),
    containers: each(containers, (line) => {
      const [kind, name, status] = line.split("|");
      if (kind !== "c" || !nameOf(name)) return null;
      const s = status ?? "";
      const state = /^Up\b/i.test(s) ? ("up" as const) : /^Restarting/i.test(s) ? ("restarting" as const) : /^(?:Exited|Dead|Stopped)/i.test(s) ? ("stopped" as const) : ("other" as const);
      return { name: nameOf(name), state, restarts: counted.get(nameOf(name)) ?? null };
    }),
    restart: restart ? restart.includes("yes") : null,
  };
}
