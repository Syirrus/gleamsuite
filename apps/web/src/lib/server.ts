import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DEFAULT_BRANDING, type Branding, type User } from "@gleamsuite/core";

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

export async function getUser(): Promise<User | null> {
  const res = await serverApi<{ user: User }>("/auth/me");
  return res?.user ?? null;
}

export async function requireUser(next = "/drive"): Promise<User> {
  const user = await getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

export async function getBranding(): Promise<Branding> {
  return (await serverApi<Branding>("/settings/branding")) ?? DEFAULT_BRANDING;
}
