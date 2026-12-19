import type { Metadata } from "next";
import { ToastProvider } from "@gleamsuite/ui";
import { themeScript } from "@/lib/theme-script";
import { themeCss } from "@gleamsuite/core";
import { getBranding, getUser } from "@/lib/server";
import { AssistantHost } from "@/components/assistant/AssistantHost";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const branding = await getBranding();
  return {
    title: { default: branding.workspaceName, template: `%s - ${branding.workspaceName}` },
    description: "Documents, spreadsheets, presentations and files with real-time collaboration.",
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The signed-in user's own colours, font and size; empty for the default look and for visitors.
  // Without those, or when an admin has fixed the look for everyone, the workspace's look applies.
  const [user, branding] = await Promise.all([getUser(), getBranding()]);
  const css = themeCss(branding.themeLocked ? branding.theme : (user?.theme ?? branding.theme));
  return (
    <html lang="en" suppressHydrationWarning data-mode={branding.themeMode} data-mode-locked={branding.themeLocked ? "" : undefined}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript(branding.themeMode, branding.themeLocked) }} />
        <style id="user-theme" dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>
        <ToastProvider>
          <AssistantHost>{children}</AssistantHost>
        </ToastProvider>
      </body>
    </html>
  );
}
