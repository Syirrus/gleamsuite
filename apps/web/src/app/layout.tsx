import type { Metadata } from "next";
import { ToastProvider } from "@gleamsuite/ui";
import { themeScript } from "@/lib/theme-script";
import { getBranding } from "@/lib/server";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const branding = await getBranding();
  return {
    title: { default: branding.workspaceName, template: `%s - ${branding.workspaceName}` },
    description: "Documents, spreadsheets, presentations and files with real-time collaboration.",
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
