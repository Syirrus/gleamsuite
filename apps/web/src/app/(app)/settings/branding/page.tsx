import { BrandingForm } from "@/components/settings/BrandingForm";
import { getBranding, requireUser } from "@/lib/server";

export default async function BrandingPage() {
  const [user, branding] = await Promise.all([requireUser("/settings/branding"), getBranding()]);
  return <BrandingForm initial={branding} isAdmin={user.isAdmin} ownTheme={user.theme} />;
}
