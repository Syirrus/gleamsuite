import { Builds } from "@/components/Builds";
import { SettingsNav } from "@/components/settings/SettingsNav";
import { getBranding, requireUser } from "@/lib/server";
import { SUPPORT_URL } from "@/lib/support";
import pkg from "../../../../package.json";

export const metadata = { title: "Settings" };

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const [user, branding] = await Promise.all([requireUser("/settings"), getBranding()]);
  return (
    <div className="relative min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-6">
        <h1 className="mb-4 text-xl font-semibold">Settings</h1>
        <SettingsNav isAdmin={user.isAdmin} app={!!branding.app} />
        <div className="mt-6">{children}</div>
        <div className="mt-10 border-t border-border pt-3 text-xs text-muted">
          <p>
            GleamSuite {pkg.version}
            {user.isAdmin && SUPPORT_URL && (
              <>
                {" · "}
                <a href={SUPPORT_URL} target="_blank" rel="noopener noreferrer" className="hover:text-text hover:underline">
                  Support GleamSuite ☕
                </a>
              </>
            )}
          </p>
          {user.isAdmin && <Builds className="mt-1 space-y-1" />}
        </div>
      </div>
    </div>
  );
}
