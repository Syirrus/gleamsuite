import { fileHref, type FileKind } from "@gleamsuite/core";

/** Where something in Drive opens. An upload goes by its name; everything else by its kind. */
export function itemHref(item: { id: string; name: string; kind: string }): string {
  const ext = item.name.toLowerCase().split(".").pop() ?? "";
  if (item.kind === "blob" && (ext === "md" || ext === "markdown")) return `/md/${item.id}`;
  if (item.kind === "blob" && (ext === "html" || ext === "htm" || ext === "py")) return `/page/${item.id}`;
  if (item.kind === "blob") return `/api/files/${item.id}/download?inline=1`;
  return fileHref({ id: item.id, kind: item.kind as FileKind });
}
