"use client";
import * as React from "react";
import { useAsked } from "@/lib/review";

const Review = React.lazy(() => import("./Review"));

/** Opens the screen to look through a file, over any page. Its code comes when it is needed first. */
export function ReviewHost() {
  const ask = useAsked();
  return (
    <React.Suspense fallback={null}>
      {/* Each time a new one, also when the same files are asked for again. */}
      {ask && <Review key={ask.n} files={ask.files} done={ask.done} />}
    </React.Suspense>
  );
}
