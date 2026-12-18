import { ShareLanding } from "@/components/shell/ShareLanding";

export const metadata = { title: "Shared file" };

export default async function SharePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ShareLanding token={token} />;
}
