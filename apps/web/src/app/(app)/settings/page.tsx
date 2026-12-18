import { ProfileForm } from "@/components/settings/ProfileForm";
import { requireUser } from "@/lib/server";

export default async function ProfilePage() {
  return <ProfileForm user={await requireUser("/settings")} />;
}
