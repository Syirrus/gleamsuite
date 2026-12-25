import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { DEFAULT_BRANDING, type Branding, type User, type UserTheme } from "@gleamsuite/core";

const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

/** Calls the API from a server component, forwarding the visitor's cookies. Returns null on any failure. */
export async function serverApi<T>(path: string, init?: { revalidate?: number }): Promise<T | null> {
  try {
    const jar = await cookies();
    const res = await fetch(`${API}/api${path}`, {
      headers: { cookie: jar.toString() },
      ...(init?.revalidate !== undefined ? { next: { revalidate: init.revalidate } } : { cache: "no-store" }),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export interface Me {
  user: User | null;
  /** This device is locked: who it belongs to stays with the server, except for the look of their app. */
  locked: boolean;
  theme: UserTheme | null;
  /** Seconds away after which it locks; null when it does not. */
  lock: number | null;
}

/** Who is asking. Looked up once for each page. */
export const getMe = cache(async (): Promise<Me> => {
  try {
    const res = await fetch(`${API}/api/auth/me`, { headers: { cookie: (await cookies()).toString() }, cache: "no-store" });
    const said = (await res.json()) as { user?: User; lock?: number | null; theme?: UserTheme | null };
    if (res.status === 423) return { user: null, locked: true, theme: said.theme ?? null, lock: null };
    if (res.ok && said.user) return { user: said.user, locked: false, theme: said.user.theme, lock: said.lock ?? null };
  } catch {
    /* no server to ask */
  }
  return { user: null, locked: false, theme: null, lock: null };
});

export const getUser = async (): Promise<User | null> => (await getMe()).user;

/** The person, or on to signing in or unlocking, and from there back to this page. */
export async function requireUser(otherwise = "/drive"): Promise<User> {
  const { user, locked } = await getMe();
  if (user) return user;
  const next = (await headers()).get("x-path") ?? otherwise;
  if (locked) redirect(`/unlock?next=${encodeURIComponent(next)}`);
  redirect(`/login?next=${encodeURIComponent(next)}`);
}

export async function getBranding(): Promise<Branding> {
  return (await serverApi<Branding>("/settings/branding")) ?? DEFAULT_BRANDING;
}
