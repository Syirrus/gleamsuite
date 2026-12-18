import { Suspense } from "react";
import { DriveData } from "@/components/drive/DriveData";
import { ListSkeleton } from "@/components/drive/ListSkeleton";

export const metadata = { title: "Drive" };

export default async function FolderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense key={id} fallback={<ListSkeleton />}>
      <DriveData query={{ folderId: id }} />
    </Suspense>
  );
}
