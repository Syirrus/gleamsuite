import { redirect } from "next/navigation";
import { MUSIC, type AddonInfo } from "@gleamsuite/core";
import { MusicPage } from "@/components/music/MusicPage";
import { getBranding, requireUser, serverApi } from "@/lib/server";

export const metadata = { title: "Music" };

/** Music: its start, an album, an artist and so on. The screen reads the address itself. */
export default async function Page() {
  await requireUser("/music");
  const [branding, mine] = await Promise.all([getBranding(), serverApi<{ addons: AddonInfo[] }>("/addons")]);
  if (!mine?.addons.some((a) => a.id === MUSIC)) redirect("/drive");
  return <MusicPage branding={branding} />;
}
