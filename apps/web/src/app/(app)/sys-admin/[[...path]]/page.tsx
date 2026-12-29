import { redirect } from "next/navigation";
import { SYS_ADMIN, type AddonInfo } from "@gleamsuite/core";
import { Desk } from "@/components/app/Desk";
import { getBranding, requireUser, serverApi } from "@/lib/server";

export const metadata = { title: "Sys:Admin" };

/** Sys:Admin: its start, a server, or a chat. The screen reads the address itself. */
export default async function SysAdminPage() {
  await requireUser("/sys-admin");
  const [branding, mine] = await Promise.all([getBranding(), serverApi<{ addons: AddonInfo[] }>("/addons")]);
  if (!mine?.addons.some((a) => a.id === SYS_ADMIN)) redirect("/drive");
  return <Desk branding={branding} />;
}
