"use client";
import { useEffect, useState } from "react";
import type { Awareness } from "y-protocols/awareness";

export interface SlidePeer {
  clientId: number;
  name: string;
  color: string;
  slideId: string | null;
  elements: string[];
}

interface SlideField {
  id?: unknown;
  elements?: unknown;
}

/** Where other people are in the deck: their slide and selected elements. */
export function useSlidePeers(awareness: Awareness | null | undefined): SlidePeer[] {
  const [peers, setPeers] = useState<SlidePeer[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const update = () => {
      const next: SlidePeer[] = [];
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID) return;
        const user = state.user as { name?: string; color?: string } | undefined;
        const slide = state.slide as SlideField | undefined;
        if (!user || !slide) return;
        next.push({
          clientId,
          name: user.name ?? "Someone",
          color: user.color ?? "#888888",
          slideId: typeof slide.id === "string" ? slide.id : null,
          elements: Array.isArray(slide.elements) ? slide.elements.filter((e): e is string => typeof e === "string") : [],
        });
      });
      setPeers(next);
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [awareness]);
  return peers;
}

export function publishSlidePresence(awareness: Awareness, slideId: string | null, selection: string[]): void {
  awareness.setLocalStateField("slide", { id: slideId, element: selection[0] ?? null, elements: selection });
}
