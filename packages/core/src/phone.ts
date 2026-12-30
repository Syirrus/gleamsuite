import type { AIToolCall } from "./ai-tasks";
import { sentenceRanges } from "./fact-check";

/*
 * Small words the app on the phone needs: they name what a button does and when something was, so nobody has to work
 * it out.
 */

const VERBS: Record<string, string> = {
  move_items: "Move", copy_items: "Copy", rename_item: "Rename", rename_items: "Rename", trash_items: "Trash", star_items: "Star", create_folder: "Create", create_document: "Create",
  create_spreadsheet: "Create", create_presentation: "Create", create_from_template: "Create", save_answer: "Save", add_to_file: "Add", set_wallpaper: "Use", continue_in_file: "Start",
};
/** Made on the way to the rest, and not what the plan is about. */
const ASIDE = ["create_folder", "continue_in_file"];

const countOf = (call: AIToolCall) => {
  const { items, renames } = call.arguments;
  return Array.isArray(items) ? items.length : Array.isArray(renames) ? renames.length : 1;
};

const ASKS_YES = /^(?:(?:just |please |now )*(?:approve|confirm|accept)\b|(?:once|when|after|if) you (?:approve|confirm|accept)\b)|\b(?:once|when|after|until) you (?:approve|confirm|accept)\b|\b(?:awaits?|awaiting|waiting for|needs?|pending) your (?:approval|ok(?:ay)?|go-ahead)\b/i;

/** An answer once its changes were decided on: without a last sentence such as "Approve it and it's saved to your Drive". */
export function onceDecided(said: string): string {
  const all = sentenceRanges(said);
  const last = all.at(-1);
  return all.length > 1 && last && ASKS_YES.test(said.slice(last.start, last.end)) ? said.slice(0, last.start).trimEnd() : said;
}

/** What the button that approves proposed changes says: the action itself where there is one, such as "Move them". */
export function approveLabel(calls: AIToolCall[]): string {
  const main = calls.filter((c) => !ASIDE.includes(c.name));
  const list = main.length ? main : calls;
  const verbs = new Set(list.map((c) => VERBS[c.name] ?? ""));
  const [verb] = verbs;
  if (verbs.size !== 1 || !verb) return "Go ahead";
  const many = list.reduce((n, c) => n + countOf(c), 0) > 1;
  if (verb === "Trash") return "Move to trash";
  if (verb === "Star" && list.some((c) => c.arguments.starred === false)) return many ? "Remove the stars" : "Remove the star";
  return `${verb} ${many ? "them" : "it"}`;
}

