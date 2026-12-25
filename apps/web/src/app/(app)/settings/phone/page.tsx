import { redirect } from "next/navigation";
import { PhoneForm } from "@/components/settings/PhoneForm";
import { getBranding, requireUser } from "@/lib/server";

export default async function PhonePage() {
  const [user, branding] = await Promise.all([requireUser("/settings/phone"), getBranding()]);
  if (!branding.app && !user.isAdmin) redirect("/settings");
  return <PhoneForm on={!!branding.app} isAdmin={user.isAdmin} name={branding.workspaceName} />;
}
