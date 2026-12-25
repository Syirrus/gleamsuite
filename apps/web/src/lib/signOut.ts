"use client";
import { clearRecent } from "@/components/assistant/recentSearches";
import { turnOff } from "@/components/app/push";
import { api } from "./api";
import { clearTabs } from "./research";
import { dropCopies, listCopies } from "./unsent";
import { keepWhereabouts } from "./whereabouts";

/** Signs out in this browser and leaves nothing of the person in it. `next` is where signing in again leads. */
export async function signOutHere(userId: string, next?: string): Promise<void> {
  // Edits that never reached the server wait in this browser, which the next person here may use too.
  const unsent = await listCopies(userId);
  if (unsent.length) {
    const names = [...new Set(unsent.map((c) => c.name))].slice(0, 5).join(", ");
    if (!window.confirm(`Some of your edits have not been sent yet: ${names}. Signing out removes them from this browser. Sign out anyway?`)) return;
    await dropCopies(unsent.map((c) => c.key));
  }
  // Recent searches stay in this browser; the next person to sign in here must not see them.
  clearRecent();
  clearTabs();
  keepWhereabouts(null);
  await turnOff().catch(() => {});
  await api("/auth/logout", { method: "POST" }).catch(() => {});
  window.location.href = `/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
}
