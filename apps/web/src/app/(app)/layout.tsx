import { Suspense } from "react";
import type { AddonInfo } from "@gleamsuite/core";
import { AppShell } from "@/components/shell/AppShell";
import { LeftApp } from "@/lib/inApp";
import { getBranding, requireUser, serverApi } from "@/lib/server";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [user, branding, mine] = await Promise.all([requireUser(), getBranding(), serverApi<{ addons: AddonInfo[] }>("/addons")]);
  return (
    <Suspense>
      <LeftApp />
      <AppShell user={user} branding={branding} addons={mine?.addons.map((a) => a.id) ?? []}>
        {children}
      </AppShell>
    </Suspense>
  );
}
