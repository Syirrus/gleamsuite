import { quote, Trouble } from "./ssh.ts";

/*
 * Everything that may be run on a server by itself: a fixed list, written here and not by the AI. What it may fill in
 * are names, paths, times and words to look for, and those are checked and quoted. None of it changes anything.
 */

/** One thing that is looked at. `shown` is what the person reads that ran; `script` does the same with its fallbacks. */
export interface Look {
  title: string;
  shown: string;
  script: string;
}

/**
 * Reads what only the administrator may, where the person's account can do that without a password. An account
 * without such rights often has no path to programs like zpool and ufw, although it may use them to look.
 */
const ADMIN = `PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"; A=''; [ "$(id -u)" = 0 ] || { command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null && A='sudo -n'; }`;
/** Whether this user sees the system's log. Without that it looks empty, which must not pass for "nothing happened". */
const SEES = `{ [ "$(id -u)" = 0 ] || [ -n "$A" ] || id -nG | tr ' ' '\\n' | grep -qxE 'adm|systemd-journal|wheel|admin'; }`;
/**
 * What a look says when it could not see. The app shows these to the person and tells the AI that it knows nothing
 * here. Only these sentences count, word for word, so a stranger's line in a log cannot put words into the app.
 */
export const BLIND = {
  docker: "Docker is there, but it is switched off or this user may not use it.",
  dockerNone: "Neither Docker nor Podman can be used by this user.",
  pools: "ZFS is there, but this user may not see its pools.",
  logins: "Tries that were refused are not known: this user may not read the log they are in.",
  ownLines: "This user sees only their own lines of the system's log, so what is missing here may still be in it.",
  log: "This user may not read the system's log, or it is kept elsewhere.",
  firewall: "The firewall cannot be read by this user, or there is none.",
  noFile: "There is no such file, or this user may not see it.",
  file: "This user may not read this file.",
  folder: "There is no such folder, or this user may not see it.",
} as const;
const blind = (what: keyof typeof BLIND) => `echo "${BLIND[what]}"`;
/** The name of the processor, as it calls itself. */
const CPU = `{ awk -F': *' '/^(model name|Model|Hardware)[ \\t]*:/ {print $2; exit}' /proc/cpuinfo 2>/dev/null | grep . || lscpu 2>/dev/null | sed -n 's/^Model name: *//p' | head -n 1 | grep . || sysctl -n machdep.cpu.brand_string 2>/dev/null || echo "unknown model"; }`;
/**
 * TrueNAS is built on Debian and says so in os-release. Its own version stands in /etc/version, and midclt is only
 * there. V is that version, or empty on every other system.
 */
export const TRUENAS = `V=''; if [ -r /etc/version ] && command -v midclt >/dev/null 2>&1; then V=$(head -n 1 /etc/version | sed -E 's/^TrueNAS[- ]*//; s/^(SCALE|CORE)[- ]*//' | tr -cd 'A-Za-z0-9.-'); [ -z "$V" ] || [ "$(uname -s)" != FreeBSD ] || V="CORE $V"; fi`;
const has = (name: string) => `command -v ${name} >/dev/null 2>&1`;

/** Whatever of systemd failed, by name: not only services, a mount or a timer makes it "degraded" too. */
const FAILED = `systemctl --no-pager --plain --no-legend list-units --state=failed 2>/dev/null | awk '{u=$1; $1=$2=$3=$4=""; sub(/^ +/, ""); print u " - " $0}' | head -n 30`;

