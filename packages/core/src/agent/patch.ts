/*
 * What changed between two states of a run, small enough to send many times a second. Text and lists that only grew
 * are sent as what was added to them. The states are never changed in place, so parts that are the same object are
 * known to be equal without looking inside.
 */

export type Patch =
  /** A new value; without `v` there is none any more. */
  | { t: "="; v?: unknown }
  /** Added to the end of a text. */
  | { t: "+"; v: string }
  /** Added to the end of a list. */
  | { t: "&"; v: unknown[] }
  /** Changes inside an object, by name. */
  | { t: "."; v: Record<string, Patch> };

const plain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** How to get from one state to the next; null when nothing changed. */
export function diff(a: unknown, b: unknown): Patch | null {
  if (Object.is(a, b)) return null;
  if (typeof a === "string" && typeof b === "string" && a && b.length > a.length && b.startsWith(a)) return { t: "+", v: b.slice(a.length) };
  if (Array.isArray(a) && Array.isArray(b) && a.length && b.length >= a.length && a.every((x, i) => Object.is(x, b[i]))) return b.length === a.length ? null : { t: "&", v: b.slice(a.length) };
  if (plain(a) && plain(b)) {
    const v: Record<string, Patch> = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const p = diff(a[k], b[k]);
      if (p) v[k] = p;
    }
    return Object.keys(v).length ? { t: ".", v } : null;
  }
  return b === undefined ? { t: "=" } : { t: "=", v: b };
}

/** The state after a change. The state before it stays as it was. */
export function patched<T>(a: T, p: Patch): T {
  if (p.t === "=") return p.v as T;
  if (p.t === "+") return `${String(a ?? "")}${p.v}` as T;
  if (p.t === "&") return [...((a as unknown[] | undefined) ?? []), ...p.v] as T;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [k, inner] of Object.entries(p.v)) {
    // A name that could reach what every object is made of is no part of a run.
    if (k === "__proto__") continue;
    const next = patched(out[k], inner);
    if (next === undefined) delete out[k];
    else out[k] = next;
  }
  return out as T;
}
