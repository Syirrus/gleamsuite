"use client";
import type { DocSource } from "@gleamsuite/core";
import { useApp } from "./context";

const siteOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
/** Where in the documentation it is: "your file, page 3", "your file, under “Restoring”", or the site of a page. */
export const docPlace = (d: DocSource) => [d.url ? siteOf(d.url) : "your file", d.at && (/^page \d/.test(d.at) ? d.at : `under “${d.at}”`)].filter(Boolean).join(", ");
/** Opens the file or the page. */
export function useOpenDoc(): (doc: DocSource) => void {
  const app = useApp();
  return (d) => {
    if (d.fileId) app.openFile({ id: d.fileId, name: d.title, kind: d.kind ?? "doc" });
    else if (d.url && /^https?:\/\//i.test(d.url)) window.open(d.url, "_blank", "noopener,noreferrer");
  };
}
