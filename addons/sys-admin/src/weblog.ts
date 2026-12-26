import { sinceOf } from "./look.ts";
import { mask } from "./mask.ts";

/*
 * Counts what stands in the log of a web server. A log has millions of lines and a chart has to be right, so this is
 * worked out here and never by the AI: it is given the result, and GleamSuite puts the same numbers into a spreadsheet.
 */

export interface Table {
  id: string;
  title: string;
  columns: string[];
  rows: (string | number)[][];
  /** How it is best drawn: the columns with the values, over the first one. */
  chart?: { kind: "line" | "column" | "bar"; values: number[]; title: string };
}

interface Hit {
  /** Milliseconds, for sorting, and the day and hour as the log has them. */
  at: number;
  day: string;
  hour: string;
  who: string;
  method: string;
  path: string;
  status: number;
  agent: string;
  /** Seconds it took, where the log says so. */
  took: number | null;
}

const MONTHS: Record<string, string> = Object.fromEntries("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ").map((m, i) => [m, String(i + 1).padStart(2, "0")]));
const STAMP = /\[(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{2})(\d{2})\]/;
const REQUEST = /"([A-Z]{3,10}) (\S{1,4000})(?: HTTP\/[\d.]+)?"\s+(\d{3})\b(.*)$/;

function took(rest: string): number | null {
  // request_time=0.123 or rt=0.123, Traefik's 12ms, or a number with three decimals on its own, as $request_time writes it.
  const named = /\b(?:request_time|rt|urt|upstream_response_time|duration|took)["']?[=:]\s*["']?(\d+(?:\.\d+)?)/i.exec(rest) ?? /(?:^|[\s"])(\d{1,5}\.\d{3})(?=[\s"]|$)/.exec(rest);
  if (named) return Number(named[1]);
  const ms = /\s(\d+)ms\s*$/.exec(rest);
  return ms ? Number(ms[1]) / 1000 : null;
}

function readJson(line: string): Hit | null {
  let o: Record<string, any>;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const req = o.request && typeof o.request === "object" ? o.request : {};
  const status = Number(o.status ?? o.response?.status);
  const path = String(req.uri ?? o.request_uri ?? o.uri ?? o.path ?? "");
  const time = o.ts ?? o.time ?? o.time_iso8601 ?? o.timestamp ?? o["@timestamp"];
  const at = typeof time === "number" ? time * (time > 1e11 ? 1 : 1000) : Date.parse(String(time));
  if (!path || !(status >= 100 && status < 600) || !Number.isFinite(at)) return null;
  const iso = new Date(at).toISOString();
  const agent = req.headers?.["User-Agent"]?.[0] ?? o.http_user_agent ?? o.user_agent ?? "";
  const seconds = Number(o.duration ?? o.request_time);
  return { at, day: iso.slice(0, 10), hour: iso.slice(11, 13), who: String(req.remote_ip ?? req.client_ip ?? o.remote_addr ?? ""), method: String(req.method ?? o.request_method ?? o.method ?? ""), path, status, agent: String(agent), took: Number.isFinite(seconds) ? seconds : null };
}

export function readLine(line: string): Hit | null {
  if (line.startsWith("{")) return readJson(line);
  const stamp = STAMP.exec(line);
  const request = REQUEST.exec(line);
  if (!stamp || !request) return null;
  const [, d, mon, y, h, mi, s, zone, zoneMin] = stamp;
  const month = MONTHS[mon!];
  if (!month) return null;
  const day = `${y}-${month}-${d}`;
  const rest = request[4]!;
  // The agent is the last thing in quotes that reads like one; the one before it is where the visitor came from.
  const quoted = [...rest.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => m[1]!);
  const agent = quoted.find((q, i) => (i > 0 || quoted.length === 1) && q && q !== "-") ?? "";
  // With a name of the site in front, the visitor's address is the second word.
  const first = line.slice(0, stamp.index).trim().split(/\s+/);
  const who = first.length > 3 && /:\d+$/.test(first[0]!) && !/^\[?[\da-f:]+\]?$/i.test(first[0]!) ? first[1]! : (first[0] ?? "");
  return { at: Date.parse(`${day}T${h}:${mi}:${s}${zone}:${zoneMin}`), day, hour: h!, who, method: request[1]!, path: request[2]!, status: Number(request[3]), agent, took: took(rest.replace(agent ? `"${agent}"` : "", "")) };
}

const BOT = /bot\b|bot[/;-]|crawl|spider|slurp|scan|fetch|monitor|uptime|preview|facebookexternalhit|headless|python|curl|wget|go-http|java\/|okhttp|axios|node|libwww|httpclient|scrapy|feed|gptbot|claude|perplexity|bytespider|amazonbot|semrush|ahrefs|quickcrawl/i;
/** What a program calls itself, without its version: "Googlebot" of "Mozilla/5.0 (compatible; Googlebot/2.1; …)". */
export function agentName(agent: string): string {
  if (!agent || agent === "-") return "Says nothing about itself";
  if (BOT.test(agent)) {
    const own = [...agent.matchAll(/([A-Za-z][\w.-]{2,40})(?=\/[\d.]|[;) ]|$)/g)].map((m) => m[1]!).filter((n) => !/^(?:Mozilla|compatible|AppleWebKit|KHTML|like|Gecko|Chrome|Safari|Mobile|Version|Linux|Android|Windows|Macintosh|Intel|http|https)$/i.test(n));
    return (own.find((n) => BOT.test(n)) ?? own[0] ?? "Some program").slice(0, 40);
  }
  return /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /CriOS|Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Another browser";
}

