"use client";

/** Gets the program for a file while its screen is still sliding in. The way back is in lib/inApp.ts. */
export function getReady(href: string) {
  const kind = href.split("/")[1];
  const ignore = () => {};
  if (kind === "docs") import("@/components/docs/DocsEditor").catch(ignore);
  else if (kind === "sheets") import("@/components/sheets/SheetsEditor").catch(ignore);
  else if (kind === "slides") import("@/components/slides/SlidesEditor").catch(ignore);
}
