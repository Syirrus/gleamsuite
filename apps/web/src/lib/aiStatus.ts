"use client";
import * as React from "react";
import type { AIPublicConfig } from "@gleamsuite/core";
import { api } from "./api";

/*
 * What the assistant here can do, and what the person chose for it: the model, and whether their anonymizer is on. One
 * copy for the whole page, so that a choice made in one box shows in every other.
 */

let status: AIPublicConfig | null = null;
let asked = 0;
const waiting = new Set<() => void>();

export function setAIStatus(next: AIPublicConfig) {
  status = next;
  asked = Date.now();
  waiting.forEach((fn) => fn());
}
export const statusNow = () => status;
/** Asks for it again, now. Null when no answer comes. */
export const askAIStatus = (o: { signal?: AbortSignal } = {}): Promise<AIPublicConfig | null> =>
  api<AIPublicConfig>("/ai/config", { prompt: true, ...o }).then((s) => (setAIStatus(s), s), () => null);

const refresh = () => {
  if (Date.now() - asked < 60_000) return;
  asked = Date.now();
  void askAIStatus().then((s) => s || (asked = 0));
};
export function useAIStatus(): AIPublicConfig | null {
  return React.useSyncExternalStore(
    (fn) => {
      const seen = () => !document.hidden && refresh();
      waiting.add(fn);
      refresh();
      document.addEventListener("visibilitychange", seen);
      return () => {
        waiting.delete(fn);
        document.removeEventListener("visibilitychange", seen);
      };
    },
    () => status,
    () => null,
  );
}

/** The model for this person's requests from now on; null is everybody's. */
export async function chooseModel(id: string | null): Promise<void> {
  setAIStatus(await api<AIPublicConfig>("/ai/model", { method: "PUT", body: { id } }));
}
