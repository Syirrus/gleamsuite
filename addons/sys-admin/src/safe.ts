import { randomUUID } from "node:crypto";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { onlyReads } from "./reads.ts";
import { quote } from "./ssh.ts";

/*
 * What makes a change safe to try: copies of the files a command names, so that it can be taken back, and a watcher on
 * the server that takes a change back by itself when nobody can sign in after it. Copies stay on that server, where
 * only the account that made them can read them. Nothing here depends on what the AI says or thinks of.
 */

/* ---- what a command is about ---- */

export type Door = "ssh" | "firewall" | "network" | "accounts";
const starts = (list: string) => `(?:^|[\\s;&|(\`"'/])(?:${list})(?=$|[\\s;&|)\`"'])`;
const DOORS: [Door, RegExp][] = [
  // The home folder too: with rights that are too wide on it, a key is refused.
  ["ssh", new RegExp(`/\\.ssh(?=$|[\\s/;&|)"'])|\\b(?:chmod|chown|chgrp|setfacl|rm|mv)\\b[^;&|\\n]*\\s(?:~|"?\\$(?:HOME|\\{HOME\\})"?|/root|/home/[^\\s/;&|]+)/?(?=$|[\\s;&|)])|${starts("sshd")}|\\bsshd?_config\\b|/etc/ssh\\b|\\bauthorized_keys|\\b(?:systemctl|service|rc-service)\\b[^;&|\\n]*\\bssh|/etc/hosts\\.(?:allow|deny)`)],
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
}
ino() { stat -c '%d:%i' "$1" 2>/dev/null || stat -f '%d:%i' "$1" 2>/dev/null; }`;
/**
 * Goes into the folder of a file, and for the administrator only when it is the very one that was copied from. Somebody
 * else on the server may own that folder, and put a link to /etc in its place while nobody looks.
 */
const GO = (w: Where): string => `go() { b="./\${1##*/}"; cd -P "\${1%/*}/" 2>/dev/null || { [ -e "\${1%/*}/" ] && return 1; return 2; }; ${w.root ? '[ "$(ino .)" = "$2" ]' : ":"}; }`;

const folder = (w: Where) => `umask 077
B=${baseOf(w)}; D="$B/copies/${w.id}"
no() { printf 'no\\t%s\\n' "$1"; rm -rf "$D"; exit 0; }
mkdir -p "$D" 2>/dev/null && chmod 700 "$B" "$B/copies" "$D" 2>/dev/null || no "nothing can be written to $B"`;

/** Copies what is named. Each line of its answer is one file: number, what it is like, path. */
export function copyScript(w: Where, o: { paths: string[]; folders: boolean }): string {
  return `${SIGN}
${folder(w)}
find "$B/copies" -mindepth 1 -maxdepth 1 -type d -mtime +${DAYS} -exec rm -rf {} + 2>/dev/null
n=0; t=0; l=0; T=$(printf '\\t'); W=$PWD
one() { copy "$1"; cd "$W" 2>/dev/null || cd /; }
copy() {
  case "$1" in *"$T"*|/proc/*|/sys/*|/dev/*|"$B"/*) return 0;; esac
  l=$((l+\${#1})); [ "$n" -lt 160 ] && [ "$l" -lt 20000 ] || return 0
  grep -qxF -- "$1" "$D/seen" 2>/dev/null && return 0
  printf '%s\\n' "$1" >>"$D/seen" 2>/dev/null || no "the disk is full"
  # From inside its folder, so that nothing on the way there can be swapped between two steps.
  f="./\${1##*/}"; cd -P "\${1%/*}/" 2>/dev/null || return 0
  i=$(ino .); [ -n "$i" ] || return 0
  s=$(sg "$f")
  case "$s" in
    f:*) [ -r "$f" ] || return 0; z=$(wc -c <"$f" | tr -d ' '); [ $((t+z)) -le ${ALL_MOST} ] || return 0; t=$((t+z)); cp -pP "$f" "$D/$n" 2>/dev/null || no "a copy could not be written, perhaps because the disk is full"
      # What was copied has to be what was looked at.
      h=\${s#f:}; [ ! -L "$D/$n" ] && [ "$(ha <"$D/$n")" = "\${h%%:*}" ] || { rm -f "\${D:?}/\${n:?}"; return 0; };;
    l:*) cp -P "$f" "$D/$n" 2>/dev/null && [ -L "$D/$n" ] || { rm -f "\${D:?}/\${n:?}"; return 0; };;
    d:*|-) ;;
    *) return 0;;
  esac
  printf '%s\\t%s\\t%s\\t%s\\n' "$n" "$s" "$i" "$1"; n=$((n+1))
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
  /** The folder it is in, by its number on the disk: a name can come to lead somewhere else. */
  in: string;
  path: string;
}
export function readEntries(out: string): Omit<Entry, "now">[] {
  return out.split("\n").flatMap((line) => {
    const m = /^(\d{1,3})\t([\w:?-]+)\t(\d+:\d+)\t(\/[^\t]*)$/.exec(line);
    return m && !m[4]!.includes("\ufffd") ? [{ n: Number(m[1]), was: m[2]!, in: m[3]!, path: m[4]! }] : [];
  });
}

