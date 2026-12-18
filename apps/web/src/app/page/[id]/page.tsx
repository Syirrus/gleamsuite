import { PageViewer } from "@/components/page/PageViewer";

export default async function HtmlPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PageViewer id={id} />;
}
