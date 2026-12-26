import { SearchSlot } from "@/components/assistant/SearchSlot";

export const metadata = { title: "Re:Search" };

/**
 * Re:Search: the workspace assistant on a page of its own, researching on the web through the workspace's search
 * service. The place it draws itself in stays the same while the address goes from one conversation to another.
 */
export default function SearchLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <SearchSlot />
      {children}
    </>
  );
}
