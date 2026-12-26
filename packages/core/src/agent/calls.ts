import {
  asksChanges, asksOwnFiles, asksWhatIDid, changeBlock, meansAtHand, researchNamed, speaksOfResearch,
  type ChangeBatch, type ResearchInfo, type AIReferenceInfo, type AIToolCall, type FileRead, type MapView, type Place, type Point, type Route, type SavedPick, type ScanProgress, type TravelBy,
} from "../index";
import type { Brought, CallApi, Told } from "./host";

/* The calls to GleamSuite's own API that the assistant makes the same way wherever it runs. */

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

/** The read steps that look at a file's comments and saved versions. */
export const HISTORY_TOOLS = ["read_comments", "list_versions", "read_version"];

/** Answers one of `HISTORY_TOOLS` for a file, as the text the assistant reads. */
export async function readHistory(api: CallApi, fileId: string, call: AIToolCall): Promise<{ text: string; open?: boolean }> {
  const what = call.name === "read_comments" ? "comments" : call.name === "list_versions" ? "versions" : "version";
  const version = Number(call.arguments.version);
  if (what === "version" && !(Number.isInteger(version) && version >= 1)) throw new Error("version must be a number from list_versions.");
  return api<{ text: string; open?: boolean }>("/ai/history", { body: { id: fileId, what, ...(what === "version" ? { version } : {}) } });
}

/** How often the server is asked how far it is. A page takes some twenty seconds, so this is soon enough. */
export const SCAN_POLL = 2000;

export interface ReadHow {
  /** They are no longer needed. */
  stop?: boolean;
  /** Also those where it stopped because something was wrong. */
  again?: boolean;
  /** Only files that are pictures from front to back: scans, not a letter with a drawing in it. */
  whole?: boolean;
}
/** Has the server read the scanned pages of these files, or go on with it, and hears how far each is. */
export async function readScans(api: CallApi, ids: string[], how: ReadHow = {}): Promise<{ id: string; scan: ScanProgress | null }[]> {
  return (await api<{ files: { id: string; scan: ScanProgress | null }[] }>("/ai/scans", { body: { ids, ...how } })).files;
}

/** Whether pages of it are still to be read, and can be. */
export const scanUnfinished = (f: Pick<AIReferenceInfo | FileRead, "scan">) => !!f.scan && f.scan.state !== "done" && !f.scan.problem && !f.scan.enough;

/** Several files as one, for a single line of progress. */
export function together(scans: ScanProgress[]): Pick<ScanProgress, "total" | "done" | "left"> {
  return {
    total: scans.reduce((n, s) => n + s.total, 0),
    done: scans.reduce((n, s) => n + s.done, 0),
    left: Math.max(0, ...scans.map((s) => s.left ?? 0)),
  };
}

export interface FindPassages {
  /** The conversation's own research, and research that was brought in. */
  own?: string;
  with?: string[];
  ask: string;
  chars: number;
  before?: string[];
  answer?: string;
  whole?: boolean;
  looking?: boolean;
  source?: string;
  skip?: string[];
  /** Files that the person attached or let the AI open by now: of others nothing goes to a model outside their network. */
  given?: string[];
}
/** What was kept that fits a question. Null when it cannot be reached: the request goes on without it. */
export async function findPassages(api: CallApi, body: FindPassages, signal?: AbortSignal): Promise<SavedPick | null> {
  const cut = (s: string) => s.slice(0, 60_000);
  return api<SavedPick>("/research/passages", { body: { ...body, ask: cut(body.ask), before: body.before?.map(cut), ...(body.answer ? { answer: cut(body.answer) } : {}) }, signal }).catch((err: unknown) => {
    if (signal?.aborted) throw err;
    return null;
  });
}

/** A position good to about a kilometre: enough to find what is near, too little to point at a home. */
export const rough = (p: Point): Point => ({ lat: Number(p.lat.toFixed(2)), lon: Number(p.lon.toFixed(2)) });

export async function fetchRoute(api: CallApi, lang: string, from: Point, to: Place, by: TravelBy): Promise<NonNullable<MapView["route"]>> {
  const { route } = await api<{ route: Omit<Route, "to"> }>("/ai/route", { body: { from: { lat: from.lat, lon: from.lon }, to: { lat: to.lat, lon: to.lon }, by, lang } });
  return { ...route, to: to.id };
}

/** The log only ever helps: a request does not wait longer than this for it. */
export const PATIENCE_MS = 4_000;
export const soon = <T,>(p: Promise<T | null>): Promise<T | null> => Promise.race([p, new Promise<null>((done) => setTimeout(() => done(null), PATIENCE_MS))]);

/** How much is told of earlier changes with a request. */
export const changeRoom = (about: boolean, contextTokens?: number) => {
  const small = !!contextTokens && contextTokens < 24_000;
  return about ? (small ? 3_000 : 7_000) : small ? 700 : 1_500;
};

/** What the model is told about earlier changes in Drive, whose log the server keeps. */
export async function tellDriveChanges(api: CallApi, o: { ask: string; contextTokens?: number; page?: boolean; strict?: boolean }): Promise<Told | null> {
  const about = asksChanges(o.ask);
  // Searching the web for how something changed is not about the person's files.
  const own = asksOwnFiles(o.ask);
  if (!about || (o.page && !own) || (o.strict && !own && !asksWhatIDid(o.ask))) return null;
  const log = await soon(api<{ batches: ChangeBatch[] }>("/drive/changes").catch(() => null));
  const block = log && changeBlock({ batches: log.batches, now: null, ask: o.ask, here: {}, chars: changeRoom(about, o.contextTokens), of: "Drive" });
  return block ? { ...block, own, fate: () => null } : null;
}

/**
 * Research that a request speaks of in words, such as "use my facelift research": none, one, or several that could be
 * meant. On Re:Search only when it says research: a question there may well hold the name of an earlier one.
 */
export async function researchByName(api: CallApi, o: { request: string; page: boolean; answering: boolean; now: Brought[]; own: string | null | undefined }): Promise<ResearchInfo[]> {
  if (o.page && !o.answering && !speaksOfResearch(o.request)) return [];
  if (o.now.length && meansAtHand(o.request)) return [];
  const { research } = await api<{ research: ResearchInfo[] }>("/research").catch(() => ({ research: [] as ResearchInfo[] }));
  const named = researchNamed(o.request, research.filter((r) => r.id !== o.own));
  return named.some((r) => o.now.some((b) => b.id === r.id)) ? [] : named;
}

/** A town the person named, on the map; null when there is none. */
export async function findPlace(api: CallApi, lang: string, name: string): Promise<Point | null> {
  const { map } = await api<{ map: MapView | null }>("/ai/places", { body: { of: name, one: true, lang } });
  const at = map?.places[0];
  return at ? { lat: at.lat, lon: at.lon } : null;
}
