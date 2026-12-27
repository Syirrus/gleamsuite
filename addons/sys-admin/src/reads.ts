/*
 * Whether a command surely changes nothing. Those run without copies, without a watcher and without asking who is
 * there, so this lists what is allowed and takes everything else for a change: a word that it cannot read as it stands,
 * a program or an option that it does not know. Nothing is worked out here that a shell might work out in another way.
 */

export interface Word {
  text: string;
  /** All of it stood in quotes. */
  quoted: boolean;
}

const END = String.raw`(?=[\s;&|]|$)`;
const at = (source: string) => new RegExp(source, "uy");
const GAP = at(String.raw`[ \t]+`);
/** Into nothing, or errors to where the rest goes. */
const AWAY = at(String.raw`(?:[012&]?>>?[ \t]*/dev/null|[012]?>&[12])${END}`);
const NEXT = at(String.raw`[;&|\n]+`);
const QUOTED = String.raw`'([^'\n]*)'|"([^"$\x60\\\n]*)"`;
const WHOLE = at(`(?:${QUOTED})${END}`);
const NAMED = at(`(--[a-z][a-z-]*=)(?:${QUOTED})${END}`);
const PLAIN = at(String.raw`[\p{L}\p{N}_./:@%+,=~*?!^\[\]-]+(?=[\s;&|>]|$)`);

