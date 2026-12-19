import { redirect } from "next/navigation";
import { AuthForm } from "@/components/shell/AuthForm";
import { getUser, serverApi } from "@/lib/server";

export const metadata = { title: "Create account" };

export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getUser()) redirect("/drive");
  const status = (await serverApi<{ signupOpen: boolean; firstUser: boolean; setupCode?: boolean }>("/auth/status")) ?? { signupOpen: true, firstUser: false };

  return <AuthForm mode="register" next={next} signupOpen={status.signupOpen} firstUser={status.firstUser} setupCode={(status as { setupCode?: boolean }).setupCode} />;
}
