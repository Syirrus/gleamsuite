"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@gleamsuite/ui";

export function SettingsNav({ isAdmin, app }: { isAdmin: boolean; /** The phone app is on. */ app: boolean }) {
  const pathname = usePathname();
  const tabs = [
    { href: "/settings", label: "Profile" },
    { href: "/settings/sign-in", label: "Signing in" },
    { href: "/settings/appearance", label: "Appearance" },
    ...(app || isAdmin ? [{ href: "/settings/phone", label: "Phone app" }] : []),
    { href: "/settings/branding", label: "Branding" },
    { href: "/settings/ai", label: "AI" },
    { href: "/settings/usage", label: "AI usage" },
    ...(isAdmin ? [{ href: "/settings/mail", label: "Mail" }] : []),
    ...(isAdmin ? [{ href: "/settings/users", label: "Admin: people and AI" }] : []),
  ];
  return (
    <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto border-b border-border">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={pathname === t.href ? "page" : undefined}
          className={cn(
            "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium",
            pathname === t.href ? "border-accent text-accent" : "border-transparent text-muted hover:text-text",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function AdminOnly() {
  return <p className="rounded-md bg-surface-2 px-4 py-3 text-sm text-muted">Only workspace admins can change these settings. You can see the current values below.</p>;
}
