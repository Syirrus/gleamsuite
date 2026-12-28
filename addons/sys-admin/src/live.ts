import { clean } from "./clean.ts";
import { mask, MASK } from "./mask.ts";

/*
 * What a command writes while it still runs, for the person who watches. Only the last of it is held, in memory, and it
 * is gone when the command ends. Nothing else depends on it: the AI gets the whole output once, at the end.
 */

/** Held of what it wrote last. Much more than is shown, so that a rule sees what stood before a secret. */
const HELD = 64_000;
const LINES = 12;
const LONGEST = 300;

export interface Running {
  seconds: number;
  /** The last lines, without passwords. */
  lines: string[];
}

interface One {
  owner: string;
  at: number;
  parts: Buffer[];
  size: number;
  /** The beginning is gone. */
  cut: boolean;
  /** As shown the last time, while nothing was written since. */
  shown: string[] | null;
  /** What the person typed for sudo there. */
  secret: string | null;
}

// eslint-disable-next-line no-control-regex
const LOOKS = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;

/** Each line as a terminal would leave it, without passwords. The text has to end with a line break. */
function linesOf(text: string, secret: string | null): string[] {
  let plain = text.replace(LOOKS, "");
  if (secret) plain = plain.replaceAll(secret, MASK);
  // A program that counts up goes back to the start of its line and writes over it: only the last of these is shown.
  const over = [...plain.matchAll(/\r\n?|\n/g)].map((m) => m[0] === "\r");
  const was = clean(plain).split("\n");
  // The rules see all of it, also what is not shown: what stands before a secret says that it is one.
  const lines = mask(was.join("\n"), true).split("\n");
  lines.pop();
  return lines.filter((line, i) => (line.trim() || !was[i]!.trim()) && !(over.length === lines.length && over[i] && i + 1 < lines.length));
}

/** Kept of what a command wrote, for the person to read afterwards. */
const MOST_WROTE = 100_000;
/** All that a command wrote, once it is over. Of very much only the end is left, as whole lines. */
export function wholeOutput(text: string): { text: string; cut: boolean } {
  const all = linesOf(`${text}\n`, null).join("\n").replace(/^\n+|\s+$/g, "");
  if (all.length <= MOST_WROTE) return { text: all, cut: false };
  const from = all.indexOf("\n", all.length - MOST_WROTE);
  return { text: all.slice(from < 0 ? all.length - MOST_WROTE : from + 1), cut: true };
}

/** The last lines that are finished. One that is still being written may hold the first half of a password. */
export function lastLines(text: string, secret: string | null): string[] {
  const end = Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r"));
  if (end < 0) return [];
  const kept = linesOf(text.slice(0, end + 1), secret).filter((line) => line.trim());
  // The last line of a key is short, and is known for one only by the line after it.
  if (kept.length > 1 && kept.at(-2)!.trim() === MASK && /^\s*[A-Za-z0-9+/=]+\s*$/.test(kept.at(-1)!)) kept.pop();
  return kept.slice(-LINES).map((line) => (line.length > LONGEST ? `${line.slice(0, LONGEST)}…` : line));
}

export class Live {
  private readonly all = new Map<string, One>();

  begin(id: string, owner: string, secret: string | null): void {
    this.all.set(id, { owner, at: Date.now(), parts: [], size: 0, cut: false, shown: null, secret });
  }
  end(id: string): void {
    this.all.delete(id);
  }

  hear(id: string, part: Buffer): void {
    const one = this.all.get(id);
    if (!one) return;
    one.parts.push(part);
    one.size += part.length;
    one.shown = null;
    while (one.parts.length > 1 && one.size - one.parts[0]!.length >= HELD) {
      one.size -= one.parts.shift()!.length;
      one.cut = true;
    }
  }

  now(id: string, owner: string): Running | null {
    const one = this.all.get(id);
    if (!one || one.owner !== owner) return null;
    if (!one.shown) {
      let text = Buffer.concat(one.parts).toString("utf8");
      // Where the beginning is gone, the first line is only the rest of one.
      if (one.cut) text = text.slice(text.search(/[\r\n]/) + 1 || text.length);
      one.shown = lastLines(text, one.secret);
    }
    return { seconds: Math.floor((Date.now() - one.at) / 1000), lines: one.shown };
  }
}
