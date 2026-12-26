import { fileHref } from "@gleamsuite/core";
import type { Carried, Handoff } from "@gleamsuite/core/agent";

export { handoffText, type Handoff } from "@gleamsuite/core/agent";

const KEY = "gs:handoffs";

function read(): Handoff[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(list) ? (list as Handoff[]) : [];
  } catch {
    return [];
  }
}

function write(list: Handoff[]): void {
  if (list.length) sessionStorage.setItem(KEY, JSON.stringify(list));
  else sessionStorage.removeItem(KEY);
}

/** Starts a run of hand-offs, one file after another, and gives the address of the first. */
export function startHandoffs(list: Handoff[]): string | null {
  write(list);
  return list[0] ? fileHref({ id: list[0].id, kind: list[0].kind }) : null;
}

/** The hand-off waiting for this file, taken off the list, and the file that comes after it. */
export function takeHandoff(fileId: string): { text: string; carried?: Carried; next: { name: string; href: string } | null } | null {
  const list = read();
  if (list[0]?.id !== fileId) return null;
  const [first, ...rest] = list;
  write(rest);
  return { text: first!.text, ...(first!.carried ? { carried: first!.carried } : {}), next: rest[0] ? { name: rest[0].name, href: fileHref({ id: rest[0].id, kind: rest[0].kind }) } : null };
}

/** Every hand-off waiting, taken off the list: they start in the background instead of one file after another. */
export function takeAllHandoffs(): Handoff[] {
  const list = read();
  write([]);
  return list;
}
