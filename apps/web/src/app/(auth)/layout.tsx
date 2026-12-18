import { WorkspaceLogo } from "@gleamsuite/ui";
import { getBranding } from "@/lib/server";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const branding = await getBranding();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <WorkspaceLogo name={branding.workspaceName} logoUrl={branding.logoUrl} logoDarkUrl={branding.logoDarkUrl} size={36} className="mb-8" />
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-sm">{children}</div>
    </div>
  );
}
