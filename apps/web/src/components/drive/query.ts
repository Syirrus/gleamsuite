import type { FileMeta } from "@gleamsuite/core";

export interface DriveQuery {
  folderId?: string;
  view?: "shared" | "recent" | "starred" | "trash";
  q?: string;
  kind?: string;
  owner?: string;
  modifiedAfter?: string;
}

export interface Listing {
  files: FileMeta[];
  folder: FileMeta | null;
  breadcrumbs: { id: string; name: string }[];
}

/** API path for a Drive listing. Shared by the server render and client refreshes. */
export function listingPath(query: DriveQuery): string {
  const params = new URLSearchParams();
  if (query.folderId) params.set("parent", query.folderId);
  if (query.view) params.set("view", query.view);
  if (query.q) params.set("q", query.q);
  if (query.kind) params.set("kind", query.kind);
  if (query.owner) params.set("owner", query.owner);
  if (query.modifiedAfter) params.set("modifiedAfter", query.modifiedAfter);
  const qs = params.toString();
  return `/files${qs ? `?${qs}` : ""}`;
}
