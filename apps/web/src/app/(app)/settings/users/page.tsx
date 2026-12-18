import { redirect } from "next/navigation";
import type { User } from "@gleamsuite/core";
import { UsersTable } from "@/components/settings/UsersTable";
import { requireUser, serverApi } from "@/lib/server";

export default async function UsersPage() {
  const user = await requireUser("/settings/users");
  if (!user.isAdmin) redirect("/settings");
  const data = await serverApi<{ users: User[] }>("/users");
  return <UsersTable initial={data?.users ?? []} meId={user.id} />;
}
