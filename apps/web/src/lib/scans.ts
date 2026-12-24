import type { AIReferenceInfo, FileRead, ScanProgress } from "@gleamsuite/core";
import { api } from "./api";

/** How often the server is asked how far it is. A page takes some twenty seconds, so this is soon enough. */
export const SCAN_POLL = 2000;

/** Has the server read the scanned pages of these files, or go on with it, and hears how far each is. */
export async function readScans(ids: string[], stop = false): Promise<{ id: string; scan: ScanProgress | null }[]> {
  return (await api<{ files: { id: string; scan: ScanProgress | null }[] }>("/ai/scans", { body: { ids, ...(stop ? { stop } : {}) } })).files;
}

/** Whether pages of it are still to be read, and can be. */
export const unfinished = (f: Pick<AIReferenceInfo | FileRead, "scan">) => !!f.scan && f.scan.state !== "done" && !f.scan.problem;

/** Several files as one, for a single line of progress. */
export function together(scans: ScanProgress[]): Pick<ScanProgress, "total" | "done" | "left"> {
  return {
    total: scans.reduce((n, s) => n + s.total, 0),
    done: scans.reduce((n, s) => n + s.done, 0),
    left: Math.max(0, ...scans.map((s) => s.left ?? 0)),
  };
}

/** A time to wait, in words that promise no more than is known. */
export function aboutTime(seconds: number): string {
  if (seconds < 50) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes === 1 ? "a minute" : `${minutes} minutes`} left`;
  const hours = Math.round(minutes / 30) / 2;
  return `about ${hours === 1 ? "an hour" : `${hours} hours`} left`;
}

/** The same for a small label. */
export const shortTime = (seconds: number) => (seconds < 3570 ? `${Math.max(1, Math.round(seconds / 60))} min` : `${Math.round(seconds / 1800) / 2} h`);
