import type { EditorView } from "@tiptap/pm/view";
import { errorMessage, uploadMedia } from "@/lib/api";

export function imageFiles(list: FileList | null | undefined): File[] {
  return Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
}

/** Uploads image files and inserts them at `pos`, or at the selection when `pos` is omitted. */
export async function insertImageFiles(
  view: EditorView,
  fileId: string,
  files: File[],
  onError: (message: string) => void,
  pos?: number,
): Promise<void> {
  for (const file of files) {
    try {
      const src = await uploadMedia(fileId, file);
      if (view.isDestroyed) return;
      const node = view.state.schema.nodes.image?.create({ src, alt: file.name });
      if (!node) return;
      const tr = view.state.tr;
      if (pos === undefined) {
        tr.replaceSelectionWith(node);
      } else {
        const at = Math.min(pos, tr.doc.content.size);
        tr.replaceRangeWith(at, at, node);
      }
      view.dispatch(tr.scrollIntoView());
    } catch (err) {
      onError(`Could not add ${file.name}: ${errorMessage(err)}`);
    }
  }
}
