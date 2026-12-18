"use client";
import dynamic from "next/dynamic";
import { Spinner } from "@gleamsuite/ui";
import type { PresentProps } from "./Present";

function Loading() {
  return (
    <div className="flex h-screen items-center justify-center">
      <Spinner className="h-6 w-6" />
    </div>
  );
}

const SlidesEditor = dynamic(() => import("./SlidesEditor"), { ssr: false, loading: Loading });
const Present = dynamic(() => import("./Present"), { ssr: false, loading: Loading });

export function SlidesLoader({ id }: { id: string }) {
  return <SlidesEditor id={id} />;
}

export function PresentLoader(props: PresentProps) {
  return <Present {...props} />;
}