export const PARTS = {
  overview: {
    title: "Overview",
    shown: "cat /etc/os-release; uptime; free -m; df -hP",
    script: `${TRUENAS}; [ -z "$V" ] || echo "System: TrueNAS $V, built on:"
( . /etc/os-release 2>/dev/null && echo "System: $PRETTY_NAME" || sw_vers 2>/dev/null )
echo "Kernel: $(uname -srm)"; echo "Now: $(date '+%Y-%m-%d %H:%M %Z')"; uptime
echo "Processors: $(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN), $(${CPU})"
free -m 2>/dev/null
awk '$1 == "size" && $3 > 1048576 {printf "Of the used memory, %d MB are the disk cache of ZFS. It is given back when programs need it, so it does not mean that memory is short.\\n", $3 / 1048576}' /proc/spl/kstat/zfs/arcstats 2>/dev/null
echo; df -hP -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs 2>/dev/null || df -hP | grep -vE '^(tmpfs|devtmpfs|shm|none) | /(etc|proc|sys|dev)/'
if [ -d /run/systemd/system ]; then R=$(systemctl is-system-running 2>/dev/null); echo "Services: $R"; if [ "$R" = degraded ]; then echo "Degraded because of these units of systemd, which failed. Containers and apps do not count for it:"; ${FAILED}; fi; fi
[ -f /var/run/reboot-required ] && echo "A restart is needed to finish updates."; :`,
  },
  hardware: {
    title: "Hardware: processor, memory, disks, graphics, temperature",
    shown: "lscpu; lsblk; lspci; cat /sys/class/dmi/id/* /sys/class/hwmon/*",
    script: `M=$(cat /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null | tr '\\n' ' '); [ -z "$M" ] || echo "Machine: $M"
echo "Processor: $(${CPU})"; echo "Threads: $(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN)"
lscpu 2>/dev/null | grep -E '^(Architecture|Core\\(s\\) per socket|Thread\\(s\\) per core|Socket\\(s\\)|CPU max MHz|L[23] cache|Hypervisor vendor)'
awk '/^MemTotal/ {printf "Memory: %.1f GB\\n", $2 / 1048576}' /proc/meminfo 2>/dev/null
if [ "$(id -u)" = 0 ] || [ -n "$A" ]; then ${has("dmidecode")} && $A dmidecode -t memory 2>/dev/null | grep -E '^[[:space:]]+(Size|Type|Speed|Error Correction Type):' | grep -vE 'No Module|Unknown|None' | sort | uniq -c; fi
echo "Disks:"; lsblk -dn -e 7,1 -o NAME,SIZE,ROTA,TRAN,MODEL 2>/dev/null | awk '$2 != "0B" {r = $3 == "1" ? "turns" : "flash"; $3 = r; print "  " $0}' | head -n 60
if ${has("lspci")}; then echo "Graphics and network:"; lspci 2>/dev/null | grep -iE 'vga|3d controller|display|ethernet|network' | sed 's/^[^ ]* /  /' | head -n 12 | grep . || echo "  none found"
elif [ -d /sys/bus/pci/devices ]; then echo "Graphics, by maker and number because lspci is not there:"; for d in /sys/bus/pci/devices/*; do case "$(cat "$d/class" 2>/dev/null)" in 0x03*) v=$(cat "$d/vendor"); case "$v" in 0x10de) v=NVIDIA;; 0x1002) v=AMD;; 0x8086) v=Intel;; 0x1a03) v="ASPEED (for managing a server)";; esac; echo "  $v, device $(cat "$d/device")";; esac; done | grep . || echo "  none found"; fi
if ${has("nvidia-smi")}; then nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu --format=csv 2>/dev/null | sed 's/^/  /'; fi
for d in /sys/class/hwmon/hwmon*; do for t in "$d"/temp*_input; do [ -r "$t" ] || continue; v=$(cat "$t" 2>/dev/null); [ -n "$v" ] && echo "  $(cat "$d/name" 2>/dev/null) $(cat "\${t%_input}_label" 2>/dev/null): $((v / 1000)) C"; done; done | head -n 40 | sed '1i Temperature:'`,
  },
  storage: {
    title: "Storage: pools and arrays, and whether they are healthy",
    shown: "zpool list; zpool status; cat /proc/mdstat; btrfs filesystem show",
    script: `S=''; if ${has("zpool")}; then P=$($A zpool list -o name,size,alloc,free,cap,frag,health 2>/dev/null); if [ -n "$P" ]; then S=1; echo "ZFS pools:"; printf '%s\\n' "$P"; $A zpool status 2>/dev/null | head -n 160; else ${blind("pools")}; S=1; fi; fi
if grep -q '^md' /proc/mdstat 2>/dev/null; then S=1; cat /proc/mdstat; fi
if ${has("btrfs")} && B=$($A btrfs filesystem show 2>/dev/null) && [ -n "$B" ]; then S=1; echo "Btrfs:"; printf '%s\\n' "$B"; fi
[ -n "$S" ] || echo "No pools or arrays: the disks are used one by one."`,
  },
  services: {
    title: "Services",
    shown: "systemctl list-units --state=failed; systemctl list-units --type=service --state=running",
    script: `if [ -d /run/systemd/system ]; then echo "Failed:"; ${FAILED}; echo "Running:"; systemctl --no-pager --plain --no-legend list-units --type=service --state=running | awk '{u=$1; $1=$2=$3=$4=""; sub(/^ +/, ""); print u " - " $0}'
elif ${has("rc-status")}; then rc-status -a; elif ${has("service")}; then service --status-all 2>&1; else echo "No list of services on this system."; fi`,
  },
  processes: {
    title: "Running programs",
    shown: "ps -eo pid,user,pcpu,pmem,etime,args --sort=-pcpu",
    script: `if ps -eo pid,user,pcpu,pmem,etime,args --sort=-pcpu >/dev/null 2>&1; then echo "Most processor:"; ps -eo pid,user,pcpu,pmem,etime,args --sort=-pcpu | cut -c1-220 | head -n 13; echo "Most memory:"; ps -eo pid,user,pcpu,pmem,etime,args --sort=-pmem | cut -c1-220 | head -n 13; else ps | head -n 40; fi`,
  },
  ports: {
    title: "What listens on the network",
    shown: "ss -tulpn",
    script: `if ${has("ss")}; then $A ss -tulpnH | awk '{print $1, $5, $7}' | sort -u; elif ${has("netstat")}; then $A netstat -tulpn 2>/dev/null; else echo "Neither ss nor netstat is there."; fi | head -n 80`,
  },
  containers: {
    title: "Containers",
    shown: "docker ps -a; docker stats --no-stream",
    script: `D=''; for c in docker podman; do ${has('"$c"')} || continue; if "$c" ps >/dev/null 2>&1; then D="$c"; elif [ -n "$A" ] && $A "$c" ps >/dev/null 2>&1; then D="$A $c"; else D=no; fi; break; done
if [ -z "$D" ]; then echo "Neither Docker nor Podman is there."; elif [ "$D" = no ]; then ${blind("docker")}
else $D ps -a --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}' | head -n 80; echo; echo "In use:"; $D stats --no-stream --format '{{.Name}} | processor {{.CPUPerc}} | memory {{.MemUsage}}' | head -n 80; fi`,
  },
  updates: {
    title: "Updates",
    shown: "apt list --upgradable (or dnf, apk, pacman, zypper)",
    script: `if ${has("apt")}; then L=$(find /var/lib/apt/lists -maxdepth 1 -name '*Release' -printf '%TY-%Tm-%Td\\n' 2>/dev/null | sort | tail -n 1); echo "What is known from ${"$"}{L:-an unknown day}:"; apt list --upgradable 2>/dev/null | grep -v '^Listing' | head -n 120
elif ${has("dnf")}; then dnf -q -C check-update 2>/dev/null | head -n 120; elif ${has("yum")}; then yum -q -C check-update 2>/dev/null | head -n 120; elif ${has("apk")}; then apk version -l '<' 2>/dev/null | head -n 120; elif ${has("pacman")}; then pacman -Qu | head -n 120; elif ${has("zypper")}; then zypper --no-refresh -q list-updates | head -n 120; else echo "No package program that is known here."; fi
[ -f /var/run/reboot-required ] && { echo "A restart is needed for:"; cat /var/run/reboot-required.pkgs 2>/dev/null; }; :`,
  },
  logins: {
    title: "Who signed in",
    shown: "last -n 15; who; journalctl -t sshd --since -24h",
    script: `echo "Now:"; who; echo "Lately:"; last -n 15 -w 2>/dev/null || last -n 15 2>/dev/null
if ! ${SEES}; then ${blind("logins")}; else
T=$(if ${has("journalctl")}; then $A journalctl -q --no-pager -t sshd -t sshd-session --since -24h 2>/dev/null; fi); [ -n "$T" ] || T=$($A tail -n 20000 /var/log/auth.log 2>/dev/null || $A tail -n 20000 /var/log/secure 2>/dev/null)
echo "Refused over SSH lately: $(printf '%s\\n' "$T" | grep -cE 'Failed |Invalid user|Connection closed by (authenticating|invalid) user')"
echo "Most often from:"; printf '%s\\n' "$T" | grep -E 'Failed |Invalid user' | grep -oE 'from [0-9a-fA-F.:]+' | sort | uniq -c | sort -rn | head -n 8; fi`,
  },
  network: {
    title: "Network",
    shown: "ip -br address; ip route; cat /etc/resolv.conf",
    script: `if ${has("ip")}; then ip -br address 2>/dev/null || ip address; echo "Routes:"; ip route; else ifconfig -a 2>/dev/null; fi; echo "Names are looked up at:"; grep -v '^#' /etc/resolv.conf`,
  },
  firewall: {
    title: "Firewall",
    shown: "ufw status verbose (or firewall-cmd, nft, iptables)",
    script: `if ${has("ufw")} && $A ufw status verbose 2>/dev/null; then :; elif ${has("firewall-cmd")} && $A firewall-cmd --list-all 2>/dev/null; then :; elif ${has("nft")} && $A nft list ruleset 2>/dev/null | head -n 120 | grep .; then :; elif ${has("iptables")} && $A iptables -S 2>/dev/null | head -n 120 | grep .; then :; else ${blind("firewall")}; fi`,
  },
  disk_use: {
    title: "What fills the disk",
    shown: "du -xh --max-depth=3 / | sort -rh | head -n 30",
    script: `$A du -xh --max-depth=3 / 2>/dev/null | sort -rh | head -n 30`,
  },
  schedules: {
    title: "What runs by the clock",
    shown: "systemctl list-timers; crontab -l; cat /etc/crontab /etc/cron.d/*",
    script: `[ -d /run/systemd/system ] && systemctl --no-pager list-timers --all 2>/dev/null | head -n 40; echo "This user's:"; crontab -l 2>/dev/null | grep -v '^#'; echo "The system's:"; for f in /etc/crontab /etc/cron.d/*; do [ -f "$f" ] && { echo "$f:"; $A cat "$f" | grep -vE '^(#|$)'; }; done; :`,
  },
} satisfies Record<string, Look>;
export type PartId = keyof typeof PARTS;
export const PART_IDS = Object.keys(PARTS) as PartId[];

