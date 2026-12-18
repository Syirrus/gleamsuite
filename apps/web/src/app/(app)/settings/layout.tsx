import { SettingsNav } from "@/components/settings/SettingsNav";
import { requireUser } from "@/lib/server";

export const metadata = { title: "Settings" };

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser("/settings");
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl px-6 py-6">
        <h1 className="mb-4 text-xl font-semibold">Settings</h1>
        <SettingsNav isAdmin={user.isAdmin} />
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
