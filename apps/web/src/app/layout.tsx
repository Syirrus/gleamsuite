import type { Metadata } from "next";
import { ToastProvider } from "@gleamsuite/ui";
import { themeScript } from "@/lib/theme-script";
import { themeCss } from "@gleamsuite/core";
import { getBranding, getUser } from "@/lib/server";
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
  const css = themeCss((await getUser())?.theme ?? null);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style id="user-theme" dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
