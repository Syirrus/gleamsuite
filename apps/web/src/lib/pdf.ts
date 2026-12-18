import * as React from "react";
import { api, downloadBlob } from "./api";

let known: Promise<boolean> | null = null;

/** Whether this workspace can make PDF files itself (the optional converter is on). False until known. */
export function usePdfDownload(): boolean {
  const [available, setAvailable] = React.useState(false);
  React.useEffect(() => {
    known ??= api<{ pdf: boolean }>("/convert/status").then(
      (res) => res.pdf,
      () => {
        // One failed check must not hide the menu item until the page is reloaded.
        known = null;
        return false;
      },
    );
    let live = true;
    void known.then((pdf) => {
      if (live) setAvailable(pdf);
    });
    return () => {
      live = false;
    };
  }, []);
  return available;
}

/** Sends an Office file the editor built to the converter and downloads the PDF that comes back. */
export async function downloadAsPdf(file: Blob, from: "docx" | "xlsx" | "pptx", name: string): Promise<void> {
  const res = await fetch(`/api/convert/pdf?from=${from}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(problem?.error ?? "The PDF could not be made");
  }
  const base = name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Untitled";
  downloadBlob(await res.blob(), `${base}.pdf`);
}
