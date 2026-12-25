"use client";
import { clearRecent } from "@/components/assistant/recentSearches";
import { dropPush } from "@/components/app/push";
import { ApiError, api } from "./api";
import { keepPasskeyHere } from "./passkeys";
import { clearTabs } from "./research";
import { dropCopies, listCopies } from "./unsent";
import { keepWhereabouts } from "./whereabouts";

/**
 * Signs out in this browser and leaves nothing of the person in it. `next` is where signing in again leads. Without
 * `userId`, from the lock, where it is not known who they are, unsent edits stay for when they are back.
 */
export async function signOutHere(userId: string | null, next?: string): Promise<void> {
  // Edits that never reached the server wait in this browser, which the next person here may use too.
  const unsent = userId ? await listCopies(userId) : [];
  if (unsent.length) {
    const names = [...new Set(unsent.map((c) => c.name))].slice(0, 5).join(", ");
    if (!window.confirm(`Some of your edits have not been sent yet: ${names}. Signing out removes them from this browser. Sign out anyway?`)) return;
  }
  try {
    await api("/auth/logout", { method: "POST" });
  } catch (err) {
    // Signed out from elsewhere already is as good. Anything else must not look as if it had worked, and removes nothing.
    if (!(err instanceof ApiError && err.status === 401)) return window.alert("You are still signed in, because the server could not be reached. Try again when there is a connection.");
  }
  await dropCopies(unsent.map((c) => c.key));
  // Recent searches stay in this browser; the next person to sign in here must not see them.
  clearRecent();
  clearTabs();
  keepWhereabouts(null);
  keepPasskeyHere(false);
  await dropPush().catch(() => {});
  // Requests on their way from one file to the next, and whatever else this window kept.
  sessionStorage.clear();
  window.location.href = `/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
}
