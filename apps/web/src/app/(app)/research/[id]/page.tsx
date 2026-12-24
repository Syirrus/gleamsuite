import { ResearchView } from "@/components/research/ResearchView";

export const metadata = { title: "Re:Search" };

export default async function OneResearchPage({ params }: { params: Promise<{ id: string }> }) {
  return <ResearchView key={(await params).id} id={(await params).id} />;
}
