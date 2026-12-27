import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { quote } from "./ssh.ts";

/*
 * What makes a change safe to try: copies of the files a command names, so that it can be taken back, and a watcher on
 * the server that takes a change back by itself when nobody can sign in after it. Copies stay on that server, where
 * only the account that made them can read them. Nothing here depends on what the AI says or thinks of.
 */

/* ---- what a command is about ---- */

/** Programs that only show something, with whatever is after them. */
const SHOWS = /^(?:cat|zcat|head|tail|ls|grep|egrep|fgrep|zgrep|wc|stat|file|df|du|free|uptime|uname|id|whoami|who|w|last|ps|lsblk|lscpu|lspci|lsusb|cut|tr|sleep|which|readlink|realpath|basename|dirname|nproc|sha256sum|md5sum|getent|cd|pwd|echo|printf|true|test|\[)$/;
/** Those that show something when they are called like this. */
const SHOWS_SO = [
  /^systemctl(?:\s+--?[\w=-]+)*\s+(?:status|is-active|is-enabled|is-failed|list-\w[\w-]*|show|cat)\b/,
  /^journalctl(?![\s\S]*--(?:vacuum|rotate|flush|sync|relinquish|smart|update|setup|cursor-file))/,
  /^(?:docker|podman)\s+(?:ps|logs|images|inspect|stats|info|version|compose\s+(?:ps|logs))\b/,
  /^zpool\s+(?:status|list|get|iostat|history)\b/, /^zfs\s+(?:list|get)\b/,
  /^ufw\s+(?:status|show)\b/, /^ip6?tables(?=[\s\S]*\s-(?:\w*[LS]|-list))(?:\s+(?:-[nvxLS]+|--list|--list-rules|--line-numbers|-t\s+\w+|[A-Z][\w-]*))+\s*$/, /^nft\s+(?:-\w+\s+)*list\b/,
  /^ip(?:\s+-(?!b|f)\w+)*\s+(?:a|addr|address|r|route|l|link|n|neigh)(?:\s+(?:show|list|ls)\b[^\n]*)?\s*$/, /^ss(?!\s[\s\S]*(?:-\w*K|--kill))(?:\s|$)/,
  /^sshd\s+-[tT]\s*$/, /^nginx\s+-[tT]\s*$/, /^sed\s+-n\s+'\d+(?:,\d+)?p'(?:\s+[^\s-]\S*)*\s*$/, /^sort(?!\s[\s\S]*(?:-\w*o|--output|--compress|--files0|-\w*T))(?:\s|$)/,
  /^find\s(?![\s\S]*-(?:delete|exec|execdir|ok|okdir|fprint\w*|fls)\b)/, /^command\s+-v\s/, /^passwd\s+-S\b/,
];
/** Whether a command surely changes nothing. In doubt it does. */
export function onlyReads(command: string): boolean {
  const plain = command.replace(/(?:\d|&)?>>?\s*\/dev\/null(?=$|[\s;&|)])/g, " ").replace(/\d>&\d/g, " ");
  if (/[>\\]/.test(plain)) return false;
  return plain.split(/[;&|\n(){}`]+/).every((part) => {
    const text = part.replace(/^[\s$]+/, "").replace(/^sudo\s+/, "").trim();
    return !text || SHOWS.test(text.split(/\s/)[0]!) || SHOWS_SO.some((is) => is.test(text));
  });
}

export type Door = "ssh" | "firewall" | "network" | "accounts";
const starts = (list: string) => `(?:^|[\\s;&|(\`"'/])(?:${list})(?=$|[\\s;&|)\`"'])`;
const DOORS: [Door, RegExp][] = [
  ["ssh", new RegExp(`${starts("sshd")}|\\bsshd?_config\\b|/etc/ssh\\b|\\bauthorized_keys|\\b(?:systemctl|service|rc-service)\\b[^;&|\\n]*\\bssh|/etc/hosts\\.(?:allow|deny)`)],
  ["firewall", new RegExp(`${starts("ufw|iptables|ip6tables|iptables-restore|ip6tables-restore|nft|firewall-cmd")}|/etc/(?:ufw|nftables|iptables|firewalld)\\b|\\b(?:systemctl|service)\\b[^;&|\\n]*\\b(?:ufw|nftables|iptables|firewalld)`)],
  ["network", new RegExp(`${starts("netplan|nmcli|ifconfig|ifup|ifdown")}|\\bip\\s+(?:-\\w+\\s+)*(?:l|link|a|addr|address|r|route|rule)\\s+(?:set|add|del|delete|flush|replace|change)\\b|/etc/(?:netplan|network|NetworkManager|systemd/network)\\b|\\b(?:systemctl|service)\\b[^;&|\\n]*\\b(?:networking|NetworkManager|systemd-networkd)`)],
  ["accounts", new RegExp(`${starts("userdel|deluser|usermod|passwd|chpasswd|visudo|gpasswd|delgroup|groupdel|chsh")}|/etc/(?:sudoers|passwd|shadow|group|pam\\.d|security)\\b`)],
];
/** The ways in that a command may close. */
export const doorsOf = (command: string): Door[] => (onlyReads(command) ? [] : DOORS.filter(([, is]) => is.test(command)).map(([door]) => door));

const PROGRAMS = /^\/(?:usr\/)?(?:s?bin|lib|lib64|libexec)\//;
const MOST_PATHS = 60;
/** A path as a word of the shell: what stands for a folder is left to the shell there, all else is quoted. */
type Path = { from: "/" | "~" | "."; rest: string };
const wordOf = ({ from, rest }: Path): string => (from === "/" ? quote(`/${rest}`) : `"$${from === "~" ? "HOME" : "PWD"}"${rest ? quote(`/${rest}`) : ""}`);
const pathFrom = (text: string): Path => (/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.test(text) ? { from: "~", rest: text.replace(/^(?:~|\$HOME|\$\{HOME\})\/*/, "") } : text.startsWith("/") ? { from: "/", rest: text.replace(/^\/+/, "") } : { from: ".", rest: text.replace(/^(?:\.\/+)+/, "") });
const under = (base: Path, path: Path): Path => (path.from !== "." ? path : { from: base.from, rest: [base.rest, path.rest].filter(Boolean).join("/") });

/** The files that a command names, as words of the shell. It finds what stands there in full, not what a program works out. */
export function pathsIn(command: string): { paths: string[]; folders: boolean } {
  const found = new Map<string, Path>();
  let here: Path = { from: ".", rest: "" };
  const bases = [here];
  const words = command.match(/"[^"$`\\\n]*"|'[^'\n]*'|[^\s;&|()<>"'`=,{}]+|\$\{HOME\}[^\s;&|()<>"'`]*/g) ?? [];
  const names: string[] = [];
  words.forEach((w, i) => {
    const text = w.replace(/^["']|["']$/g, "").replace(/(?<=.)\/+$/, "");
    if (words[i - 1] === "cd") {
      here = under(here, pathFrom(text));
      bases.push(here);
      return;
    }
    if (!text || text.startsWith("-") || text.length > 400 || text.includes("://") || text.includes("$") && !/^\$(?:HOME|\{HOME\})\//.test(text)) return;
    // A name without a dot or a slash is one only where the command went into a folder, or writes to it.
    names.push(text);
  });
  for (const text of names) {
    const path = pathFrom(text);
    if (path.from !== ".") found.set(wordOf(path), path);
    else if (/^[\p{L}\p{N}_.][\p{L}\p{N}_.@+*?/ -]*$/u.test(text) && !/^\.+$/.test(text)) for (const b of bases) found.set(wordOf(under(b, path)), under(b, path));
  }
  const paths = [...found].filter(([, p]) => p.rest && !(p.from === "/" && PROGRAMS.test(`/${p.rest}`)));
  // Those written in full first: there is room for so many.
  paths.sort(([, a], [, b]) => Number(a.from === ".") - Number(b.from === "."));
  return { paths: paths.slice(0, MOST_PATHS).map(([word]) => word), folders: /(?:^|[\s;&|(/])(?:rm|mv|rsync|chmod|chown|find)\s/.test(command) };
}

/* ---- scripts ---- */

/** Where this keeps things on a server: `base` for the administrator, a folder of their own for everyone else. */
export interface Where {
  root: boolean;
  base: string;
  etc: string;
  id: string;
}
const baseOf = (w: Where) => (w.root ? quote(w.base) : `"$HOME/.local/state/sys-admin"`);
export const DAYS = 30;
const FILE_MOST = 2 * 1024 * 1024;
const ALL_MOST = 8 * 1024 * 1024;

/** What a file is like: its kind, its content and who may do what with it. "-" is one that is not there. */
const SIGN = `IFS=
mo() { stat -c '%a:%u:%g' "$1" 2>/dev/null || stat -f '%Lp:%u:%g' "$1" 2>/dev/null; }
ha() { { sha256sum || shasum -a 256 || cksum; } 2>/dev/null | cut -d' ' -f1; }
sg() {
  if [ -L "$1" ]; then echo "l:$(readlink "$1" | ha)"
  elif [ -f "$1" ]; then z=$(wc -c <"$1" 2>/dev/null | tr -d ' '); [ -n "$z" ] || { echo "?"; return; }
    if [ "$z" -gt ${FILE_MOST} ]; then echo "big"; else echo "f:$(ha <"$1"):$(mo "$1")"; fi
  elif [ -d "$1" ]; then echo "d:$(mo "$1")"
  elif [ -e "$1" ]; then echo "?"
  else echo "-"; fi
}`;

const folder = (w: Where) => `umask 077
B=${baseOf(w)}; D="$B/copies/${w.id}"
no() { printf 'no\\t%s\\n' "$1"; rm -rf "$D"; exit 0; }
mkdir -p "$D" 2>/dev/null && chmod 700 "$B" "$B/copies" "$D" 2>/dev/null || no "nothing can be written to $B"`;

/** Copies what is named. Each line of its answer is one file: number, what it is like, path. */
export function copyScript(w: Where, o: { paths: string[]; folders: boolean }): string {
  return `${SIGN}
${folder(w)}
find "$B/copies" -mindepth 1 -maxdepth 1 -type d -mtime +${DAYS} -exec rm -rf {} + 2>/dev/null
n=0; t=0; l=0; T=$(printf '\\t')
one() {
  case "$1" in *"$T"*|/proc/*|/sys/*|/dev/*|"$B"/*) return 0;; esac
  l=$((l+\${#1})); [ "$n" -lt 160 ] && [ "$l" -lt 20000 ] || return 0
  grep -qxF -- "$1" "$D/seen" 2>/dev/null && return 0
  printf '%s\\n' "$1" >>"$D/seen" 2>/dev/null || no "the disk is full"
  s=$(sg "$1")
  case "$s" in
    f:*) [ -r "$1" ] || return 0; z=$(wc -c <"$1" | tr -d ' '); [ $((t+z)) -le ${ALL_MOST} ] || return 0; t=$((t+z)); cp -p "$1" "$D/$n" 2>/dev/null || no "a copy could not be written, perhaps because the disk is full";;
    l:*) cp -P "$1" "$D/$n" 2>/dev/null || return 0;;
    d:*) ;;
    -) [ -d "\${1%/*}" ] || return 0;;
    *) return 0;;
  esac
  printf '%s\\t%s\\t%s\\n' "$n" "$s" "$1"; n=$((n+1))
}
add() {
  if [ -L "$1" ]; then one "$1"; r=$(readlink -f "$1" 2>/dev/null); [ -n "$r" ] && [ -f "$r" ] && one "$r"
  elif [ -d "$1" ]; then
    [ "$2" = 1 ] || return 0
    find "$1" \\( -type f -o -type l -o -type d \\) -print 2>/dev/null | head -n 151 >"$D/list"
    [ "$(wc -l <"$D/list" | tr -d ' ')" -le 150 ] && [ "$(du -sk "$1" 2>/dev/null | cut -f1)" -le 5120 ] || return 0
    while read -r f; do one "$f"; done <"$D/list"
  else one "$1"; fi
}
t() { for q in $1; do add "$q" ${o.folders ? 1 : 0}; done; }
${o.paths.map((p) => `t ${p}`).join("\n")}
rm -f "$D/seen" "$D/list"; :`;
}

/** Which of the files that a command names are there and small enough to copy, as far as this account sees them. */
export const thereScript = (paths: string[]): string => `IFS=; for p in ${paths.join(" ")}; do for q in $p; do [ -f "$q" ] || continue; z=$(wc -c <"$q" | tr -d ' '); [ "\${z:-0}" -le ${FILE_MOST} ] && printf 'there=%s\\n' "$q"; done; done 2>/dev/null | head -n 40`;

export interface Entry {
  n: number;
  was: string;
  now: string;
  path: string;
}
export function readEntries(out: string): Omit<Entry, "now">[] {
  return out.split("\n").flatMap((line) => {
    const m = /^(\d{1,3})\t([\w:?-]+)\t(\/[^\t]*)$/.exec(line);
    return m && !m[3]!.includes("\ufffd") ? [{ n: Number(m[1]), was: m[2]!, path: m[3]! }] : [];
  });
}

/** What the same files are like now. */
export const lookScript = (entries: Pick<Entry, "n" | "path">[]): string => `${SIGN}\n${entries.map((e) => `printf '%s\\t%s\\n' ${e.n} "$(sg ${quote(e.path)})"`).join("\n")}`;
export const dropScript = (w: Where): string => `rm -rf ${baseOf(w)}/copies/${w.id}`;

/** What changed of it, and could be put back. */
export function changedOf(before: Omit<Entry, "now">[], out: string): Entry[] {
  const now = new Map(out.split("\n").flatMap((l) => (/^\d+\t[\w:?-]+$/.test(l) ? [l.split("\t") as [string, string]] : [])));
  return before.flatMap((e) => {
    const is = now.get(String(e.n));
    if (!is || is === "?" || is === e.was) return [];
    // Of a folder only that it is gone, and a new one is not taken away: more may be in it.
    if (e.was.startsWith("d:") ? is !== "-" : e.was === "-" && !/^[fl]:/.test(is)) return [];
    if (is.startsWith("d:")) return [];
    return [{ ...e, now: is }];
  });
}

/** Puts files back as they were. Unless `anyway`, it touches nothing when one of them was changed since. */
export function undoScript(w: Where, entries: Entry[], anyway: boolean): string {
  const by = (kind: (was: string) => boolean) => entries.filter((e) => kind(e.was));
  const [mode, owner] = [(was: string) => was.split(":").at(-3)!, (was: string) => was.split(":").slice(-2).join(":")];
  // Each path stands here once: a script is one word for sudo, and those have a limit.
  const p = (e: Entry) => `"$p${e.n}"`;
  const kept = entries.filter((e) => /^[fl]:/.test(e.was));
  const lines = [
    ...by((s) => s.startsWith("d:")).sort((a, b) => a.path.length - b.path.length).map((e) => `dir ${p(e)} ${mode(e.was)} ${owner(e.was)}`),
    ...by((s) => s.startsWith("f:")).map((e) => `back ${e.n} ${p(e)} ${mode(e.was)} ${owner(e.was)}`),
    ...by((s) => s.startsWith("l:")).map((e) => `link ${e.n} ${p(e)}`),
    ...by((s) => s === "-").map((e) => `gone ${p(e)}`),
  ];
  return `${SIGN}
B=${baseOf(w)}; D="$B/copies/${w.id}"
${entries.map((e) => `p${e.n}=${quote(e.path)}`).join("\n")}
${kept.length ? `for i in ${kept.map((e) => `"${e.n}"`).join(" ")}; do [ -e "$D/$i" ] || [ -L "$D/$i" ] || { echo gone; exit 0; }; done` : ""}
${anyway ? "" : `X=''\nsame() { [ "$(sg "$1")" = "$2" ] || { printf 'other\\t%s\\n' "$1"; X=1; }; }\n${entries.map((e) => `same ${p(e)} ${e.now}`).join("\n")}\n[ -z "$X" ] || exit 0`}
dir() { [ -d "$1" ] || { mkdir -p "$1" && chmod "$2" "$1"; chown "$3" "$1"; }; }
back() {
  mkdir -p "\${2%/*}"
  [ -L "$2" ] && rm -f "$2"
  # Written into the file that is there, so that a container which has this very file sees it too.
  if [ -f "$2" ] && cat "$D/$1" >"$2"; then :; else rm -f "$2"; cp -p "$D/$1" "$2"; fi
  chown "$4" "$2"; chmod "$3" "$2"; command -v restorecon >/dev/null && restorecon "$2"
}
link() { { [ -d "$2" ] && [ ! -L "$2" ]; } || { rm -f "$2"; cp -P "$D/$1" "$2"; }; }
gone() { [ -f "$1" ] || [ -L "$1" ] || return 0; rm -f "$1"; }
{
${lines.join("\n")}
} >/dev/null 2>&1
F=''
is() { [ "$(sg "$1")" = "$2" ] || { case "$2" in d:*) [ -d "$1" ] && return 0;; esac; printf 'left\\t%s\\n' "$1"; F=1; }; }
${entries.map((e) => `is ${p(e)} ${e.was}`).join("\n")}
[ -n "$F" ] || { rm -rf "$D"; echo back; }`;
}

/* ---- the way in ---- */

/** Seconds that there are to sign in again after a command, before the server takes it back. */
export const WINDOW = 90;

const placesOf = (w: Where, doors: Door[], user: string): string[] => {
  const e = (list: string) => list.split(" ").map((p) => quote(`${w.etc}/${p}`));
  return [
    ...(doors.includes("ssh") ? [`"$H/.ssh/authorized_keys"`, `"$H/.ssh/authorized_keys2"`, ...(w.root ? e("ssh hosts.allow hosts.deny") : [])] : []),
    ...(w.root && doors.includes("firewall") ? e("ufw default/ufw nftables.conf iptables sysconfig/iptables sysconfig/ip6tables firewalld") : []),
    ...(w.root && doors.includes("network") ? e("netplan network/interfaces network/interfaces.d NetworkManager/system-connections systemd/network resolv.conf hosts") : []),
    ...(w.root && doors.includes("accounts") ? e("passwd shadow group gshadow sudoers sudoers.d pam.d security") : []),
  ].filter(() => !!user);
};

/** Wakes up what reads these files. */
const restarts = (doors: Door[]): string => [
  "command -v systemctl >/dev/null 2>&1 && systemctl daemon-reload 2>/dev/null",
  ...(doors.includes("network") ? ["command -v netplan >/dev/null 2>&1 && netplan apply 2>/dev/null", "for u in NetworkManager systemd-networkd networking; do systemctl is-active --quiet $u 2>/dev/null && systemctl restart $u 2>/dev/null; done"] : []),
  ...(doors.includes("ssh") || doors.includes("accounts")
    ? [`R=''; for u in ssh.socket ssh.service sshd.service; do grep -qx "$u" "$G/active" 2>/dev/null && systemctl restart $u 2>/dev/null && R=1; done`, `[ -n "$R" ] || for u in ssh sshd; do { service $u status && service $u restart; } >/dev/null 2>&1 || { rc-service $u status && rc-service $u restart; } >/dev/null 2>&1; done`]
    : []),
].join("\n");

/**
 * Starts the watcher. It waits until the command is over, then for somebody to say that they could sign in again. When
 * nobody does, it puts the files and the rules of the firewall back as they were before.
 */
export function guardScript(w: Where, o: { doors: Door[]; user: string; minutes: number; window: number }): string {
  const places = placesOf(w, o.doors, o.user);
  const rules = w.root && (o.doors.includes("firewall") || o.doors.includes("network"));
  const watcher = `G=__G__
: >"$G/up"
i=0; k=0
while [ "$i" -lt ${o.minutes * 60 + o.window + 60} ]; do
  [ -d "$G/claim" ] && exit 0
  [ -e "$G/now" ] && break
  if [ -s "$G/pid" ] && ! kill -0 "$(cat "$G/pid")" 2>/dev/null; then k=$((k+1)); [ "$k" -gt ${o.window} ] && break; fi
  sleep 1; i=$((i+1))
done
mkdir "$G/claim" 2>/dev/null || exit 0
j=0
while read -r p; do
  c="$G/s$j"
  if [ -d "$c" ] && [ ! -L "$c" ]; then
    [ -d "$p" ] && (cd "$p" && find . \\( -type f -o -type l \\) -print) | while read -r f; do [ -e "$c/$f" ] || [ -L "$c/$f" ] || rm -f "$p/$f"; done
    mkdir -p "$p"; cp -a "$c/." "$p/"
  elif [ -e "$c" ] || [ -L "$c" ]; then mkdir -p "\${p%/*}"; [ -L "$c" ] && rm -f "$p"; cp -a "$c" "$p"
  elif [ -f "$p" ] || [ -L "$p" ]; then rm -f "$p"; fi
  j=$((j+1))
done <"$G/places"
${rules
    ? `if [ -s "$G/nft" ]; then nft -f "$G/nft"
else
  if [ -e "$G/tables" ]; then nft list tables 2>/dev/null | while read -r t; do grep -qxF -- "$t" "$G/tables" || nft "delete $t"; done; fi
  [ -s "$G/ip4" ] && iptables-restore <"$G/ip4"; [ -s "$G/ip6" ] && ip6tables-restore <"$G/ip6"
fi`
    : ":"}
${restarts(o.doors)}
: >"$G/back"
rm -rf "$G"/s[0-9]* "$G/nft" "$G/ip4" "$G/ip6"`;
  return `${folder(w)}
G="$D/guard"; mkdir -p "$G" || no "nothing can be written to $B"
H=$( (getent passwd ${quote(o.user)} 2>/dev/null || grep -- ${quote(`^${o.user.replace(/[.\\$]/g, "\\$&")}:`)} /etc/passwd) 2>/dev/null | head -n 1 | cut -d: -f6); ${w.root ? "" : `H="$HOME"; `}[ -n "$H" ] || H="$HOME"
n=0; : >"$G/places"
for p in ${places.join(" ") || `"$H/.ssh/authorized_keys"`}; do
  printf '%s\\n' "$p" >>"$G/places"
  if [ -e "$p" ] || [ -L "$p" ]; then cp -a "$p" "$G/s$n" 2>/dev/null || no "a copy of $p could not be made"; fi
  n=$((n+1))
done
for u in ssh.socket ssh.service sshd.service; do systemctl is-active --quiet $u 2>/dev/null && echo $u; done >"$G/active"
${rules
    ? `# With rules of an older kind in it, the list cannot be read in again as a whole.
if command -v nft >/dev/null 2>&1 && nft list ruleset >"$G/rules" 2>/dev/null; then
  nft list tables >"$G/tables" 2>/dev/null
  grep -qE '(^|[[:space:]])xt ' "$G/rules" || { echo 'flush ruleset'; cat "$G/rules"; } >"$G/nft"
fi
rm -f "$G/rules"
open() { grep -q '^[*]filter' "$1" 2>/dev/null || printf '*filter\\n:INPUT ACCEPT [0:0]\\n:FORWARD ACCEPT [0:0]\\n:OUTPUT ACCEPT [0:0]\\nCOMMIT\\n' >>"$1"; }
if command -v iptables-save >/dev/null 2>&1; then iptables-save >"$G/ip4" 2>/dev/null && open "$G/ip4"; ip6tables-save >"$G/ip6" 2>/dev/null && open "$G/ip6"; fi`
    : ":"}
printf '%s\\n' ${quote(watcher).replace("__G__", `'"'$G'"'`)} >"$G/watch.sh" || no "nothing can be written to $B"
U=''
${w.root ? `if [ -d /run/systemd/system ] && command -v systemd-run >/dev/null 2>&1; then systemd-run --quiet --collect --unit=sys-admin-${w.id} sh "$G/watch.sh" </dev/null >/dev/null 2>&1 && U=1; fi` : ":"}
[ -n "$U" ] || if command -v setsid >/dev/null 2>&1; then setsid sh "$G/watch.sh" </dev/null >/dev/null 2>&1 & else nohup sh "$G/watch.sh" </dev/null >/dev/null 2>&1 & fi
for i in 1 2 3 4 5 6 7 8 9 10; do [ -e "$G/up" ] && break; sleep 0.3 2>/dev/null || sleep 1; done
[ -e "$G/up" ] || no "the watcher did not start"
echo watched`;
}
const guardOf = (w: Where) => `${baseOf(w)}/copies/${w.id}/guard`;
/** The first lines of a command that is watched: when this process is gone, it is over. */
export const watchedBy = (w: Where): string => `echo $$ >${guardOf(w)}/pid`;
/** Somebody could sign in again, so it stays. Only one of the two can come first. */
export const keepScript = (w: Where): string => `G=${guardOf(w)}; if mkdir "$G/claim" 2>/dev/null; then echo kept; rm -rf "$G"/s[0-9]* "$G/nft" "$G/ip4" "$G/ip6"; else echo late; fi`;
export const nowScript = (w: Where): string => `: >${guardOf(w)}/now`;
export const backScript = (w: Where): string => `[ -e ${guardOf(w)}/back ] && echo back; :`;

/** After an undo of files that a door goes by: what is running reads them again. */
export const wakeScript = (doors: Door[]): string => [
  ...(doors.includes("ssh") ? ["for u in ssh sshd; do systemctl is-active --quiet $u 2>/dev/null && systemctl reload $u; done"] : []),
  ...(doors.includes("firewall") ? ["command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active' && ufw reload", "systemctl is-active --quiet firewalld 2>/dev/null && firewall-cmd --reload"] : []),
  ...(doors.includes("network") ? ["command -v netplan >/dev/null 2>&1 && netplan apply"] : []),
].join("\n");

/* ---- what can be taken back ---- */

export interface Undo {
  id: string;
  owner: string;
  serverId: string;
  root: boolean;
  shell: "bash" | "sh";
  way: "plain" | "free" | "password";
  entries: Entry[];
  doors: Door[];
  /** Its command was one that asks who is there first. */
  sure: boolean;
  at: number;
  undone?: number;
}
export type How = "changed" | "removed" | "made";
export const howOf = (e: Entry): How => (e.was === "-" ? "made" : e.now === "-" ? "removed" : "changed");
/** What a person is shown of it. Folders come back too, but are not worth a line. */
export const filesOf = (entries: Entry[]): { path: string; how: How }[] => {
  const files = entries.filter((e) => !e.was.startsWith("d:"));
  return (files.length ? files : entries).map((e) => ({ path: e.path.slice(0, 900), how: howOf(e) }));
};

const MOST_UNDOS = 500;
/** The list of what can be taken back: paths, and never what is in the files. */
export class Undos {
  private all: Undo[] = [];
  private readonly file: string;
  constructor(file: string) {
    this.file = file;
    try {
      this.all = (JSON.parse(readFileSync(file, "utf8")) as { undos: Undo[] }).undos;
    } catch (err) {
      // Without this list nothing can be taken back, but servers can still be looked after.
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("The list of what can be undone could not be read:", (err as Error).message);
    }
  }
  private save(next: Undo[]): void {
    const since = Date.now() - DAYS * 24 * 3_600_000;
    this.all = next.filter((u) => u.at > since).slice(-MOST_UNDOS);
    writeFileSync(`${this.file}.new`, JSON.stringify({ v: 1, undos: this.all }), { mode: 0o600 });
    chmodSync(`${this.file}.new`, 0o600);
    renameSync(`${this.file}.new`, this.file);
  }
  static id = (): string => randomUUID();
  put(undo: Undo): void {
    this.save([...this.all, undo]);
  }
  done(id: string): void {
    this.save(this.all.map((u) => (u.id === id ? { ...u, undone: Date.now() } : u)));
  }
  of(owner: string): Undo[] {
    const since = Date.now() - DAYS * 24 * 3_600_000;
    return this.all.filter((u) => u.owner === owner && u.at > since);
  }
  forget(serverId: string): void {
    if (this.all.some((u) => u.serverId === serverId)) this.save(this.all.filter((u) => u.serverId !== serverId));
  }
}
