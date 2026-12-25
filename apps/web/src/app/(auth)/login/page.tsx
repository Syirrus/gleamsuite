import { redirect } from "next/navigation";
import { AuthForm } from "@/components/shell/AuthForm";
import { getUser, serverApi } from "@/lib/server";

export const metadata = { title: "Sign in" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getUser()) redirect("/drive");
  const status = (await serverApi<{ signupOpen: boolean; firstUser: boolean; mail?: boolean; passkeys?: string }>("/auth/status")) ?? { signupOpen: true, firstUser: false, mail: false, passkeys: undefined };
  if (status.firstUser) redirect("/register");
  return <AuthForm mode="login" next={next} signupOpen={status.signupOpen} firstUser={status.firstUser} mail={status.mail} passkeys={status.passkeys} />;
}
