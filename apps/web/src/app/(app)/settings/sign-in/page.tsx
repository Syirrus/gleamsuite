import { SignInForm } from "@/components/settings/SignInForm";
import { requireUser } from "@/lib/server";

export default async function SignInPage() {
  await requireUser("/settings/sign-in");
  return <SignInForm />;
}
