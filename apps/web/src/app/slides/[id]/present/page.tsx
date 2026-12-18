import { PresentLoader } from "@/components/slides/SlidesLoader";

type Search = Record<string, string | string[] | undefined>;

const flag = (v: string | string[] | undefined) => v !== undefined && v !== "0" && v !== "false";

export default async function PresentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const { id } = await params;
  const search = await searchParams;
  const slide = Number(Array.isArray(search.slide) ? search.slide[0] : search.slide);
  return (
    <PresentLoader
      id={id}
      mode={flag(search.print) ? "print" : flag(search.presenter) ? "presenter" : "show"}
      startSlide={Number.isInteger(slide) && slide > 0 ? slide - 1 : 0}
      popup={flag(search.audience)}
    />
  );
}
