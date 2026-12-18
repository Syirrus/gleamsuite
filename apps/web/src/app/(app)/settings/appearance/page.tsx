import { ThemeForm } from "@/components/settings/ThemeForm";
import { requireUser } from "@/lib/server";

export default async function AppearancePage() {
  const user = await requireUser("/settings/appearance");
  return <ThemeForm initial={user.theme} />;
}