/** Stands before the output of each part. No program writes it by itself, and one that does only adds a heading. */
const MARK = "\u001e";
/** The parts as one script, so that several take one trip. */
export const together = (looks: Look[]): string => [ADMIN, ...looks.map((l, i) => `printf '\\036%s\\n' ${i}\n${l.script}`)].join("\n");
/** What came back for each of them. */
export function apart(out: string, count: number): (string | null)[] {
  const parts: (string | null)[] = Array.from({ length: count }, () => null);
  let next = 0;
  for (const piece of out.split(MARK).slice(1)) {
    const at = piece.indexOf("\n");
    // Only in its turn: a line in a log cannot pass itself off as another part.
    if (next < count && piece.slice(0, at < 0 ? undefined : at) === String(next)) parts[next++] = at < 0 ? "" : piece.slice(at + 1).trimEnd();
    else if (next) parts[next - 1] += piece;
  }
  return parts;
}

/* ---- what may be filled in ---- */

const wrong = (message: string) => new Trouble(message, 400);

/** The name of a service or a container. */
export function nameOf(value: unknown, what: string): string {
  const name = String(value ?? "").trim();
  if (!/^[A-Za-z0-9][\w@.:\\-]{0,199}$/.test(name)) throw wrong(`“${name.slice(0, 80)}” is not the name of a ${what}.`);
  return name;
}

