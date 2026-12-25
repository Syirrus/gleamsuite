import { UnlockPage } from "@/lib/lock";

export const metadata = { title: "Locked" };

/** Where the pages of the web version lead while this device is locked. */
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  // Only to a page of its own.
  return <UnlockPage next={next && /^\/[A-Za-z0-9_-][^\\\s]*$/.test(next) ? next : "/drive"} />;
}
