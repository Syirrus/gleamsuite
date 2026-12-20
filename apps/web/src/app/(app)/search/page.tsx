import { SearchSlot } from "@/components/assistant/SearchSlot";

export const metadata = { title: "Search" };

/** My Search: the workspace assistant on a page of its own, researching on the web through the workspace's search service. */
export default function SearchPage() {
  return <SearchSlot />;
}
