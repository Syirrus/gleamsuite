import { File as FileIcon, FileText, Folder, Image as ImageIcon, Presentation, Table2 } from "lucide-react";
import type { FileKind, FileMeta } from "@gleamsuite/core";

export const KIND_LABEL: Record<FileKind, string> = { folder: "Folder", doc: "Document", sheet: "Spreadsheet", slides: "Presentation", blob: "File" };

/** The icon Drive shows for a file of this kind, in its colour. */
export function KindIcon({ file, size = 18 }: { file: Pick<FileMeta, "kind" | "mime">; size?: number }) {
  switch (file.kind) {
    case "folder":
      return <Folder size={size} className="shrink-0 text-muted" fill="currentColor" fillOpacity={0.18} />;
    case "doc":
      return <FileText size={size} className="shrink-0 text-[#2b6cb0] dark:text-[#7fb2e5]" />;
    case "sheet":
      return <Table2 size={size} className="shrink-0 text-[#2f8f4e] dark:text-[#7fd09a]" />;
    case "slides":
      return <Presentation size={size} className="shrink-0 text-[#c0621a] dark:text-[#eda66b]" />;
    default:
      return file.mime?.startsWith("image/") ? <ImageIcon size={size} className="shrink-0 text-muted" /> : <FileIcon size={size} className="shrink-0 text-muted" />;
  }
}
