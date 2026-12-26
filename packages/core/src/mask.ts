/*
 * Passwords and keys stand in people's notes about their servers. They are taken out before the AI is given a passage.
 * The same rules as in addons/sys-admin/src/mask.ts, whose container shares no code with this; a test keeps them alike.
 */

export const MASK = "[hidden]";

const NAMES = "pass(?:word|wd|phrase|code)?|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|secret[_-]?key|private[_-]?key|auth[_-]?key|encryption[_-]?key|credentials?|salt|dsn|connection[_-]?string";
/** Said about such a word and not its value, as in "password = required" of a login service's settings. */
const HARMLESS = /^(?:yes|no|on|off|true|false|none|null|nil|required|requisite|sufficient|optional|prohibit-password|without-password|files|compat|systemd|sss|\*+|x+|\[hidden\]|""|'')$/i;

const RULES: [RegExp, (m: string, ...g: string[]) => string][] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, () => `[a private key, ${MASK.slice(1)}`],
  // user:password@ in an address.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"]{0,200}):([^\s/@'"]{1,300})@/gi, (_, a) => `${a}:${MASK}@`],
  [/\b((?:proxy-)?authorization["']?\s*[:= ]\s*["']?(?:basic|bearer|digest|token)\s+)[^\s"',;]+/gi, (_, a) => `${a}${MASK}`],
  [/\b((?:set-)?cookie["']?\s*:\s*)[^\r\n]+/gi, (_, a) => `${a}${MASK}`],
  // PASSWORD=…, "api_key": "…", password …; and define('DB_PASSWORD', '…') of PHP. The name may have more around it: DB_PASSWORD_1.
  [
    new RegExp(`((?<![A-Za-z0-9])["']?[\\w.-]{0,60}?(?:${NAMES})[\\w.-]{0,40}["']?\\s*(?:=>|:=|[:=,])\\s*)("(?:\\\\.|[^"\\\\\\r\\n])*"|'(?:\\\\.|[^'\\\\\\r\\n])*'|[^\\s"',;&)}\\]]+)`, "gi"),
    (all, name, value) => (HARMLESS.test(value.replace(/^["']|["']$/g, "")) ? all : `${name}${MASK}`),
  ],
  // requirepass …, masterauth … and the like, where only a space stands between.
  [/^(\s*(?:requirepass|masterauth|password|passwd|secret|psk|auth-user-pass|bindpw|rootpw)\s+)(\S+)/gim, (all, name, value) => (HARMLESS.test(value) ? all : `${name}${MASK}`)],
  // --password …, -p…: in the list of running programs.
  [new RegExp(`(\\s--?(?:[\\w-]{0,60}?(?:${NAMES}))(?:\\s+|=))(?!-)(\\S+)`, "gi"), (all, name, value) => (HARMLESS.test(value) ? all : `${name}${MASK}`)],
  [/(\b(?:mysql|mariadb|mysqldump|mysqladmin)\b[^\r\n]*?\s-p)(\S+)/g, (_, a) => `${a}${MASK}`],
  [/(\bsshpass\s+-p\s*)(\S+)/g, (_, a) => `${a}${MASK}`],
  // Keys that are known by how they begin.
  [/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or)?[-_]?[A-Za-z0-9_-]{16,}|\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|dop_v1_|hf_|npm_|tskey-)[A-Za-z0-9_-]{12,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[\w-]{30,}|\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g, () => MASK],
  // The scrambled passwords of an account or a website.
  [/\$(?:1|2[abxy]?|5|6|7|y|apr1|argon2(?:id|i|d)|gy|sha1)\$[./A-Za-z0-9$=,+-]{12,}/g, () => MASK],
];

export function mask(text: string): string {
  let out = text;
  for (const [pattern, put] of RULES) out = out.replace(pattern, put as (m: string, ...g: string[]) => string);
  return out;
}
