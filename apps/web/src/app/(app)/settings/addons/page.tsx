import { redirect } from "next/navigation";
import type { AddonInfo, User } from "@gleamsuite/core";
import { AddonsForm } from "@/components/settings/AddonsForm";
import { requireUser, serverApi } from "@/lib/server";

export default async function AddonsPage() {
  const user = await requireUser("/settings/addons");
  if (!user.isAdmin) redirect("/settings");
  const [all, people] = await Promise.all([serverApi<{ addons: AddonInfo[] }>("/addons?all=1"), serverApi<{ users: User[] }>("/users")]);
  return <AddonsForm initial={all?.addons ?? []} people={(people?.users ?? []).filter((u) => u.id !== user.id).map((u) => ({ id: u.id, name: u.name, email: u.email }))} />;
}
