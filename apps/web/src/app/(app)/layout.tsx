import { Suspense } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { LeftApp } from "@/lib/inApp";
import { getBranding, requireUser } from "@/lib/server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [user, branding] = await Promise.all([requireUser(), getBranding()]);
  return (
    <Suspense>
      <LeftApp />
      <AppShell user={user} branding={branding}>
        {children}
      </AppShell>
    </Suspense>
  );
}
