import { redirect } from "next/navigation";
import type { User } from "@gleamsuite/core";
import { UsersTable } from "@/components/settings/UsersTable";
import { requireUser, serverApi } from "@/lib/server";

export default async function UsersPage() {
  const user = await requireUser("/settings/users");
  if (!user.isAdmin) redirect("/settings");
  const data = await serverApi<{ users: User[] }>("/users");
  const mail = await serverApi<{ enabled: boolean }>("/mail/status");
  const signup = await serverApi<{ open: boolean }>("/settings/signup");
  return <UsersTable initial={data?.users ?? []} meId={user.id} mail={mail?.enabled === true} signupOpen={signup?.open === true} />;
}