/** The usual one of many times: half took longer. Kept to three digits, so millions of them take no room. */
class Times {
  private readonly steps = new Map<number, number>();
  count = 0;
  add(seconds: number) {
    const step = Number(Math.max(0, seconds).toPrecision(3));
    this.steps.set(step, (this.steps.get(step) ?? 0) + 1);
    this.count++;
  }
  at(share: number): number | null {
    if (!this.count) return null;
    let left = this.count * share;
    for (const [step, n] of [...this.steps].sort((a, b) => a[0] - b[0])) if ((left -= n) <= 0) return tidy(step);
    return null;
  }
}
const tidy = (seconds: number) => (seconds < 0.1 ? Math.round(seconds * 1000) / 1000 : seconds < 10 ? Math.round(seconds * 100) / 100 : Math.round(seconds));

/** No more different things than this are kept of a kind; an attack asks for a new page each time. */
const MOST_KEPT = 50_000;
interface Tally {
  n: number;
  bad: number;
  bots: number;
  times: Times;
}
const bump = (all: Map<string, Tally>, key: string, hit: Hit, bot: boolean) => {
  let t = all.get(key);
  if (!t) {
    if (all.size >= MOST_KEPT) return;
    all.set(key, (t = { n: 0, bad: 0, bots: 0, times: new Times() }));
  }
  t.n++;
  if (hit.status >= 500) t.bad++;
  if (bot) t.bots++;
  if (hit.took !== null) t.times.add(hit.took);
};

const SHORT = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
/** "2026-12-20 10:00" as a chart has room for it: "20 Dec 10h". A day stays as it is, so that a spreadsheet knows it. */
const span = (key: string) => (key.length > 10 ? `${Number(key.slice(8, 10))} ${SHORT[Number(key.slice(5, 7)) - 1]} ${key.slice(11, 13)}h` : key);

const MEANING: Record<number, string> = {
  200: "OK", 204: "OK, nothing to send", 206: "Part of a file", 301: "Moved", 302: "Moved for now", 304: "Not changed", 400: "Bad request", 401: "Not signed in", 403: "Not allowed", 404: "Not found", 405: "Not allowed that way", 408: "Took too long to ask",
  413: "Too large", 429: "Too many requests", 444: "Closed without an answer", 499: "Visitor gave up waiting", 500: "Error in the program", 502: "Program behind it did not answer", 503: "Overloaded or switched off", 504: "Program behind it was too slow",
};

export class WebLog {
  private readonly days = new Map<string, Tally>();
  private readonly hours = new Map<string, Tally>();
  private readonly pages = new Map<string, Tally>();
  private readonly agents = new Map<string, Tally>();
  private readonly people = new Map<string, Tally>();
  private readonly codes = new Map<string, Tally>();
  private readonly all = new Times();
  private readonly from: number;
  private readonly until: number;
  private rest = "";
  lines = 0;
  counted = 0;
  bots = 0;
  bad = 0;
  first = Infinity;
  last = -Infinity;

  constructor(o: { since?: unknown; until?: unknown } = {}, now = Date.now()) {
    this.from = sinceOf(o.since)?.from(now) ?? -Infinity;
    const until = sinceOf(o.until)?.from(now);
    // "Until the 25th" takes the 25th along.
    this.until = until === undefined ? Infinity : /^\d{4}-\d{2}-\d{2}$/.test(String(o.until).trim()) ? until + 86_400_000 : until;
  }

  /** The text of the log in any pieces. */
  push(part: string): void {
    const lines = (this.rest + part).split("\n");
    this.rest = lines.pop()!.slice(-20_000);
    for (const line of lines) this.line(line);
  }
  end(): void {
    if (this.rest) this.line(this.rest);
    this.rest = "";
  }