/** A path, written out in full. */
export function pathOf(value: unknown): string {
  const path = String(value ?? "").trim();
  // eslint-disable-next-line no-control-regex
  if (!path.startsWith("/") || path.length > 1_000 || /[\u0000-\u001f\u007f]/.test(path)) throw wrong("A path begins with / and is one line.");
  const parts: string[] = [];
  for (const p of path.split("/")) {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  }
  return `/${parts.join("/")}`;
}

/** Files that tell of the machine, among all that is no file on a disk and holds what programs were started with. */
const TELLS = /^\/proc\/(?:cpuinfo|meminfo|loadavg|uptime|version|swaps|partitions|diskstats|mdstat|spl\/kstat\/zfs\/arcstats)$/;
/** Files that hold keys and passwords, or are no files at all. They are never read, whoever asks. */
const NEVER: RegExp[] = [
  /^\/(?:dev|proc|sys)(?:\/|$)/,
  /^\/etc\/(?:g?shadow|security\/opasswd|sudoers\.d\/.*key|krb5\.keytab|ppp\/(?:chap|pap)-secrets|ipsec\.secrets|wireguard\/.*|NetworkManager\/system-connections\/.*|ssl\/private(?:\/.*)?)[-~]?$/,
  /\/g?shadow(?:[-~._][^/]*)?$/,
  /^\/etc\/kubernetes\/(?:admin|super-admin|kubelet|controller-manager|scheduler)\.conf/, /^\/etc\/rancher\/(?:k3s|rke2)\/[^/]*\.yaml|\/rancher\/(?:k3s|rke2)\/.*token/,
  /\/ssh_host_[^/]*_key$/,
  /\/\.ssh\/(?!(?:authorized_keys2?|known_hosts|config)$)/,
  /\/\.gnupg(?:\/|$)/,
  /\/(?:\.netrc|\.pgpass|\.my\.cnf|\.git-credentials|\.npmrc|\.pypirc|\.vault-token|\.htpasswd|\.boto|\.s3cfg)(?:[-~._][^/]*)?$/,
  /\/\.(?:aws|azure|kube|docker|config\/gcloud|config\/gh|password-store|terraform\.d)\//,
  /\/\.?env(?:[-~._][^/]*)?$|\.env(?:[-~._][^/]*)?$/i,
  // Copies of them too, whatever an editor or a person put behind the name.
  /\.(?:pem|key|p12|pfx|jks|keystore|kdbx|ovpn|ppk|asc|gpg)(?:[-~_][^/]*|\.(?:bak|old|orig|save|backup|copy|sw[a-p]|dpkg-\w+|rpm\w+|\d+)[^/]*)?$/i,
  /\/(?:privkey|private|id_(?:rsa|dsa|ecdsa|ed25519))[^/]*$/i,
  /\/run\/secrets(?:\/|$)|\/var\/run\/secrets(?:\/|$)/,
  /_history$|\/\.(?:bash|zsh|python|mysql|psql|lesshst)[^/]*(?:history|hst)$/,
  /\/terraform\.tfstate/,
];
export const neverRead = (path: string): boolean => !TELLS.test(path) && NEVER.some((n) => n.test(path));
const refuse = (path: string) => wrong(/^\/(?:dev|proc|sys)(?:\/|$)/.test(path) ? `${path} is not a file on a disk, so Sys:Admin does not read it. For the processor, memory, disks and temperature use look_at_server with the part hardware.` : `${path} may hold keys or passwords, so Sys:Admin does not read it.`);

