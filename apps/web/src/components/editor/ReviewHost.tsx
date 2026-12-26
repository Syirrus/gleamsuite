"use client";
import * as React from "react";
import { useAsked } from "@/lib/review";

const Review = React.lazy(() => import("./Review"));

/** Opens the screen to look through a file, over any page. Its code comes when it is needed first. */
export function ReviewHost() {
  const ask = useAsked();
  // Each time a new one, also when the same files are asked for again.
  const [n, setN] = React.useState(0);
  const [was, setWas] = React.useState(ask);
  if (was !== ask) {
    setWas(ask);
    setN(n + 1);
  }
  return (
    <React.Suspense fallback={null}>
      {ask && <Review key={n} {...ask} />}
    </React.Suspense>
  );
}