  private line(line: string): void {
    if (!line) return;
    this.lines++;
    const hit = readLine(line.length > 8_000 ? line.slice(0, 8_000) : line);
    if (!hit || hit.at < this.from || hit.at >= this.until) return;
    this.counted++;
    this.first = Math.min(this.first, hit.at);
    this.last = Math.max(this.last, hit.at);
    const bot = BOT.test(hit.agent) || !hit.agent;
    if (bot) this.bots++;
    if (hit.status >= 500) this.bad++;
    if (hit.took !== null) this.all.add(hit.took);
    bump(this.days, hit.day, hit, bot);
    bump(this.hours, `${hit.day} ${hit.hour}:00`, hit, bot);
    // What comes after the ? is often a secret, and never says which page it was.
    bump(this.pages, hit.path.split(/[?#]/)[0]!.slice(0, 200) || "/", hit, bot);
    bump(this.agents, agentName(hit.agent), hit, bot);
    bump(this.people, hit.who.slice(0, 60), hit, bot);
    bump(this.codes, String(hit.status), hit, bot);
  }

  /** The same numbers for the AI, the chat and a spreadsheet. */
  tables(): Table[] {
    if (!this.counted) return [];
    const timed = this.all.count > 0;
    const top = (all: Map<string, Tally>, n: number, by = (t: Tally) => t.n) => [...all].sort((a, b) => by(b[1]) - by(a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, n);
    // Hours while they still make a readable chart, days after that.
    const byHour = this.hours.size <= 72 && this.days.size <= 3;
    const spans = [...(byHour ? this.hours : this.days)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-400);
    const tables: Table[] = [
      {
        id: "time", title: byHour ? "By hour" : "By day",
        columns: [byHour ? "Hour" : "Day", "Visitors", "Bots", "Server errors"],
        rows: spans.map(([k, t]) => [span(k), t.n - t.bots, t.bots, t.bad]),
        chart: { kind: byHour ? "line" : "column", values: [1, 2], title: "Who asks for pages" },
      },
      {
        id: "pages", title: "Pages", columns: ["Page", "Requests", "By bots", "Server errors", ...(timed ? ["Seconds"] : [])],
        rows: top(this.pages, 50).map(([k, t]) => [mask(k), t.n, t.bots, t.bad, ...(timed ? [t.times.at(0.5) ?? ""] : [])]),
        chart: { kind: "bar", values: [1], title: "Pages asked for most" },
      },
    ];
    if (timed) {
      tables.splice(1, 0, {
        id: "speed", title: byHour ? "Speed by hour" : "Speed by day", columns: [byHour ? "Hour" : "Day", "Seconds, usual", "Seconds, slowest tenth"],
        rows: spans.filter(([, t]) => t.times.count).map(([k, t]) => [span(k), t.times.at(0.5) ?? "", t.times.at(0.9) ?? ""]), chart: { kind: "line", values: [1, 2], title: "Seconds a page takes" },
      });
      // One that was asked for once says nothing about the page.
      const least = Math.max(3, Math.ceil(this.counted / 5_000));
      const slow = top(new Map([...this.pages].filter(([, t]) => t.times.count >= least)), 25, (t) => t.times.at(0.5) ?? 0);
      if (slow.length) tables.push({ id: "slow", title: "Slowest pages", columns: ["Page", "Seconds", "Slowest tenth from", "Requests"], rows: slow.map(([k, t]) => [mask(k), t.times.at(0.5) ?? "", t.times.at(0.9) ?? "", t.n]), chart: { kind: "bar", values: [1], title: "Slowest pages, in seconds" } });
    }
    tables.push(
      { id: "agents", title: "Browsers and bots", columns: ["Name", "Requests", "Kind"], rows: top(this.agents, 25).map(([k, t]) => [mask(k), t.n, t.bots * 2 > t.n ? "Bot" : "Browser"]), chart: { kind: "bar", values: [1], title: "Requests by browser or bot" } },
      { id: "from", title: "Addresses", columns: ["Address", "Requests", "Server errors"], rows: top(this.people, 25).map(([k, t]) => [k, t.n, t.bad]) },
      { id: "codes", title: "Answers", columns: ["Code", "Meaning", "Requests"], rows: top(this.codes, 25).map(([k, t]) => [Number(k), MEANING[Number(k)] ?? "", t.n]) },
    );
    return tables;
  }

  /** What the AI reads: the whole in a few lines, and the top of each table. */
  summary(cut: boolean): string {
    if (!this.counted) return this.lines ? `None of the ${this.lines.toLocaleString("en")} lines could be counted: either none is from that time, or the log is not written in the usual way of a web server (one request a line, with its time, "GET /page" and the code).` : "The log is empty.";
    const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");
    const seconds = this.all.at(0.5);
    const lines = [
      `Counted by a program: ${this.counted.toLocaleString("en")} requests, from ${when(this.first)} to ${when(this.last)} UTC. Visitors ${(this.counted - this.bots).toLocaleString("en")}, bots ${this.bots.toLocaleString("en")}, server errors ${this.bad.toLocaleString("en")}.`,
      seconds === null ? "This log does not say how long a page took, so slowness cannot be read from it." : `A page usually took ${seconds} seconds (half took longer), the slowest tenth from ${this.all.at(0.9)} seconds.`,
      ...(cut ? ["The log is larger than what is counted at once, so this is its newest part."] : []),
    ];
    for (const t of this.tables()) {
      const over = t.id === "time" || t.id === "speed";
      const most = over ? 31 : 10;
      const rows = over ? t.rows.slice(-most) : t.rows.slice(0, most);
      lines.push("", `${t.title}${t.rows.length > rows.length ? ` (${over ? "the last" : "the first"} ${rows.length} of ${t.rows.length})` : ""}: ${t.columns.join(" | ")}`, ...rows.map((r) => r.join(" | ")));
    }
    return lines.join("\n");
  }
}