/** How far back: "30m", "24h", "7d", a day, or a day and time. In the words of each program that is asked. */
export function sinceOf(value: unknown): { journal: string; docker: string; from: (now: number) => number } | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const ago = /^(\d{1,4})\s*(m|h|d|w)[a-z]*(?:\s+ago)?$/i.exec(text);
  if (ago) {
    const minutes = Number(ago[1]) * { m: 1, h: 60, d: 1440, w: 10_080 }[ago[2]!.toLowerCase() as "m" | "h" | "d" | "w"];
    return { journal: `-${minutes}min`, docker: `${minutes}m`, from: (now) => now - minutes * 60_000 };
  }
  const day = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?$/.exec(text);
  if (day && !Number.isNaN(Date.parse(day[1]!))) {
    const at = `${day[1]} ${day[2] ?? "00:00"}`;
    return { journal: at, docker: at.replace(" ", "T"), from: () => Date.parse(`${at.replace(" ", "T")}:00Z`) };
  }
  throw wrong("A time is written like 30m, 24h, 7d, 2026-12-20 or 2026-12-20 08:00.");
}

export const linesOf = (value: unknown, most: number, usual: number): number => {
  const n = Math.round(Number(value ?? usual));
  return Number.isFinite(n) && n > 0 ? Math.min(n, most) : usual;
};
/** Words to look for, as they are and not as a pattern. */
const wordsOf = (value: unknown): string => {
  const words = String(value ?? "");
  // eslint-disable-next-line no-control-regex
  if (words.length > 300 || /[\u0000-\u0008\u000a-\u001f]/.test(words)) throw wrong("The words to look for are one short line.");
  return words.trim();
};
const grep = (words: string) => (words ? ` | grep -iF -e ${quote(words)}` : "");
const grepShown = (words: string) => (words ? ` | grep -i "${words}"` : "");

/** `D` is how Docker or Podman is called there. */
const DOCKER = `D=''; for c in docker podman; do ${has('"$c"')} || continue; if "$c" ps >/dev/null 2>&1; then D="$c"; elif [ -n "$A" ]; then D="$A $c"; fi; break; done
[ -n "$D" ] || { ${blind("dockerNone")}; exit 0; }`;

