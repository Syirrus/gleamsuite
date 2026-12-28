import { buildName, type PartBuild } from "@gleamsuite/core";
import { api, ApiError } from "./api";

/** The commit this page was built from, put in with the image. None when it was built by hand. */
export const PAGE_BUILD = buildName(process.env.NEXT_PUBLIC_BUILD);

/** Which build the page, the server and the addons are; for admins. */
export async function buildsNow(): Promise<PartBuild[]> {
  const page = { name: "This page", build: PAGE_BUILD };
  try {
    return [page, ...(await api<{ parts: PartBuild[] }>("/builds")).parts];
  } catch (err) {
    // A server from before this has no such address, so it is the older one.
    if (err instanceof ApiError && err.status === 404) return [page, { name: "Server", build: null }];
    throw err;
  }
}
/** Whether the parts that answer are all from one build. */
export const sameBuild = (parts: PartBuild[]) => parts.every((p) => p.away || p.build === parts[0]!.build);
