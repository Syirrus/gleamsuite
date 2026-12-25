import { ADD_DRAWING_TOOL, cleanDrawing, drawingUrl, type AIToolCall, type Drawing } from "../index";

/** Where a file keeps the drawings the assistant makes for it. */
export interface DrawingStore {
  /** Saves a drawing with the file and says where it is. */
  save: (svg: string) => Promise<string>;
  /** The SVG at this address; null for a photo, and for what is kept elsewhere. */
  load: (src: string) => Promise<string | null>;
}

/** Where a drawing's picture comes from: inside the page while it is only proposed, the file's own media once applied. */
export type DrawingSource = (d: Drawing) => string;

export const unsaved: DrawingSource = drawingUrl;

/** Saves the drawings among approved edits with the file, and says where each one is. */
export async function saveDrawings(store: DrawingStore, calls: AIToolCall[]): Promise<DrawingSource> {
  const saved = new Map<string, string>();
  for (const call of calls) {
    if (call.name !== ADD_DRAWING_TOOL) continue;
    const { svg } = cleanDrawing(call.arguments.svg);
    if (!saved.has(svg)) saved.set(svg, await store.save(svg));
  }
  return (d) => saved.get(d.svg) ?? drawingUrl(d);
}

export const hasDrawing = (calls: AIToolCall[]) => calls.some((c) => c.name === ADD_DRAWING_TOOL);

export const drawingWords = (value: unknown): string => {
  const words = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  if (!words) throw new Error("description is empty. Say in a few words what the drawing shows.");
  return words;
};

/** The SVG of a drawing stored with a file. Throws for photos and for pictures kept on another site. */
export async function readDrawing(store: DrawingStore, src: string | undefined): Promise<string> {
  const text = src ? await store.load(src) : null;
  if (text === null) throw new Error("This picture is a photo or comes from elsewhere, not a drawing, so its shapes cannot be read or changed.");
  const { svg } = cleanDrawing(text);
  if (svg.length > 30_000) throw new Error("This drawing is too detailed to read. Draw a new one instead.");
  return svg;
}
