import { serverApi } from "@/lib/server";
import { DriveBrowser } from "./DriveBrowser";
import { listingPath, type DriveQuery, type Listing } from "./query";

/**
 * Fetches the listing on the server so the first paint already has the files.
 * Rendered inside <Suspense>: the shell streams first, the list follows.
 */
export async function DriveData({ query }: { query: DriveQuery }) {
  const listing = await serverApi<Listing>(listingPath(query));
  if (!listing) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <h1 className="text-lg font-semibold">This folder is not available</h1>
        <p className="text-sm text-muted">It may have been deleted, or you may not have access to it.</p>
      </div>
    );
  }
  return <DriveBrowser query={query} initial={listing} />;
}
