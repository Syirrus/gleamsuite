import { useSyncExternalStore } from "react";
import { SheetStore as Store, type Box, type EngineWorker, type SheetFile, type Topic } from "@gleamsuite/core/sheets";
import type { Collab } from "@/lib/collab";
import { forgetMeasures } from "./lineCount";

/** Formulas are worked out in a worker, so a large workbook does not hold up the page. */
export const startWorker = (): EngineWorker => new Worker(new URL("./formula.worker.ts", import.meta.url), { type: "module" }) as unknown as EngineWorker;

/** A copy of a spreadsheet to look at, apart from the one that is open. */
export const copyStore = (doc: SheetFile["doc"]): Store => new Store({ doc, readOnly: false }, { startWorker });

/** The store of a spreadsheet that is open in this browser. */
export class SheetStore extends Store {
  constructor(readonly collab: Collab) {
    super(collab, { startWorker });
    const { fonts } = document;
    if (!fonts) return;
    const onFonts = () => {
      forgetMeasures();
      this.refit();
    };
    fonts.addEventListener("loadingdone", onFonts);
    this.cleanup.push(() => fonts.removeEventListener("loadingdone", onFonts));
  }
}

/** The live place of a chart or picture while it is dragged, else null. Only the dragged one renders again. */
export function useFloating(store: Store, id: string): Box | null {
  return useSyncExternalStore(
    (listener) => store.subscribe("floating", listener),
    () => (store.floating?.id === id ? store.floating.box : null),
    () => null,
  );
}

/** Re-renders the calling component whenever the given topic changes. */
export function useTopic(store: Store, topic: Topic): number {
  return useSyncExternalStore(
    (listener) => store.subscribe(topic, listener),
    () => store.version(topic),
    () => 0,
  );
}
