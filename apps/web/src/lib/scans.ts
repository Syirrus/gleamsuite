import { readScans as read, type ReadHow } from "@gleamsuite/core/agent";
import { api } from "./api";

export { SCAN_POLL, scanUnfinished as unfinished, together } from "@gleamsuite/core/agent";

export const readScans = (ids: string[], how?: ReadHow) => read(api, ids, how);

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