export interface LogAsk {
  service?: unknown;
  container?: unknown;
  path?: unknown;
  lines?: unknown;
  since?: unknown;
  contains?: unknown;
  errors_only?: unknown;
}

/** Lines of one log: of a service, a container, a file, or the system's own. */
export function logLook(o: LogAsk, real?: string): Look {
  const n = linesOf(o.lines, 400, 120);
  const since = sinceOf(o.since);
  const words = wordsOf(o.contains);
  const errors = o.errors_only === true;
  const tail = ` | tail -n ${n}`;
  if (o.path !== undefined && o.path !== "") {
    const path = pathOf(o.path);
    if (neverRead(path)) throw refuse(path);
    return {
      title: path, shown: `tail ${path}${grepShown(words)}`,
      script: `${reading(real ?? path)}\n${THERE}\n$R zcat -f -- "$F" 2>/dev/null${grep(words)}${errors ? " | grep -iE 'error|crit|alert|emerg|fatal|fail|panic|denied'" : ""}${tail}`,
    };
  }
  if (o.container !== undefined && o.container !== "") {
    const name = nameOf(o.container, "container");
    return {
      title: `Container ${name}`, shown: `docker logs --tail ${n} ${name}${grepShown(words)}`,
      script: `${DOCKER}\n$D logs --timestamps${since ? ` --since ${quote(since.docker)}` : ""} --tail ${words || errors ? 20_000 : n} ${quote(name)} 2>&1${grep(words)}${errors ? " | grep -iE 'error|crit|fatal|fail|panic|exception'" : ""}${tail}`,
    };
  }
  const named = String(o.service ?? "").trim();
  const service = named && named !== "system" && named !== "kernel" ? nameOf(named, "service") : "";
  const which = service ? ` -u ${quote(service)}` : named === "kernel" ? " -k" : "";
  const more = `${which}${since ? ` --since ${quote(since.journal)}` : ""}${errors ? " -p err" : ""}`;
  return {
    title: service || (named === "kernel" ? "Kernel" : "System log"), shown: `journalctl${more.replaceAll("'", "")} -n ${n}${grepShown(words)}`,
    script: `if ${has("journalctl")} && $A journalctl -q -n 1 >/dev/null 2>&1; then $A journalctl -q --no-pager -o short-iso${more}${words ? "" : ` -n ${n}`} 2>&1${grep(words)}${tail}; ${SEES} || ${blind("ownLines")}
else for f in /var/log/syslog /var/log/messages; do [ -r "$f" ] || [ -n "$A" ] || continue; $A cat "$f" 2>/dev/null${service ? ` | grep -iF -e ${quote(service.replace(/\.service$/, ""))}` : ""}${grep(words)}${tail}; exit 0; done; ${blind("log")}; fi`,
  };
}

/** Where a path leads in the end, through any links. Asked first, so that what must not be read is known by its real name. */
export const realLook = (path: string): string => `${ADMIN}
$A readlink -f -- ${quote(path)} 2>/dev/null || readlink -f -- ${quote(path)} 2>/dev/null || printf '%s\\n' ${quote(path)}`;
export function checked(real: string): string {
  const path = pathOf(real);
  if (neverRead(path)) throw refuse(path);
  return path;
}
/** Sets F to the file and R to how it may be read. As administrator only what is under /etc and /var/log is read. */
const reading = (real: string) => `F=${quote(real)}; R=''; if [ ! -r "$F" ]; then case "$F" in /etc/*|/var/log/*) R="$A";; esac; fi`;
const THERE = `$R test -e "$F" || { ${blind("noFile")}; exit 0; }; $R test -r "$F" || { ${blind("file")}; exit 0; }`;

/** So much of a file is read. */
export const FILE_MOST = 2 * 1024 * 1024;
/**
 * The lines that were asked for are taken out here and not on the server: passwords are found by what stands around
 * them, and whoever picks the lines could leave that out. `pick` gets the file with those hidden already.
 */
