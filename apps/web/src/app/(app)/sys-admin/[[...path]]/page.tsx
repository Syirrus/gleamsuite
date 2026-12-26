import { redirect } from "next/navigation";
import type { AddonInfo } from "@gleamsuite/core";
import { Desk } from "@/components/app/Desk";
import { getBranding, requireUser, serverApi } from "@/lib/server";

export const metadata = { title: "sys:admin" };

/** sys:admin: its start, a server, or a chat. The screen reads the address itself. */
export default async function SysAdminPage() {
  await requireUser("/sys-admin");
  const [branding, mine] = await Promise.all([getBranding(), serverApi<{ addons: AddonInfo[] }>("/addons")]);
  if (!mine?.addons.length) redirect("/drive");
  return <Desk branding={branding} />;
}
