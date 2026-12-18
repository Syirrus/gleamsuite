import { Suspense } from "react";
import { DriveData } from "@/components/drive/DriveData";
import { ListSkeleton } from "@/components/drive/ListSkeleton";
import type { DriveQuery } from "@/components/drive/query";

export const metadata = { title: "Drive" };

export default async function DrivePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const query: DriveQuery = {
    view: sp.view === "shared" || sp.view === "recent" || sp.view === "starred" || sp.view === "trash" ? sp.view : undefined,
    q: sp.q || undefined,
    kind: sp.kind || undefined,
    owner: sp.owner || undefined,
    modifiedAfter: sp.modifiedAfter || undefined,
  };
  return (
    <Suspense key={JSON.stringify(query)} fallback={<ListSkeleton />}>
      <DriveData query={query} />
    </Suspense>
  );
}