/** The commands in it, word by word. Null when anything in it is not as plain as that. */
export function partsOf(command: string): Word[][] | null {
  const parts: Word[][] = [[]];
  let i = 0;
  const take = (is: RegExp) => {
    is.lastIndex = i;
    const m = is.exec(command);
    if (m) i = is.lastIndex;
    return m;
  };
  while (i < command.length) {
    if (take(GAP) || take(AWAY)) continue;
    if (take(NEXT)) {
      parts.push([]);
      continue;
    }
    let m = take(WHOLE);
    if (m) {
      const text = m[1] ?? m[2] ?? "";
      // An option in quotes is one that somebody hides. A program in them may be run by what reads the word.
      if (/^-+[^\s-]/.test(text) || /\$\(|\$\{|`/.test(text)) return null;
      parts.at(-1)!.push({ text, quoted: true });
      continue;
    }
    m = take(NAMED);
    if (m) {
      const text = m[2] ?? m[3] ?? "";
      if (/\$\(|\$\{|`/.test(text)) return null;
      parts.at(-1)!.push({ text: m[1]! + text, quoted: true });
      continue;
    }
    m = take(PLAIN);
    if (!m) return null;
    parts.at(-1)!.push({ text: m[0], quoted: false });
  }
  return parts.filter((p) => p.length);
}

type Is = (words: Word[]) => boolean;
const any: Is = () => true;
/** Only options that are on the list; `after` is for what is no option. A file name that the shell fills in may begin like one. */
const only = (options: RegExp, after: (word: Word) => boolean = () => true): Is => (words) =>
  words.every((w) => (w.text.startsWith("-") && w.text !== "-" ? options.test(w.text) : !(!w.quoted && /^[*?[]/.test(w.text)) && after(w)));
const said = (is: RegExp): Is => (words) => words.every((w) => !w.quoted) && is.test(words.map((w) => w.text).join(" "));
/** The first word says what it does, before any option. */
const verb = (verbs: RegExp, options: RegExp): Is => (words) => words.length > 0 && !words[0]!.quoted && verbs.test(words[0]!.text) && only(options)(words.slice(1));

const SYSTEMCTL = /^(?:--(?:no-pager|all|failed|plain|no-legend|full|quiet|user|system|value|type|state|property|lines|output|no-ask-password)(?:=.*)?|-[alqptno]|-n\d+)$/;
const systemctl: Is = (words) => {
  const at = words.findIndex((w) => !w.text.startsWith("-"));
  // One with a value of its own before the verb would make that value look like the verb.
  if (at < 0 || words.slice(0, at).some((w) => /^-[ptno]$/.test(w.text) || /^--(?:type|state|property|lines|output)$/.test(w.text))) return words.every((w) => SYSTEMCTL.test(w.text)) && !words.some((w) => /^-[ptno]$/.test(w.text));
  return !words[at]!.quoted && /^(?:status|is-active|is-enabled|is-failed|is-system-running|list-units|list-unit-files|list-timers|list-sockets|list-dependencies|list-jobs|show|cat)$/.test(words[at]!.text) && only(SYSTEMCTL)(words.filter((_, i) => i !== at));
};
const DOCKER_OPTION = /^-{1,2}[a-zA-Z][\w-]*(?:=.*)?$/;
const docker: Is = (words) => {
  const rest = words[0]?.text === "compose" && !words[0].quoted ? words.slice(1) : null;
  return rest ? verb(/^(?:ps|logs|images|top|ls)$/, DOCKER_OPTION)(rest) : verb(/^(?:ps|logs|images|inspect|stats|info|version|top|port|diff)$/, DOCKER_OPTION)(words);
};

/** Programs that write nothing and start nothing, and with which options. */
const READERS: Record<string, Is> = {
  ...Object.fromEntries(["cat", "zcat", "head", "tail", "ls", "grep", "egrep", "fgrep", "zgrep", "wc", "stat", "df", "du", "free", "uptime", "uname", "id", "whoami", "who", "w", "last", "ps", "lsblk", "lscpu", "lsusb", "cut", "tr", "sleep", "which", "readlink", "realpath", "basename", "dirname", "nproc", "sha256sum", "md5sum", "getent", "cd", "pwd", "echo", "true"].map((name) => [name, any])),
  lspci: only(/^-(?:[vknxtDmb]+|nnk|s|d)$/),
  file: only(/^-[bihLNkrsz]+$/),
  // -v of both works out what stands in brackets, and would run it.
  test: only(/^-[a-uw-zA-Z]{1,2}$/),
  "[": only(/^-[a-uw-zA-Z]{1,2}$/),
  printf: only(/^$/, (w) => !w.text.startsWith("-")),
  sort: only(/^-(?:[bdfghiMnRrVcCsuz]+|k[\d.,bdfghiMnrV]*|t\S?)$|^--(?:numeric-sort|human-numeric-sort|reverse|unique|version-sort|ignore-case|month-sort)$/),
  find: only(/^-(?:maxdepth|mindepth|name|iname|path|ipath|wholename|regex|iregex|regextype|type|size|perm|user|group|uid|gid|nouser|nogroup|newer|anewer|cnewer|newer[aBcm][aBcmt]|mtime|mmin|atime|amin|ctime|cmin|empty|links|inum|readable|writable|executable|xdev|mount|daystart|depth|print|print0|printf|ls|prune|quit|not|o|a|or|and|H|L|P|\d+\w?)$/),
  sed: (words) => words[0]?.text === "-n" && /^\d+(?:,(?:\d+|\$))?p$/.test(words[1]?.text ?? "") && words.slice(2).every((w) => !/^[-*?[]/.test(w.text)),
  systemctl,
  journalctl: only(/^(?:-[abefghklmnopqrstuxNSUF][\w:.,@/+-]*|--(?:no-pager|since|until|unit|user-unit|boot|lines|priority|grep|output|reverse|all|follow|system|user|dmesg|no-hostname|no-tail|no-full|full|quiet|utc|identifier|facility|disk-usage|list-boots|merge|catalog|case-sensitive|header|fields|field|output-fields)(?:=.*)?)$/),
  docker,
  podman: docker,
  // -c of both starts a program for each disk.
  zpool: verb(/^(?:status|list|get|iostat|history)$/, /^-[abd-zA-Z]+$/),
  zfs: verb(/^(?:list|get)$/, /^-[a-zA-Z]+$/),
  ufw: said(/^status(?: (?:verbose|numbered))?$|^show (?:raw|builtins|before-rules|user-rules|after-rules|logging-rules|listening|added)$/),
  ...Object.fromEntries(["iptables", "ip6tables"].map((name) => [name, said(/^(?=(?:.* )?(?:-[nvx]*[LS][nvx]*|--list|--list-rules)(?: |$))(?:(?:-[nvxLS]+|--list|--list-rules|--line-numbers|--numeric|--verbose|-t \w+|[A-Z][\w-]*)(?: |$))+$/)])),
  // All its words become one text of its own language.
  nft: said(/^(?:-[anNsSjpy]+ )*list(?: [\w-]+)+$/),
  ip: said(/^(?:-(?:[46sdopchjrN]|br|brief|details|stats|statistics|json|pretty|oneline|resolve|human|color|iec) )*(?:a|addr|address|r|route|l|link|n|neigh|rule)(?: (?:show|list|ls)(?: [\w./:@-]+)*)?$/),
  ss: only(/^-(?:[tulnpaemosiHr460wxSZOTM]+)$|^--(?:tcp|udp|listening|numeric|processes|all|summary|extended|memory|options|info|ipv4|ipv6|no-header|unix|raw)$/),
  sshd: said(/^-[tT]$/),
  nginx: said(/^-[tT]$/),
  command: said(/^-v(?: [\w.+-]+)+$/),
  passwd: said(/^-S(?: [\w.-]+)?$/),
};

/** Whether a command surely changes nothing. In doubt it does. */
export function onlyReads(command: string): boolean {
  const parts = partsOf(command);
  return !!parts && parts.every((words) => {
    let [first, ...rest] = words as [Word, ...Word[]];
    if (!first.quoted && first.text === "sudo") {
      if (rest[0]?.text === "-n") rest = rest.slice(1);
      if (!rest.length) return false;
      [first, ...rest] = rest as [Word, ...Word[]];
    }
    return !first.quoted && Object.hasOwn(READERS, first.text) && READERS[first.text]!(rest);
  });
}

/* ---- what is not written out ---- */

/** Words that start what comes after them, and which of their options take a word of their own. */
const STARTS: Record<string, RegExp> = {
  sudo: /^-[ughpCTUDR]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, nice: /^-n$/, ionice: /^-[cnp]$/, timeout: /^-[ks]$/, xargs: /^-[nIPLdEsa]$/,
  nohup: /^$/, setsid: /^$/, time: /^$/, exec: /^-a$/, command: /^$/, builtin: /^$/, then: /^$/, do: /^$/, else: /^$/, elif: /^$/, if: /^$/, while: /^$/, until: /^$/, "!": /^$/, "{": /^$/,
};

/**
 * Whether it hides from a reader, or from the rules here, what it runs: a program whose name is put together, or a word
 * with quotes in the middle of it. The shell reads r''m as rm.
 */
export function disguised(command: string): boolean {
  // Text that goes into a file is no command.
  const text = command.replace(/^((?:sudo\s+)?(?:cat|tee)\b[^\n]*<<-?\s*(['"]?)(\w+)\2[^\n]*)\n[\s\S]*?\n\s*\3(?=\n|$)/gm, "$1");
  const froms = [0];
  for (const m of text.matchAll(/\$\(|`|<\(/g)) froms.push(m.index + m[0].length);
  return froms.slice(0, 200).some((from) => hides(text.slice(from), 0, text[from - 1] === "`"));
}
function hides(text: string, deep: number, inside = false): boolean {
  let first = true;
  let skip = false;
  let starter: RegExp | null = null;
  let last = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/[ \t]/.test(c)) {
      i++;
      continue;
    }
    if (c === "`") {
      if (!inside && first && text[i - 1] !== "=") return true;
      inside = !inside;
      [first, starter, skip] = [inside, null, false];
      i++;
      continue;
    }
    if (/[\n;&|(){}<>]/.test(c) && !(c === "{" && !/[\s]/.test(text[i + 1] ?? " "))) {
      if (!/[<>{}]/.test(c)) [first, starter, skip] = [true, null, false];
      i++;
      continue;
    }
    if (c === "#") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    // One word: what stands free in it, and what in quotes.
    let raw = "";
    const bits: { free: boolean; text: string }[] = [];
    while (i < text.length && !/[\s;&|()<>`]/.test(text[i]!)) {
      const q = text[i]!;
      if (q === "'" || q === '"') {
        let end = i + 1;
        while (end < text.length && text[end] !== q) end += q === '"' && text[end] === "\\" ? 2 : 1;
        bits.push({ free: false, text: text.slice(i + 1, end) });
        raw += text.slice(i, end + 1);
        i = end + 1;
        continue;
      }
      const long = q === "\\" ? 2 : 1;
      const bit = text.slice(i, i + long);
      if (bits.at(-1)?.free) bits.at(-1)!.text += bit;
      else bits.push({ free: true, text: bit });
      raw += bit;
      i += long;
    }
    if (
      bits.some((b, n) => {
        const next = bits[n + 1];
        if (b.free) return /\\\w/.test(b.text) || (!!next && (b.text.endsWith("$") || (/\w$/.test(b.text) && !/^-{1,2}\w+$/.test(b.text) && (next.text === "" || /^\w/.test(next.text)))));
        return !!next && next.free && /^\w/.test(next.text) && !b.text.includes("$") && (b.text === "" || /\w$/.test(b.text));
      })
    ) return true;
    // The words of a shell of its own.
    if (deep < 3 && /^-\w*c$/.test(last) && bits.length === 1 && !bits[0]!.free && hides(bits[0]!.text, deep + 1)) return true;
    last = raw;
    if (!first) continue;
    if (skip) {
      skip = false;
      continue;
    }
    if (starter && raw.startsWith("-")) {
      skip = starter.test(raw);
      continue;
    }
    if (/^\w+\+?=/.test(raw) || (starter && /^\d+[smhd]?$/.test(raw))) continue;
    if (Object.hasOwn(STARTS, raw)) {
      starter = STARTS[raw]!;
      continue;
    }
    if (/['"\\$*?]|\[.|\{./.test(raw) && raw !== "[[") return true;
    first = false;
  }
  return false;
}
