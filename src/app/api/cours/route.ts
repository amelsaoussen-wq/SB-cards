import { withCourses, readCourseJson } from "@/lib/courses-api";
import { QcmError } from "@/lib/residanat";
import { cleanCourseEmoji, cleanCourseText, courseYear, COURSE_MAX_PDF_BYTES, COURSE_UUID, safePdfName } from "@/lib/courses-model";
import { beginCourseUpload, createCourseLesson, createCourseSpecialty, deleteCourseLesson, deleteCourseSpecialty, getCourseData, renameCourseLesson, renameCourseSpecialty } from "@/lib/courses";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function id(value: unknown): string {
  if (typeof value !== "string" || !COURSE_UUID.test(value)) throw new QcmError("Identifiant invalide.", 400);
  return value;
}
function title(value: unknown, label: string, max = 160): string {
  const result = cleanCourseText(value, max);
  if (!result) throw new QcmError(`${label} doit contenir entre 1 et ${max} caractères.`, 400);
  return result;
}
function emoji(value: unknown): string {
  const result = cleanCourseEmoji(value ?? "📚");
  if (!result) throw new QcmError("Choisissez un emoji pour la spécialité.", 400);
  return result;
}

export async function GET(request: Request) {
  return withCourses(request, async user => Response.json(await getCourseData(user.id)));
}
export async function POST(request: Request) {
  return withCourses(request, async user => {
    const body = await readCourseJson(request);
    if (body.type === "specialty") {
      const year = courseYear(body.year); if (!year) throw new QcmError("Choisissez une année entre 1 et 6.", 400);
      return Response.json({ id: await createCourseSpecialty(user.id, year, title(body.name, "Le nom", 120), emoji(body.emoji)) }, { status: 201 });
    }
    if (body.type === "lesson") return Response.json({ id: await createCourseLesson(user.id, id(body.specialtyId), title(body.title, "Le titre")) }, { status: 201 });
    if (body.type === "upload") {
      const fileName = safePdfName(body.fileName);
      if (!fileName || typeof body.fileSize !== "number" || !Number.isSafeInteger(body.fileSize) || body.fileSize < 1 || body.fileSize > COURSE_MAX_PDF_BYTES || typeof body.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.sha256)) throw new QcmError("PDF ou empreinte invalide (maximum 25 Mo).", 400);
      return Response.json(await beginCourseUpload(user.id, { specialtyId: id(body.specialtyId), lessonId: body.lessonId ? id(body.lessonId) : undefined,
        title: title(body.title, "Le titre"), fileName, fileSize: body.fileSize, sha256: body.sha256 }), { status: 201 });
    }
    throw new QcmError("Action inconnue.", 400);
  });
}
export async function PATCH(request: Request) {
  return withCourses(request, async user => {
    const body = await readCourseJson(request);
    if (body.type === "specialty") await renameCourseSpecialty(user.id, id(body.id), title(body.name, "Le nom", 120), emoji(body.emoji));
    else if (body.type === "lesson") await renameCourseLesson(user.id, id(body.id), title(body.title, "Le titre"));
    else throw new QcmError("Action inconnue.", 400);
    return Response.json({ saved: true });
  });
}
export async function DELETE(request: Request) {
  return withCourses(request, async user => {
    const body = await readCourseJson(request);
    if (body.type === "specialty") await deleteCourseSpecialty(user.id, id(body.id));
    else if (body.type === "lesson") await deleteCourseLesson(user.id, id(body.id));
    else throw new QcmError("Action inconnue.", 400);
    return Response.json({ deleted: true });
  });
}
