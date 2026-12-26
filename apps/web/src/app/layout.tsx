import type { Metadata } from "next";
import { headers } from "next/headers";
import { ToastProvider } from "@gleamsuite/ui";
import { themeScript } from "@/lib/theme-script";
import { themeCss, wallpaperAccentCss } from "@gleamsuite/core";
import { getBranding, getMe } from "@/lib/server";
import { AssistantHost } from "@/components/assistant/AssistantHost";
import { FileCover } from "@/components/editor/FileCover";
import { BarColour } from "@/lib/barColour";
import { AccountPrefs } from "@/lib/accountPrefs";
import { LockHost } from "@/lib/lock";
import { Presence } from "@/lib/presence";
import { SmoothFields } from "@/lib/fieldCaret";
import { ReviewHost } from "@/components/editor/ReviewHost";
import { JobsHost } from "@/components/jobs/JobsHost";
import { TasksPill } from "@/components/jobs/TaskList";
import "./globals.css";

const DESCRIPTION = "Documents, spreadsheets, presentations and files with real-time collaboration, and an AI assistant for private research.";

/** This copy's own address, as the visitor reached it, so link previews point at it wherever it is hosted. */
async function siteUrl(): Promise<URL | null> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0]!.trim();
  const proto = (h.get("x-forwarded-proto") ?? "").split(",")[0]!.trim() === "https" ? "https" : "http";
  // A host is letters, digits, dots, dashes and an optional port; anything else is ignored.
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? new URL(`${proto}://${host}`) : null;
}

export async function generateMetadata(): Promise<Metadata> {
  const [branding, base] = await Promise.all([getBranding(), siteUrl()]);
  return {
    metadataBase: base,
    title: { default: branding.workspaceName, template: `%s - ${branding.workspaceName}` },
    description: DESCRIPTION,
    openGraph: { type: "website", siteName: branding.workspaceName, title: branding.workspaceName, description: DESCRIPTION },
    twitter: { card: "summary_large_image" },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The signed-in user's own colours, font and size; empty for the default look and for visitors.
  // Without those, or when an admin has fixed the look for everyone, the workspace's look applies.
  const [{ user, theme, locked, lock }, branding, asked] = await Promise.all([getMe(), getBranding(), headers()]);
  const css = themeCss(branding.themeLocked ? branding.theme : (theme ?? branding.theme));
  // The wallpaper's colour as the accent, when the person chose that and the look is theirs to change.
  const wallAccent = branding.themeLocked ? "" : wallpaperAccentCss(user?.wallpaper);
  return (
    <html lang="en" suppressHydrationWarning data-mode={branding.themeMode} data-mode-locked={branding.themeLocked ? "" : undefined}>
      <head>
        <script nonce={asked.get("x-nonce") ?? undefined} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: themeScript(branding.themeMode, branding.themeLocked) }} />
        <style id="user-theme" dangerouslySetInnerHTML={{ __html: css }} />
        <style id="wall-accent" dangerouslySetInnerHTML={{ __html: wallAccent }} />
      </head>
      <body>
        <SmoothFields />
        <BarColour />
        <FileCover />
        <LockHost locked={locked} seconds={lock} branding={branding} />
        {user && <Presence key={`here ${user.id}`} />}
        {user && <AccountPrefs key={user.id} id={user.id} prefs={user.prefs ?? {}} />}
        <ToastProvider>
          {/* Background tasks wrap the Drive assistant too, so its requests are tasks like any other. */}
          <JobsHost signedIn={!!user}>
            <AssistantHost>{children}</AssistantHost>
            {user && <TasksPill />}
            {user && <ReviewHost />}
          </JobsHost>
        </ToastProvider>
      </body>
    </html>
  );
}
