import { redirect } from "next/navigation";
import { MailForm, type MailConfig } from "@/components/settings/MailForm";
import { requireUser, serverApi } from "@/lib/server";

const NONE: MailConfig = { enabled: false, source: "none", host: "", port: 587, secure: false, user: "", hasPassword: false, from: "" };

export default async function MailPage() {
  const user = await requireUser("/settings/mail");
  if (!user.isAdmin) redirect("/settings");
  return <MailForm initial={(await serverApi<MailConfig>("/settings/mail")) ?? NONE} />;
}
