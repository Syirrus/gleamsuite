"use client";
import dynamic from "next/dynamic";
import { Spinner } from "@gleamsuite/ui";

const MarkdownEditor = dynamic(() => import("./MarkdownEditor"), {
  ssr: false,
  loading: () => (
    <div className="flex h-screen items-center justify-center">
      <Spinner className="h-6 w-6" />
    </div>
  ),
});

export function MarkdownLoader({ id }: { id: string }) {
  return <MarkdownEditor id={id} />;
}
