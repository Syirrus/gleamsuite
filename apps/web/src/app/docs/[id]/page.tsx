import { DocsLoader } from "@/components/docs/DocsLoader";

export default async function DocPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DocsLoader id={id} />;
}
