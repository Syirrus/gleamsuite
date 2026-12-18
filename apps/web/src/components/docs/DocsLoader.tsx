"use client";
import dynamic from "next/dynamic";
import { Spinner } from "@gleamsuite/ui";

const DocsEditor = dynamic(() => import("./DocsEditor"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center">
      <Spinner className="h-6 w-6" />
    </div>
  ),
});

export function DocsLoader({ id }: { id: string }) {
  return <DocsEditor fileId={id} />;
}
