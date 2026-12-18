import { MarkdownLoader } from "@/components/md/MarkdownLoader";

export default async function MarkdownPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MarkdownLoader id={id} />;
}
