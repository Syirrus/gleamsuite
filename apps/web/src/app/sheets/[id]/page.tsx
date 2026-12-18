import { SheetsLoader } from "@/components/sheets/SheetsLoader";

export default async function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SheetsLoader fileId={id} />;
}
