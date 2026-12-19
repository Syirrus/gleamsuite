import { ThemeForm } from "@/components/settings/ThemeForm";
import { getBranding, requireUser } from "@/lib/server";

export default async function AppearancePage() {
  const [user, branding] = await Promise.all([requireUser("/settings/appearance"), getBranding()]);
  return <ThemeForm initial={user.theme} workspace={branding.theme} locked={branding.themeLocked} />;
}
