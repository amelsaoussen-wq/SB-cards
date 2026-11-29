import { ensureDatabaseReady } from "@/db/bootstrap";
import { ensureCourseSchema } from "@/db/courses-bootstrap";
import { requireSiteOwner } from "@/lib/residanat-access";
import { getCourseData } from "@/lib/courses";
import { COURSE_UUID } from "@/lib/courses-model";
import { CourseWorkspace } from "@/components/cours/workspace";

export const dynamic = "force-dynamic";
export const metadata = { title: "Cours privés — SB Cards", robots: { index: false, follow: false } };
type Search = { annee?: string | string[]; specialite?: string | string[] };

export default async function CoursesPage({ searchParams }: { searchParams: Promise<Search> }) {
  await ensureDatabaseReady();
  const user = await requireSiteOwner();
  await ensureCourseSchema();
  const data = await getCourseData(user.id);
  const query = await searchParams;
  const year = typeof query.annee === "string" && /^[1-6]$/.test(query.annee) ? Number(query.annee) : null;
  const specialty = typeof query.specialite === "string" && COURSE_UUID.test(query.specialite) && data.specialties.some(item => item.id === query.specialite && item.year === year) ? query.specialite : null;
  return <CourseWorkspace initial={data} initialYear={year} initialSpecialty={specialty} />;
}
