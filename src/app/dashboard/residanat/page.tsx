import { ensureDatabaseReady } from "@/db/bootstrap";
import { ensureResidanatSchema } from "@/db/residanat-bootstrap";
import { requireSiteOwner } from "@/lib/residanat-access";
import { getPracticeData, seedResidanatExamples } from "@/lib/residanat";
import { importOwnerDocument } from "@/lib/residanat-imports";
import { resolvePracticeView, type PracticeFilters } from "@/lib/residanat-model";
import { ResidanatWorkspace } from "@/components/residanat/workspace";

export const dynamic = "force-dynamic";
export const metadata = { title: "Résidanat privé — SB Cards", robots: { index: false, follow: false } };

type Search = { q?: string | string[]; specialty?: string | string[]; lesson?: string | string[]; document?: string | string[]; page?: string | string[]; view?: string | string[]; mode?: string | string[] };
function text(value: string | string[] | undefined): string { return typeof value === "string" ? value.slice(0, 160) : ""; }

export default async function ResidanatPage({ searchParams }: { searchParams: Promise<Search> }) {
  await ensureDatabaseReady();
  const user = await requireSiteOwner();
  await ensureResidanatSchema();
  await seedResidanatExamples(user.id);
  await importOwnerDocument(user);
  const params = await searchParams;
  const filters: PracticeFilters = { q: text(params.q), specialty: text(params.specialty), lesson: text(params.lesson), document: text(params.document), mode: text(params.mode) === "cases" ? "cases" : "" };
  const requested = Number(text(params.page));
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1;
  const view = resolvePracticeView(filters, text(params.view) || (params.page ? "questions" : undefined));
  const data = await getPracticeData(user.id, filters);
  return <ResidanatWorkspace key={JSON.stringify(filters) + page + view} initial={data} initialFilters={filters} initialPage={page} initialView={view} />;
}
