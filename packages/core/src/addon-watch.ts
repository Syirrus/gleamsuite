/*
 * Watching a server on a schedule. A look brings facts, and what is said about them is worked out here, by comparing
 * with the look before: no AI, so nothing goes to one and nothing is made up. The same trouble is told once.
 */

/** How often, in minutes. */
export const WATCH_EVERY = [60, 360, 1440] as const;
export type WatchEvery = (typeof WATCH_EVERY)[number];

/** What a look found. A part is null when it could not be seen. */
export interface WatchFound {
  disks: { at: string; percent: number }[] | null;
  pools: { name: string; state: string; ok: boolean; percent: number | null }[] | null;
  failed: string[] | null;
  containers: { name: string; state: "up" | "stopped" | "restarting" | "other"; restarts: number | null }[] | null;
  restart: boolean | null;
}
/** `silent`: it did not answer. `refused`: it did, and does not let Sys:Admin in, or is another one now. */
export type WatchLook = { found: WatchFound } | { silent: true } | { refused: string };

export interface WatchProblem {
  /** What it is about, the same from look to look. */
  key: string;
  text: string;
  /** What is said when it is over. */
  back: string;
  since: string;
  /** The person knows of it, so they are told when it is over. */
  told: boolean;
  /** How bad it is, where it can get worse: how full, or what state it is in. */
  how?: number | string;
  /** The person does not want to hear of it: how bad it was when they said so, or true where that cannot change. */
  ignored?: number | string | true;
}

/** What is kept from one look to the next. */
export interface WatchState {
  problems: WatchProblem[];
  /** Looks in a row without an answer. */
  missed: number;
  /** Why it was given up. Nothing tries again until the person says so: many tries get an address blocked. */
  refused: string | null;
  /** Parts that could not be seen the last time, in words. */
  unseen: string[];
  /** In how many looks in a row each container was running. */
  up: Record<string, number>;
  restarts: Record<string, number>;
  /** What was told in the last day. */
  lately: { key: string; at: string }[];
}
export const NOTHING_YET: WatchState = { problems: [], missed: 0, refused: null, unseen: [], up: {}, restarts: {}, lately: [] };

/** A server's watch, for its page. */
export interface AddonWatch {
  every: WatchEvery;
  checkedAt: string | null;
  nextAt: string | null;
  /** `can`: it may be ignored. `ignored`: it is, until it is over or gets worse. */
  problems: { key: string; kind: string; text: string; since: string; can: boolean; ignored: boolean }[];
  unseen: string[];
  /** The last look got no answer, and the next one comes soon. */
  missed: boolean;
  refused: string | null;
  /** Devices of the person that get notifications. */
  devices: number;
}

const FULL = 90;
/** Something at the edge would be told of again and again. */
const ROOM = 87;
/** A container that ran in so many looks is one that is meant to run, and not a job that was just at it. */
const MEANT_TO_RUN = 2;
const LOOPS = 3;
const DAY = 24 * 3600_000;
/** What comes back all day is told so often, and then only shown. */
const OFTEN = 3;

const PARTS: [keyof WatchFound, RegExp, string][] = [
  ["disks", /^disk:/, "disks"], ["pools", /^pool:/, "pools and arrays"], ["failed", /^service:/, "services"], ["containers", /^container:/, "containers"], ["restart", /^restart$/, "whether a restart is needed"],
];

type Seen = Pick<WatchProblem, "key" | "text" | "back" | "how">;

/** A server that cannot be reached is what the checks are for: who does not want to know that switches them off. */
export const canIgnore = (key: string) => !/^(?:answers|signin)$/.test(key);
/** By so many points something has to fill up further before an ignored one is told after all. */
const WORSE = 5;
const worse = (then: WatchProblem["ignored"], now: WatchProblem["how"]) =>
  typeof then === "number" && typeof now === "number" ? now > then && now >= Math.min(then + WORSE, 100) : typeof then === "string" && typeof now === "string" && now !== then;
/** Ignores a problem, or takes that back. Null when there is no such problem, or it is none to be ignored. */
export function ignoring(state: WatchState, key: string, on: boolean): WatchState | null {
  if (!canIgnore(key) || !state.problems.some((p) => p.key === key)) return null;
  // They have it before their eyes, so once it counts again they hear only when it is over.
  return { ...state, problems: state.problems.map(({ ignored, ...p }) => (p.key !== key ? { ...p, ...(ignored === undefined ? {} : { ignored }) } : on ? { ...p, told: false, ignored: p.how ?? true } : { ...p, told: true })) };
}