export function fileLook(o: { path?: unknown; from?: unknown; lines?: unknown; contains?: unknown }, real?: string): Look & { pick: (text: string) => string } {
  const path = pathOf(o.path);
  if (neverRead(path)) throw refuse(path);
  const from = linesOf(o.from, 10_000_000, 1);
  const n = linesOf(o.lines, 600, 300);
  const words = wordsOf(o.contains);
  return {
    title: path, shown: words ? `grep -n -i "${words}" ${path}` : `sed -n '${from},${from + n - 1}p' ${path}`,
    script: `${reading(real ?? path)}
$R test -d "$F" && { echo "This is a folder, not a file."; exit 0; }
${THERE}
if [ "$($R head -c 4000 -- "$F" | wc -c)" != "$($R head -c 4000 -- "$F" | tr -d '\\0' | wc -c)" ]; then echo "This is not a text file."; exit 0; fi
echo "Lines in all: $($R cat -- "$F" | wc -l)"
$R head -c ${FILE_MOST} -- "$F"`,
    pick: (text) => {
      const [head, ...all] = text.split("\n");
      if (!/^Lines in all: \d+$/.test(head!)) return text;
      const numbered = all.map((line, i) => ({ line, i: i + 1 }));
      const low = words.toLowerCase();
      const lines = words ? numbered.filter(({ line }) => line.toLowerCase().includes(low)).slice(0, n).map(({ line, i }) => `${i}:${line}`) : all.slice(from - 1, from - 1 + n);
      const more = Number(/\d+/.exec(head!)![0]) > all.length + 1;
      return [head, ...(more ? [`(Only the first ${all.length} lines are read here, the file is too large.)`] : []), ...lines].join("\n");
    },
  };
}

export function folderLook(o: { path?: unknown }): Look {
  const path = pathOf(o.path ?? "/");
  if (/^\/(?:proc|sys)(?:\/|$)/.test(path)) throw wrong("There is nothing to read there.");
  return {
    title: path, shown: `ls -la ${path}`,
    script: `R=''; [ -r ${quote(path)} ] || case ${quote(path)} in /etc|/etc/*|/var/log|/var/log/*) R="$A";; esac
T=''; ls -d --time-style=long-iso / >/dev/null 2>&1 && T='--time-style=long-iso'
$R test -d ${quote(path)} && $R test -r ${quote(path)} || { ${blind("folder")}; exit 0; }
$R ls -lA $T -- ${quote(path)} 2>&1 | head -n 300`,
  };
}

const WEB_LOGS = ["/var/log/nginx/access.log", "/var/log/apache2/access.log", "/var/log/httpd/access_log", "/var/log/caddy/access.log", "/var/log/apache2/other_vhosts_access.log"];
/** The first of the usual places where a web server has written something. */
export const findWebLog = `${ADMIN}
for f in ${WEB_LOGS.join(" ")}; do if [ -s "$f" ] || { [ -n "$A" ] && $A test -s "$f"; }; then echo "$f"; exit 0; fi; done`;

/** The log of a web server, to be counted: the newest part of it as compressed text, oldest line first. */
export function webLogLook(o: { real: string } | { container: unknown; since?: unknown }, bytes: number): Look {
  const send = `| tail -c ${bytes} | nice gzip -1 -c`;
  if ("container" in o) {
    const name = nameOf(o.container, "container");
    const since = sinceOf(o.since);
    return { title: `Container ${name}`, shown: `docker logs ${name}`, script: `${DOCKER.replace("exit 0", ">&2; exit 3")}\n$D logs${since ? ` --since ${quote(since.docker)}` : ""} ${quote(name)} 2>/dev/null ${send}` };
  }
  return {
    title: o.real, shown: `cat ${o.real} and its older parts`,
    // Older parts are named access.log.2.gz or access_log-20261220. Whatever begins with its name is the same log.
    script: `${reading(o.real)}
$R test -r "$F" || { echo "This user may not read $F." >&2; exit 3; }
$R sh -c 'ls -1tr -- "$1" "$1".[0-9]* "$1"-[0-9]* 2>/dev/null' sh "$F" | tail -n 40 | while IFS= read -r f; do $R zcat -f -- "$f" 2>/dev/null; done ${send}`,
  };
}

/** What is noted of a server when it is connected, as lines of name=value. */
export const ABOUT = `${ADMIN}
${TRUENAS}; if [ -n "$V" ]; then echo "os=TrueNAS $V"; else ( . /etc/os-release 2>/dev/null && echo "os=${"$"}{NAME} ${"$"}{VERSION_ID}" ) || echo "os=$(uname -s) $(uname -r)"; fi
echo "cpus=$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN)"
echo "memory=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null)"
df -kP / | awk 'NR==2 {print "disk=" int($2/1048576); print "used=" $3/1048576}'
if [ "$(id -u)" = 0 ] || [ -n "$A" ]; then echo admin=yes; fi`;