const DAY = 86_400_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** The heading a day goes under in a list, newest first: Today, Yesterday, This week, then the month. */
export function dayHeading(at: string | Date, now = new Date()): string {
  const day = new Date(at);
  const ago = Math.round((midnight(now) - midnight(day)) / DAY);
  if (ago <= 0) return "Today";
  if (ago === 1) return "Yesterday";
  if (ago < 7) return "Last 7 days";
  return day.toLocaleDateString("en-GB", { month: "long", ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** When something was last changed, short: "14:05", "Yesterday", "Monday", "3 May". */
export function shortWhen(at: string | Date, now = new Date()): string {
  const day = new Date(at);
  const ago = Math.round((midnight(now) - midnight(day)) / DAY);
  if (ago <= 0) return day.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (ago === 1) return "Yesterday";
  if (ago < 7) return day.toLocaleDateString("en-GB", { weekday: "long" });
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(day.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** A word of welcome for the hour. */
export function greeting(name: string, now = new Date()): string {
  const h = now.getHours();
  const first = name.trim().split(/\s+/)[0] ?? "";
  const who = first ? `, ${first}` : "";
  return h < 5 ? `Still up${who}?` : h < 12 ? `Good morning${who}` : h < 18 ? `Good afternoon${who}` : `Good evening${who}`;
}

/* ------------------------------ The feed ------------------------------ */

/** Room between the last line and the edge. */
const FOOT = 44;
/** Room above a question at the top. */
const HEAD = 20;

/** Where the feed should be: the question at the top, or the last line in view once the answer is longer than that. */
export const goalOf = (o: { question: number; end: number; height: number; max: number }) => Math.max(0, Math.min(o.max, Math.max(o.question - HEAD, o.end + FOOT - o.height)));

/* ------------------------------ Motion ------------------------------ */

/** How firmly a spring pulls, per second: most of the way in a quarter of a second. */
const PULL = 17;
/** Nearer than this, as a part of the way, it has arrived: less than a pixel. */
const THERE = 0.0015;
const LONGEST = 0.9;
/** Nearer than this, nobody sees it move any more. */
const NEAR = 0.02;
/**
 * How finely a way is worked out, per second. That is not how often it is drawn: the browser draws in between as often
 * as the screen can, and this is as fine as the fastest phones.
 */
const FINE = 120;

/**
 * Where a spring is after `t` seconds, as the distance left to go, and its speed. It comes to rest without swinging.
 * It goes by time alone: any number of small steps leads to the same place as one large one.
 */
export function spring(from: number, speed: number, t: number, pull = PULL): { at: number; speed: number } {
  const push = speed + pull * from;
  const fade = Math.exp(-pull * t);
  const at = (from + push * t) * fade;
  return { at, speed: push * fade - pull * at };
}

/**
 * How an iPhone's keyboard comes and goes, measured from a recording of one: the pull of its spring. The page hears of
 * it when it is already on its way, on the way up a little later than on the way down. So what goes along sets off from
 * further on (`from`, of 1) and with some speed.
 */
export const KEYBOARD = { pull: 23.6, up: { from: 0.88, speed: -16 }, down: { from: 1, speed: -10 } };

/** The most a phone's keyboard takes up together with the bar on it: 346 and 57 pixels on a large iPhone, and some to spare. */
const KEYBOARD_MOST = 425;

/**
 * How much of an app on the home screen can really be seen above an iPhone's keyboard. iOS 26 takes the phone's own bar
 * at the top (`above`) off twice, which leaves an empty strip as high as that over the keyboard. That is only put right
 * where the phone says more is covered than a keyboard can cover: once it counts correctly, so does this.
 * `offset`: so far the phone moved the page up to show the cursor. The strip is given back for that, or it would go on.
 */
export function heightAbove(o: { height: number; offset: number; full: number; above: number }): number {
  const twice = o.above >= 20 && o.above <= 70 && o.full - o.height > KEYBOARD_MOST;
  return twice ? o.height + Math.max(0, o.above - o.offset) : o.height;
}

/**
 * How far an iPhone really moved the page up for its keyboard. Without one it is never moved, and iOS 26 can go on
 * telling the number of the last time (`left`) when the next one comes: believed, the app would stand below all that
 * can be seen. Any other number is new, and true.
 */
export const movedUp = (o: { offset: number; left: number; keyboard: boolean }): number => (o.keyboard && Math.abs(o.offset - o.left) > 1 ? Math.max(0, o.offset) : 0);

/**
 * The way from one place to another, in even steps, and its milliseconds; `near` is when it is as good as there. It
 * ends at the goal and never goes past it.
 */
export function way(from: number, to: number, speed: number, pull = PULL): { steps: number[]; duration: number; near: number } {
  const steps = [from];
  const start = from - to;
  let far = 0;
  for (let i = 1; i < LONGEST * FINE; i++) {
    const { at } = spring(start, speed, i / FINE, pull);
    if (Math.abs(at) < THERE || at * start <= 0) break;
    steps.push(to + at);
    if (Math.abs(at) > NEAR) far = i;
  }
  steps.push(to);
  return { steps, duration: ((steps.length - 1) / FINE) * 1000, near: (far / FINE) * 1000 };
}
