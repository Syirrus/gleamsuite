import type { AIReferenceInfo, AIToolCall, FileRead, MapView, Place, Point, Route, SavedPick, ScanProgress, TravelBy } from "../index";
import type { CallApi } from "./host";

/* The calls to GleamSuite's own API that the assistant makes the same way wherever it runs. */

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

/** The read steps that look at a file's comments and saved versions. */
export const HISTORY_TOOLS = ["read_comments", "list_versions", "read_version"];

/** Answers one of `HISTORY_TOOLS` for a file, as the text the assistant reads. */
export async function readHistory(api: CallApi, fileId: string, call: AIToolCall): Promise<string> {
  const what = call.name === "read_comments" ? "comments" : call.name === "list_versions" ? "versions" : "version";
  const version = Number(call.arguments.version);
  if (what === "version" && !(Number.isInteger(version) && version >= 1)) throw new Error("version must be a number from list_versions.");
  const { text } = await api<{ text: string }>("/ai/history", { body: { id: fileId, what, ...(what === "version" ? { version } : {}) } });
  return text;
}

/** How often the server is asked how far it is. A page takes some twenty seconds, so this is soon enough. */
export const SCAN_POLL = 2000;

/** Has the server read the scanned pages of these files, or go on with it, and hears how far each is. */
export async function readScans(api: CallApi, ids: string[], stop = false): Promise<{ id: string; scan: ScanProgress | null }[]> {
  return (await api<{ files: { id: string; scan: ScanProgress | null }[] }>("/ai/scans", { body: { ids, ...(stop ? { stop } : {}) } })).files;
}

/** Whether pages of it are still to be read, and can be. */
export const scanUnfinished = (f: Pick<AIReferenceInfo | FileRead, "scan">) => !!f.scan && f.scan.state !== "done" && !f.scan.problem;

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