/** What the same files are like now. */
export const lookScript = (w: Where, entries: Pick<Entry, "n" | "path" | "in">[]): string => `${SIGN}\n${GO(w)}
look() ( go "$2" "$3"; case $? in 0) s=$(sg "$b");; 2) s=-;; *) s='?';; esac; printf '%s\\t%s\\n' "$1" "$s" )
${entries.map((e) => `look ${e.n} ${quote(e.path)} ${quote(e.in)}`).join("\n")}`;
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
  // Each path stands here once: a script is one word for sudo, and those have a limit. $i… is the folder it is in.
  const p = (e: Entry) => `"$p${e.n}" "$i${e.n}"`;
  const parent = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const kept = entries.filter((e) => /^[fl]:/.test(e.was));
  const lines = [
    // A folder that is made again is a new one, for all that goes into it.
    ...by((s) => s.startsWith("d:")).sort((a, b) => a.path.length - b.path.length).map((e) => {
      const into = entries.filter((o) => parent(o.path) === e.path);
      return `R=$(dir ${p(e)} ${mode(e.was)} ${owner(e.was)})${into.length ? ` && { ${into.map((o) => `i${o.n}=$R;`).join(" ")} }` : ""}`;
    }),
    ...by((s) => s.startsWith("f:")).map((e) => `back ${p(e)} ${e.n} ${mode(e.was)} ${owner(e.was)}`),
    ...by((s) => s.startsWith("l:")).map((e) => `link ${p(e)} ${e.n}`),
    ...by((s) => s === "-").map((e) => `gone ${p(e)}`),
  ];
  return `${SIGN}
${GO(w)}
B=${baseOf(w)}; D="$B/copies/${w.id}"
${entries.map((e) => `p${e.n}=${quote(e.path)}; i${e.n}=${quote(e.in)}`).join("\n")}
sees() ( go "$1" "$2"; case $? in 0) sg "$b";; 2) echo -;; *) echo '?';; esac )
${kept.length ? `for i in ${kept.map((e) => `"${e.n}"`).join(" ")}; do [ -e "$D/$i" ] || [ -L "$D/$i" ] || { echo gone; exit 0; }; done` : ""}
${anyway ? "" : `X=''\nsame() { [ "$(sees "$1" "$2")" = "$3" ] || { printf 'other\\t%s\\n' "$1"; X=1; }; }\n${entries.map((e) => `same ${p(e)} ${e.now}`).join("\n")}\n[ -z "$X" ] || exit 0`}
# Whether nobody else can swap a file in this folder between two steps.
ours() { ${w.root ? `case "$(stat -c '%u:%a' . 2>/dev/null || stat -f '%u:%Lp' . 2>/dev/null)" in 0:*[2367]|0:*[2367]?) return 1;; 0:*) return 0;; *) return 1;; esac` : ":"}; }
dir() (
  go "$1" "$2" && [ ! -e "$b" ] && [ ! -L "$b" ] || exit 1
  h=$(pwd -P); mkdir "$b" && cd -P "$b" || exit 1
  [ "$(pwd -P)" = "\${h%/}/\${b#./}" ] && [ -z "$(ls -A .)" ] || exit 1
  chmod "$3" .; chown "$4" .; ino .
)
back() (
  go "$1" "$2" || exit 1
  if ours; then
    [ -L "$b" ] && rm -f "\${b:?}"
    # Written into the file that is there, so that a container which has this very file sees it too.
    if [ -f "$b" ] && cat "$D/$3" >"$b"; then :; else rm -f "\${b:?}"; cp -p "$D/$3" "$b"; fi
    chown "$5" "$b"; chmod "$4" "$b"
  else
    # A new file, made only if none is there. The copy has its rights and its owner, and they go along with it.
    cp -pPT --remove-destination "$D/$3" "$b"
  fi
  command -v restorecon >/dev/null && restorecon "$b"
)
link() ( go "$1" "$2" || exit 1; [ -d "$b" ] && [ ! -L "$b" ] && exit 1; rm -f "\${b:?}"; ${w.root ? "cp -PT" : "cp -P"} "$D/$3" "$b" )
gone() ( go "$1" "$2" || exit 1; [ -f "$b" ] || [ -L "$b" ] || exit 0; rm -f "\${b:?}" )
{
${lines.join("\n")}
} >/dev/null 2>&1
F=''
is() { s=$(sees "$1" "$2"); [ "$s" = "$3" ] || { case "$3:$s" in d:*:d:*) return 0;; esac; printf 'left\\t%s\\n' "$1"; F=1; }; }
${entries.map((e) => `is ${p(e)} ${e.was}`).join("\n")}
[ -n "$F" ] || { rm -rf "\${D:?}"; echo back; }`;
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

