import { SlidesLoader } from "@/components/slides/SlidesLoader";

export default async function SlidesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SlidesLoader id={id} />;
}
