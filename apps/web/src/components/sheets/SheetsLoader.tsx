"use client";
import dynamic from "next/dynamic";
import { Spinner } from "@gleamsuite/ui";

const SheetsEditor = dynamic(() => import("./SheetsEditor"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center">
      <Spinner className="h-6 w-6" />
    </div>
  ),
});

export function SheetsLoader({ fileId }: { fileId: string }) {
  return <SheetsEditor fileId={fileId} />;
}