/** Compares a look with what was known. `watching`: the person sees the result, so nothing needs to be told. */
export function judge(before: WatchState, look: WatchLook, now: Date, watching = false): { state: WatchState; fresh: WatchProblem[]; over: WatchProblem[] } {
  const at = now.toISOString();
  const known = new Map(before.problems.map((p) => [p.key, p]));
  const state: WatchState = { ...before, lately: before.lately.filter((t) => now.getTime() - Date.parse(t.at) < DAY) };
  let seen: Seen[];
  /** Gone, and nothing to be glad about: a container that was removed. */
  const dropped = new Set<string>();
  const rest = (not: RegExp) => before.problems.filter((p) => !not.test(p.key));

  if ("silent" in look) {
    state.missed = before.missed + 1;
    // Once can be a restart, or a moment without a network. What was wrong before is still taken to be.
    seen = [...rest(/^answers$/), ...(state.missed >= 2 || known.has("answers") ? [{ key: "answers", text: "It does not answer", back: "It answers again" }] : [])];
  } else if ("refused" in look) {
    state.missed = 0;
    state.refused = look.refused;
    dropped.add("answers");
    seen = [...rest(/^(?:answers|signin)$/), { key: "signin", text: "Sys:Admin cannot sign in any more, so it stopped checking", back: "Sys:Admin can sign in again" }];
  } else {
    const { found } = look;
    state.missed = 0;
    state.refused = null;
    state.unseen = PARTS.filter(([part]) => found[part] === null).map(([, , name]) => name);
    seen = [];
    // Not seen is not over.
    for (const [part, of] of PARTS) if (found[part] === null) seen.push(...before.problems.filter((p) => of.test(p.key)));
    for (const d of found.disks ?? []) {
      const key = `disk:${d.at}`;
      if (d.percent > FULL || (known.has(key) && d.percent > ROOM)) seen.push({ key, text: `The disk at “${d.at}” is ${d.percent}% full`, back: `The disk at “${d.at}” has room again`, how: d.percent });
    }
    if (found.disks) for (const key of known.keys()) if (key.startsWith("disk:") && !found.disks.some((d) => `disk:${d.at}` === key)) dropped.add(key);
    for (const p of found.pools ?? []) {
      const [key, full] = [`pool:${p.name}`, `pool:${p.name}:full`];
      if (!p.ok) seen.push({ key, text: `The storage “${p.name}” is ${p.state === "unknown" ? "not healthy" : p.state}`, back: `The storage “${p.name}” is healthy again`, how: p.state });
      if (p.percent !== null && (p.percent > FULL || (known.has(full) && p.percent > ROOM))) seen.push({ key: full, text: `The storage “${p.name}” is ${p.percent}% full`, back: `The storage “${p.name}” has room again`, how: p.percent });
    }
    for (const name of found.failed ?? []) seen.push({ key: `service:${name}`, text: `The service “${name}” has failed`, back: `The service “${name}” has no failure any more` });
    if (found.containers) {
      state.up = {};
      state.restarts = {};
      for (const c of found.containers) {
        const key = `container:${c.name}`;
        const ran = before.up[c.name] ?? 0;
        if (c.restarts !== null) state.restarts[c.name] = c.restarts;
        const again = c.restarts !== null && before.restarts[c.name] !== undefined && c.restarts - before.restarts[c.name]! >= LOOPS;
        // One that is told of as stopped stays so until it runs, however long that takes.
        state.up[c.name] = c.state === "up" ? Math.min(9, ran + 1) : c.state === "stopped" ? ran : c.state === "restarting" ? MEANT_TO_RUN : 0;
        const back = `The container “${c.name}” runs again`;
        if (c.state === "restarting" || (c.state === "up" && again)) seen.push({ key, text: `The container “${c.name}” starts over and over`, back, how: "loops" });
        else if (c.state === "other") dropped.add(key);
        else if (c.state === "stopped" && (ran >= MEANT_TO_RUN || known.has(key))) seen.push({ key, text: `The container “${c.name}” has stopped`, back, how: "stopped" });
      }
      for (const key of known.keys()) if (key.startsWith("container:") && !found.containers.some((c) => `container:${c.name}` === key)) dropped.add(key);
    }
    if (found.restart) seen.push({ key: "restart", text: "A restart is needed to finish updates", back: "The restart is done" });
  }

  const often = (key: string) => state.lately.filter((t) => t.key === key).length >= OFTEN;
  const unique = seen.filter((s, i) => seen.findIndex((x) => x.key === s.key) === i);
  state.problems = unique.map(({ key, text, back, how }): WatchProblem => {
    const was = known.get(key);
    const kept = { key, text, back, since: was?.since ?? at, ...(how === undefined ? {} : { how }) };
    if (was?.ignored !== undefined && !worse(was.ignored, how)) return { ...kept, told: false, ignored: was.ignored };
    // One that got worse after they ignored it is always told, however often it came up today.
    return { ...kept, told: !!was?.told || watching || was?.ignored !== undefined || !often(key) };
  });
  const fresh = watching ? [] : state.problems.filter((p) => p.told && !known.get(p.key)?.told);
  const over = watching ? [] : before.problems.filter((p) => p.told && !dropped.has(p.key) && !unique.some((s) => s.key === p.key));
  state.lately = [...state.lately, ...fresh.map((p) => ({ key: p.key, at }))].slice(-100);
  return { state, fresh, over };
}

/** In how many minutes to look again; null for not at all. */
export function nextLook(state: WatchState, every: WatchEvery): number | null {
  if (state.refused) return null;
  if (state.missed === 1) return 5;
  return state.missed ? Math.min(every, 60) : every;
}

/** What the notification says: plain, or with the server and what it is for a device that may show that. */
export function watchWords(server: string, fresh: WatchProblem[], over: WatchProblem[], left: number, detail: boolean): { title: string; body: string } {
  const plain = fresh.length ? "A server needs a look" : left ? "Something on a server is fine again" : "A server is fine again";
  const [first, ...more] = fresh.length ? fresh.map((p) => p.text) : over.map((p) => p.back);
  if (!detail || !first) return { title: plain, body: "" };
  return { title: server, body: `${first}${more.length ? `, and ${more.length} more` : ""}.` };
}