/** Ends a command with all that it started. Only its own shell goes at once: nothing more begins then, and the rest may tidy up. */
const STOP = `kids() { for c in $({ ps -Ao pid=,ppid= || ps -o pid,ppid; } 2>/dev/null | awk -v p="$1" '$2 == p { print $1 }'); do kids "$c"; done; echo "$1"; }
runs() { [ -s "$G/pid" ] && kill -0 "$(cat "$G/pid")" 2>/dev/null; }
stop() {
  runs || return 0
  p=$(cat "$G/pid"); l=$(kids "$p"); kill -KILL "$p" 2>/dev/null; kill -TERM $l 2>/dev/null
  for q in 1 2 3 4 5; do kill -0 $l 2>/dev/null || break; sleep 1; done
  kill -KILL $l 2>/dev/null; :
}`;

/**
 * Starts the watcher. It waits until the command is over, then for somebody to say that they could sign in again. When
 * nobody does, it puts the files and the rules of the firewall back as they were before.
 */
export function guardScript(w: Where, o: { doors: Door[]; user: string; minutes: number; window: number }): string {
  const places = placesOf(w, o.doors, o.user);
  const rules = w.root && (o.doors.includes("firewall") || o.doors.includes("network"));
  const watcher = `G=__G__
${STOP}
: >"$G/up"
i=0; k=0
while [ "$i" -lt ${o.minutes * 60 + o.window + 60} ]; do
  [ -d "$G/claim" ] && exit 0
  [ -e "$G/now" ] && break
  if [ -s "$G/pid" ] && ! runs; then k=$((k+1)); [ "$k" -gt ${o.window} ] && break; fi
  sleep 1; i=$((i+1))
done
mkdir "$G/claim" 2>/dev/null || exit 0
# What is still at it would close the way in once more.
stop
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
# A folder that others may write to, or that is not the person's, has their key refused.
while IFS=' ' read -r m o p; do mkdir -p "$p" && chown "$o" "$p" && chmod "$m" "$p"; done <"$G/homes"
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
: >"$G/homes"
${o.doors.includes("ssh") ? `for p in "$H" "$H/.ssh"; do [ -d "$p" ] && s=$(stat -c '%a %u:%g' "$p" 2>/dev/null || stat -f '%Lp %u:%g' "$p" 2>/dev/null) && printf '%s %s\\n' "$s" "$p" >>"$G/homes"; done` : ":"}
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
/** Ends it, when nobody waits for it any more. */
export const stopScript = (w: Where): string => `G=${guardOf(w)}\n${STOP}\nstop`;
/** Somebody could sign in again, so it stays. Only one of the two can come first, and never while the command still runs. */
export const keepScript = (w: Where): string => `G=${guardOf(w)}; if [ -s "$G/pid" ] && kill -0 "$(cat "$G/pid")" 2>/dev/null; then echo busy; elif mkdir "$G/claim" 2>/dev/null; then echo kept; rm -rf "$G"/s[0-9]* "$G/nft" "$G/ip4" "$G/ip6"; else echo late; fi`;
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
  /** The number of the command, as it was asked for. */
  ask?: string;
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
      this.all = (JSON.parse(readFileSync(file, "utf8")) as { undos: Undo[] }).undos.filter((u) => u.entries.every((e) => e.in));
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
