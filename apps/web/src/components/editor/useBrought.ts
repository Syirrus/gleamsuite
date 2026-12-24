"use client";
import * as React from "react";
import { MAX_BROUGHT, meansAtHand, researchNamed, speaksOfResearch, type ResearchInfo } from "@gleamsuite/core";
import { Keeper, fileResearch, listResearch, readTabs } from "@/lib/research";
import { verdictsOf, type Verdict } from "./FactCheck";

/** Research that goes along with the requests of a conversation. */
export interface Brought {
  id: string;
  title: string;
  sources: number;
  /** Nothing was asked with it yet, so a request that names no subject is about all of it. */
  fresh: boolean;
}

export const WHICH_RESEARCH = "Which research do you mean?";

/**
 * The research a conversation has at hand: what its file was made from, and what the person brought in. In a file, what
 * the assistant looks up is kept too, by a keeper of the file's own. `keeper` is given on Re:Search and in Drive.
 */
export function useBrought(fileId: string, given: Keeper | null | undefined, onChecks: (checks: [string, Verdict][]) => void) {
  const [list, setList] = React.useState<Brought[]>([]);
  const now = React.useRef(list);
  const change = React.useCallback((fn: (l: Brought[]) => Brought[]) => {
    now.current = fn(now.current);
    setList(now.current);
  }, []);
  const [, named] = React.useState(0);
  const ofFile = given === undefined && !!fileId;
  const own = React.useMemo(() => (ofFile ? new Keeper(null, () => named((n) => n + 1), fileId) : null), [ofFile, fileId]);
  const keeper = given ?? own;

  /** Taken off by the person: it stays off, though the file still goes with it. */
  const off = React.useRef(new Set<string>());
  const checks = React.useRef(onChecks);
  checks.current = onChecks;
  const load = React.useCallback(async () => {
    if (!own) return;
    const all = await fileResearch(fileId);
    const mine = all.find((r) => r.own);
    if (mine) own.adopt(mine);
    checks.current(all.flatMap((r) => verdictsOf(r.checks)));
    const more = all.filter((r) => !r.own && !off.current.has(r.id) && !now.current.some((b) => b.id === r.id)).slice(-MAX_BROUGHT);
    if (more.length) change((l) => [...more.map((r) => ({ id: r.id, title: r.title, sources: r.sources, fresh: !r.written })), ...l].slice(0, MAX_BROUGHT));
  }, [own, fileId, change]);
  const loading = React.useRef<Promise<void>>(Promise.resolve());
  const reload = React.useCallback(() => (loading.current = load()), [load]);
  React.useEffect(() => void reload(), [reload]);

  const add = React.useCallback(
    (r: Pick<ResearchInfo, "id" | "title" | "sources">): "full" | "there" | "added" => {
      if (now.current.some((b) => b.id === r.id)) return "there";
      if (now.current.length >= MAX_BROUGHT) return "full";
      off.current.delete(r.id);
      change((l) => [...l, { id: r.id, title: r.title, sources: r.sources, fresh: true }]);
      return "added";
    },
    [change],
  );
  const drop = React.useCallback(
    (id: string) => {
      off.current.add(id);
      change((l) => l.filter((b) => b.id !== id));
    },
    [change],
  );
  /** Put back with a saved task. */
  const put = React.useCallback((l: Brought[]) => change(() => l), [change]);
  /** It went along with a request. */
  const used = React.useCallback((ids: string[]) => change((l) => (l.some((b) => b.fresh && ids.includes(b.id)) ? l.map((b) => (ids.includes(b.id) ? { ...b, fresh: false } : b)) : l)), [change]);

  /**
   * Research that a request speaks of in words, such as "use my facelift research". One is brought in; several that
   * could be meant come back, for the person to pick from. On Re:Search only when it says research: a question there
   * may well hold the name of an earlier one.
   */
  const byName = React.useCallback(
    async (request: string, page: boolean, answering: boolean): Promise<{ found?: Brought; which?: string[] }> => {
      if (page && !answering && !speaksOfResearch(request)) return {};
      if (now.current.length && meansAtHand(request)) return {};
      const { research } = await listResearch().catch(() => ({ research: [] as ResearchInfo[] }));
      const named = researchNamed(request, research.filter((r) => r.id !== keeper?.id));
      if (named.some((r) => now.current.some((b) => b.id === r.id))) return {};
      if (named.length > 1) return { which: named.slice(0, 4).map((r) => r.title) };
      if (named[0] && add(named[0]) === "added") return { found: now.current.at(-1)! };
      return {};
    },
    [add, keeper],
  );

  return { list, now, keeper, add, drop, put, used, byName, ready: loading, reload };
}

/** Research to offer: that of the open tabs first, then by when it was last used. */
export function inOrder(list: ResearchInfo[]): ResearchInfo[] {
  const open = readTabs().open.map((t) => t.id);
  const at = (r: ResearchInfo) => (open.includes(r.id) ? open.indexOf(r.id) : open.length);
  return list.map((r, i) => ({ r, i })).sort((a, b) => at(a.r) - at(b.r) || a.i - b.i).map((x) => x.r);
}
