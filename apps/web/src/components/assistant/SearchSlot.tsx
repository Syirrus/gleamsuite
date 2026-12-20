"use client";
import { useAssistant } from "./AssistantHost";

/**
 * The area My Search fills. The assistant itself lives at the root of the app, so the same conversation carries on
 * in Drive's side panel; this only tells it where to draw itself as a full page.
 */
export function SearchSlot() {
  const { slot } = useAssistant();
  return <div ref={slot} className="min-h-0 flex-1" aria-hidden />;
}
