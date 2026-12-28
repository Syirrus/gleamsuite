/*
 * Passwords and keys stand in settings files, logs and the list of running programs. They are taken out here, before
 * anything leaves this container: neither GleamSuite nor the AI is ever given them.
 */

export const MASK = "[hidden]";

const NAMES = "pass(?:word|wd|phrase|code)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|secret[_-]?key|private[_-]?key|auth[_-]?key|encryption[_-]?key|credentials?|salt|dsn|connection[_-]?string";
/** Said about such a word and not its value, as in "password = required" of a login service's settings. */
const HARMLESS = /^(?:yes|no|on|off|true|false|none|null|nil|required|requisite|sufficient|optional|prohibit-password|without-password|files|compat|systemd|sss|\*+|x+|\[hidden\]|""|'')$/i;

const KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const RULES: [RegExp, (m: string, ...g: string[]) => string][] = [
  // A line of one, where the rest is not there.
  [/^([ \t]*)([A-Za-z0-9+/]{60,76}={0,2})(?=[ \t]*\r?$)/gm, (all, gap, line) => (/[a-z]/.test(line) && /[A-Z]/.test(line) && /\d/.test(line) ? `${gap}${MASK}` : all)],
  // user:password@ in an address.
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@'"]{0,200}):([^\s/@'"]{1,300})@/gi, (_, a) => `${a}:${MASK}@`],
  [/\b((?:proxy-)?authorization["']?\s*[:= ]\s*["']?(?:basic|bearer|digest|token)\s+)[^\s"',;]+/gi, (_, a) => `${a}${MASK}`],
  [/\b((?:set-)?cookie["']?\s*:\s*)[^\r\n]+/gi, (_, a) => `${a}${MASK}`],
  // PASSWORD=…, "api_key": "…", password …; and define('DB_PASSWORD', '…') of PHP. The name may have more around it: DB_PASSWORD_1.
  [
    new RegExp(`((?<![A-Za-z0-9])["']?[\\w.-]{0,60}?(?:${NAMES})[\\w.-]{0,40}["']?\\s*(?:=>|:=|[:=,])\\s*)("(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*'|[^\\s"',;&)}\\]]+)`, "gi"),
    (all, name, value) => (HARMLESS.test(value.replace(/^["']|["']$/g, "")) ? all : `${name}${MASK}`),
  ],
  // requirepass …, masterauth … and the like, where only a space stands between.
  [/^([ \t]*(?:requirepass|masterauth|password|passwd|secret|psk|auth-user-pass|bindpw|rootpw)[ \t]+)(\S+)/gim, (all, name, value) => (HARMLESS.test(value) ? all : `${name}${MASK}`)],
  // --password …, -p…: in the list of running programs.
  [new RegExp(`(\\s--?(?:[\\w-]{0,60}?(?:${NAMES}))(?:\\s+|=))(?!-)(\\S+)`, "gi"), (all, name, value) => (HARMLESS.test(value) ? all : `${name}${MASK}`)],
  [/(\b(?:mysql|mariadb|mysqldump|mysqladmin)\b[^\r\n]{0,300}?\s-p)(\S+)/g, (_, a) => `${a}${MASK}`],
  [/(\bsshpass\s+-p\s*)(\S+)/g, (_, a) => `${a}${MASK}`],
  // curl -u name:…, redis-cli -a …, useradd -p …, htpasswd -b file name …
  [/(\s(?:-u|--user|--proxy-user|-U)[= ]?\s{0,5}["']?[^\s:"']{1,200}:)([^\s"']+)/g, (all, a, b) => (/^\d+$/.test(b) ? all : `${a}${MASK}`)],
  [/(\bredis-cli\b[^\r\n|;&]{0,300}?\s-a\s*)(\S+)/g, (_, a) => `${a}${MASK}`],
  [/(\b(?:useradd|usermod|docker\s+login|podman\s+login|smbclient)\b[^\r\n|;&]{0,300}?\s-p\s*)(\S+)/g, (_, a) => `${a}${MASK}`],
  [/(\bhtpasswd\s+(?:-\w+\s+){0,5}-\w*b\w*\s+(?:-\w+\s+){0,5}\S+\s+\S+\s+)(\S+)/g, (_, a) => `${a}${MASK}`],
  // echo name:… | chpasswd
  [/((?:echo|printf)\s+(?:-\w+\s+)?["']?[\w.@-]{1,60}:)([^\r\n|]{1,300}?)(["']?\s*\|\s*(?:sudo\s+(?:-\w+\s+)*)?chpasswd\b)/g, (_, a, _b, c) => `${a}${MASK}${c}`],
  [/((?:echo|printf)\s+(?:-\w+\s+)?)([^\r\n|]{1,300}?)(\s*\|\s*(?:sudo\s+(?:-\w+\s+)*)?(?:passwd\b[^\r\n|]{0,100}--stdin|sudo\s+(?:-\w+\s+)*-S\b|docker\s+login\b))/g, (_, a, _b, c) => `${a}${MASK}${c}`],
  // Keys that are known by how they begin.
  [/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{16,}|\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|dop_v1_|hf_|npm_|tskey-)[A-Za-z0-9_-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g, () => MASK],
  // The scrambled passwords of an account or a website.
  [/\$(?:1|2[abxy]?|5|6|7|y|apr1|argon2(?:id|i|d)|gy|sha1)\$[./A-Za-z0-9$=,+-]{12,}/g, () => MASK],
];

/** The rest of a key whose beginning is not there, as at the top of the last lines of a log. */
function rests(text: string): string {
  if (!/-----END [A-Z0-9 ]*PRIVATE KEY/.test(text)) return text;
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    if (!/-----END [A-Z0-9 ]*PRIVATE KEY/.test(line)) return;
    lines[i] = MASK;
    for (let n = i - 1; n >= 0 && /^[ \t]*[A-Za-z0-9+/=]{1,76}[ \t]*\r?$/.test(lines[n]!); n--) lines[n] = MASK;
  });
  return lines.join("\n");
}

/** `whole` leaves as many lines as there were, for those that are counted afterwards. */
export function mask(text: string, whole = false): string {
  let out = whole ? text.replace(KEY, (key) => `[a private key, ${MASK.slice(1)}${"\n".repeat(key.split("\n").length - 1)}`) : text.replace(KEY, () => `[a private key, ${MASK.slice(1)}`);
  out = rests(out);
  for (const [pattern, put] of RULES) out = out.replace(pattern, put as (m: string, ...g: string[]) => string);
  return out;
}

/** Without colours, and without characters that nobody would see and only the AI would read. */
export const clean = (text: string): string =>
  text
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]|\p{Variation_Selector}|[\u{e0000}-\u{e0fff}]/gu, "");
