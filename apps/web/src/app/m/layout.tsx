import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import type { AddonInfo } from "@gleamsuite/core";
import { PhoneApp } from "@/components/app/PhoneApp";
import { getBranding, getMe, requireUser, serverApi } from "@/lib/server";

export async function generateMetadata(): Promise<Metadata> {
  const { workspaceName } = await getBranding();
  return { title: { absolute: workspaceName }, manifest: "/m/app.webmanifest", appleWebApp: { capable: true, title: workspaceName, statusBarStyle: "default" }, formatDetection: { telephone: false } };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Up to the edges; the app keeps clear of the notch and the home bar itself.
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

/** The app lives in the layout, so it stays as it is while its address changes. */
export default async function PhoneLayout({ children }: { children: React.ReactNode }) {
  // Locked, the page comes empty and keeps its address: the lock lies over it, and what is there follows when it is open.
  if ((await getMe()).locked) return null;
  const [user, branding, mine] = await Promise.all([requireUser("/m"), getBranding(), serverApi<{ addons: AddonInfo[] }>("/addons")]);
  if (!branding.app) redirect("/drive");
  return (
    <>
      <PhoneApp user={user} branding={branding} addons={mine?.addons.map((a) => a.id) ?? []} />
      {children}
    </>
  );
}
