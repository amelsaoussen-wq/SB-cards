import { withCourses } from "@/lib/courses-api";
import { COURSE_PDF_CHUNK_SIZE, COURSE_UUID } from "@/lib/courses-model";
import { putCourseUploadChunk } from "@/lib/courses";
import { QcmError } from "@/lib/residanat";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

type Context = { params: Promise<{ id: string; position: string }> };
export async function PUT(request: Request, { params }: Context) {
  return withCourses(request, async user => {
    const { id, position } = await params;
    if (!COURSE_UUID.test(id) || !/^\d{1,3}$/.test(position)) throw new QcmError("Partie de PDF invalide.", 400);
    const length = Number(request.headers.get("content-length") ?? 0);
    if (Number.isFinite(length) && length > COURSE_PDF_CHUNK_SIZE) throw new QcmError("Partie de PDF trop volumineuse.", 413);
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > COURSE_PDF_CHUNK_SIZE) throw new QcmError("Partie de PDF trop volumineuse.", 413);
    await putCourseUploadChunk(user.id, id, Number(position), bytes);
    return Response.json({ received: true });
  });
}
